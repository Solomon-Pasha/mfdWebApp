// ---------------------------------------------------------------------------
// CharactersController.cs
// REST endpoints for character sheets.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;
using FatedToDie.Models;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/characters")]
[ServiceFilter(typeof(RequireAuthFilter))]
[ServiceFilter(typeof(CharacterAccessFilter), Order = 1)] // after the login check
public sealed class CharactersController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public CharactersController(FatedToDieDbContext db)
    {
        _db = db;
    }

    /// <summary>
    /// GET /api/characters
    /// Returns a lightweight summary list — no skills/stress/etc. needed
    /// for a list row. Lists everyone's characters, because
    /// setting up a combat picks from all of them; CanOpen says which
    /// sheets this player may open (owner, shared with them, or admin).
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAll(CancellationToken cancellationToken)
    {
        var entities = await _db.Characters
            .AsNoTracking()
            .OrderBy(c => c.Name)
            .ToListAsync(cancellationToken);

        var user = SessionMiddleware.GetUser(HttpContext)!;
        var shared = (await _db.CharacterAccess.Where(a => a.PlayerId == user.Id)
            .Select(a => a.CharacterId).ToListAsync(cancellationToken)).ToHashSet();

        var summaries = entities.Select(e => new CharacterSummary
        {
            Id = e.Id,
            OwnerId = e.OwnerId,
            Name = e.Name,
            IsNpc = e.IsNpc,
            UpdatedAt = e.UpdatedAt,
            ActiveBranch = e.ActiveBranch,
            CanOpen = user.IsAdmin || e.OwnerId == user.Id || shared.Contains(e.Id),
        });

        return Ok(summaries);
    }

    /// <summary>
    /// GET /api/characters/{id}
    /// Loads a single character sheet, including all purchased skills via
    /// the CharacterSkills join table.
    /// </summary>
    [HttpGet("{id}")]
    public async Task<IActionResult> GetById(string id, CancellationToken cancellationToken)
    {
        var entity = await _db.Characters
            .AsNoTracking()
            .Include(c => c.CharacterSkills)
                .ThenInclude(cs => cs.Skill)
            .FirstOrDefaultAsync(c => c.Id == id, cancellationToken);

        if (entity is null)
            return NotFound(new { message = $"No character found with id '{id}'." });

        return Ok(CharacterMapper.ToModel(entity));
    }

    /// <summary>
    /// POST /api/characters
    /// Creates a new character. Resolves skill names to Skill table IDs,
    /// then writes the Character row and CharacterSkill rows in one
    /// SaveChanges call.
    /// </summary>
    [HttpPost]
    public async Task<IActionResult> Create(
        [FromBody] CreateCharacterRequest request,
        CancellationToken cancellationToken)
    {
        var user = SessionMiddleware.GetUser(HttpContext)!;
        if (request.OwnerId != user.Id && !user.IsAdmin)
            return CharacterAccessRules.Refusal("You can only create characters for yourself.");

        if (string.IsNullOrWhiteSpace(request.Name))
            return BadRequest(new { message = "Character name is required." });

        if (BadLevel(request.Skills) is { } badLevel) return badLevel;

        var skillNameToId = await ResolveSkillIds(request.Skills.Keys, cancellationToken);
        var unknownSkills = request.Skills.Keys.Except(skillNameToId.Keys).ToList();
        if (unknownSkills.Count > 0)
            return BadRequest(new { message = $"Unknown skills: {string.Join(", ", unknownSkills)}" });

        var now = DateTimeOffset.UtcNow;
        var character = new Character
        {
            Id = Guid.NewGuid().ToString("N"),
            OwnerId = request.OwnerId,
            Name = request.Name.Trim(),
            IsNpc = request.IsNpc,
            IsCivilian = request.IsCivilian,
            FatePoints = request.StartingFatePoints,
            Skills = new Dictionary<string, SkillEntry>(),
            PhysicalStress = new StressTrack { Type = StressTrackType.Physical, KeySkill = "Physique" },
            MentalStress = new StressTrack { Type = StressTrackType.Mental, KeySkill = "Resolve" },
            PhysicalConsequences = new ConsequenceSlots { TrackType = StressTrackType.Physical },
            MentalConsequences = new ConsequenceSlots { TrackType = StressTrackType.Mental },
            CreatedAt = now,
            UpdatedAt = now,
        };

        ApplySkillsAndDerivedFields(character, request.Skills, request.IsCivilian);
        character.TotalXp = await SkillXp(request.Skills, cancellationToken);
        ApplyCondition(character, request.PhysicalStressBoxes, request.MentalStressBoxes, request.CurrentChakra);
        ApplyAspects(character, request.Aspects);
        var stuntError = await ApplyStunts(character, request.Stunts, cancellationToken);
        if (stuntError is not null) return stuntError;
        if (await ApplyInventory(character, request.Inventory, cancellationToken) is { } itemError) return itemError;

        var entity = CharacterMapper.ToEntity(character);
        var skillRows = CharacterMapper.BuildSkillRows(character.Id, character.Skills, skillNameToId).ToList();

        _db.Characters.Add(entity);
        _db.CharacterSkills.AddRange(skillRows);

        // Grant creator access automatically.
        _db.CharacterAccess.Add(new CharacterAccessEntity
        {
            CharacterId = character.Id,
            PlayerId = request.OwnerId,
            GrantedById = request.OwnerId,
            GrantedAt = now,
        });

        await _db.SaveChangesAsync(cancellationToken);

        return CreatedAtAction(nameof(GetById), new { id = character.Id }, character);
    }

    /// <summary>
    /// PUT /api/characters/{id}
    /// Updates an existing character. Replaces the CharacterSkills rows
    /// entirely (delete all existing, insert new set) — this is safe since
    /// the join table rows carry only Rank and Specialization, neither of
    /// which has independent lifecycle state that needs preserving on edit.
    /// </summary>
    [HttpPut("{id}")]
    public async Task<IActionResult> Update(
        string id,
        [FromBody] UpdateCharacterRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
            return BadRequest(new { message = "Character name is required." });

        var entity = await _db.Characters
            .Include(c => c.CharacterSkills)
                .ThenInclude(cs => cs.Skill)
            .FirstOrDefaultAsync(c => c.Id == id, cancellationToken);

        if (entity is null)
            return NotFound(new { message = $"No character found with id '{id}'." });

        // Version history: the live row is the head of the active branch.
        // An editor that thinks it's on another branch (e.g. a second tab
        // switched branch meanwhile) must not overwrite this one.
        if (request.Branch is not null && request.Branch != entity.ActiveBranch)
            return Conflict(new
            {
                reason = "branch-mismatch",
                message = $"This sheet is now on branch '{entity.ActiveBranch}', not '{request.Branch}'. Reload before saving.",
            });

        if (BadLevel(request.Skills) is { } badLevel) return badLevel;

        var skillNameToId = await ResolveSkillIds(request.Skills.Keys, cancellationToken);
        var unknownSkills = request.Skills.Keys.Except(skillNameToId.Keys).ToList();
        if (unknownSkills.Count > 0)
            return BadRequest(new { message = $"Unknown skills: {string.Join(", ", unknownSkills)}" });

        var character = CharacterMapper.ToModel(entity);
        character.Name = request.Name.Trim();
        character.IsCivilian = request.IsCivilian;
        if (request.IsNpc.HasValue) character.IsNpc = request.IsNpc.Value;
        character.UpdatedAt = DateTimeOffset.UtcNow;

        ApplySkillsAndDerivedFields(character, request.Skills, request.IsCivilian);
        character.TotalXp = await SkillXp(request.Skills, cancellationToken);
        ApplyCondition(character, request.PhysicalStressBoxes, request.MentalStressBoxes, request.CurrentChakra);
        HealConsequences(character, request.HealedConsequences);
        ApplyAspects(character, request.Aspects);
        var stuntError = await ApplyStunts(character, request.Stunts, cancellationToken);
        if (stuntError is not null) return stuntError;
        if (await ApplyInventory(character, request.Inventory, cancellationToken) is { } itemError) return itemError;

        // Replace skill rows: remove all existing, insert new set.
        _db.CharacterSkills.RemoveRange(entity.CharacterSkills);
        var newSkillRows = CharacterMapper.BuildSkillRows(character.Id, character.Skills, skillNameToId);
        _db.CharacterSkills.AddRange(newSkillRows);

        var updatedEntity = CharacterMapper.ToEntity(character);
        updatedEntity.ActiveBranch = entity.ActiveBranch; // not in the sheet model
        _db.Entry(entity).CurrentValues.SetValues(updatedEntity);

        await _db.SaveChangesAsync(cancellationToken);
        return Ok(character);
    }

    // ----------------------------------------------------------------
    // Shared helpers
    // ----------------------------------------------------------------

    /// <summary>
    /// Resolves a set of skill names to their Skill table IDs in one
    /// query. Returns only names of skills this player may use (those already
    /// on a sheet they can open included) —
    /// the caller should check for any names missing from the result.
    /// </summary>
    private async Task<Dictionary<string, int>> ResolveSkillIds(
        IEnumerable<string> skillNames,
        CancellationToken cancellationToken)
    {
        var names = skillNames.ToList();
        return await Sharing.VisibleSkills(_db, SessionMiddleware.GetUser(HttpContext)!)
            .Where(s => names.Contains(s.Name))
            .ToDictionaryAsync(s => s.Name, s => s.Id, cancellationToken);
    }

    /// <summary>XP spent on skills, using each skill's own multiplier from the registry
    /// (custom skills included). Capped, since a multiplier can be any positive number.</summary>
    private async Task<int> SkillXp(Dictionary<string, int> skills, CancellationToken cancellationToken)
    {
        var names = skills.Keys.ToList();
        var costs = await _db.Skills.Where(s => names.Contains(s.Name))
            .ToDictionaryAsync(s => s.Name, s => s.CostMultiplier, cancellationToken);
        var total = skills.Sum(kv => Math.Round(
            kv.Value * (kv.Value + 1) / 2.0 * costs.GetValueOrDefault(kv.Key, 1.0), MidpointRounding.AwayFromZero));
        return (int)Math.Min(int.MaxValue, total);
    }

    /// <summary>Skill ranks run 0–120, as in the character creator.</summary>
    private IActionResult? BadLevel(Dictionary<string, int> skills)
    {
        var bad = skills.Where(kv => kv.Value is < 0 or > Amounts.MaxLevel).Select(kv => kv.Key).ToList();
        return bad.Count == 0 ? null
            : BadRequest(new { message = $"Skill levels must be between 0 and {Amounts.MaxLevel}: {string.Join(", ", bad)}" });
    }

    private static void ApplySkillsAndDerivedFields(
        Character character,
        Dictionary<string, int> skills,
        bool isCivilian)
    {
        character.Skills = skills.ToDictionary(
            kv => kv.Key,
            kv => new SkillEntry { Skill = kv.Key, Rank = kv.Value });

        var physiqueRank = skills.GetValueOrDefault("Physique", 0);
        var resolveRank = skills.GetValueOrDefault("Resolve", 0);
        var chakraReservesRank = skills.GetValueOrDefault("Chakra Reserves", 0);

        ResizeStressTrack(character.PhysicalStress, StressTracks.BoxCountForRank(physiqueRank));
        ResizeStressTrack(character.MentalStress, StressTracks.BoxCountForRank(resolveRank));

        character.PhysicalConsequences.ExtraMildSlots = Consequences.ExtraMildSlots(physiqueRank);
        character.MentalConsequences.ExtraMildSlots = Consequences.ExtraMildSlots(resolveRank);

        if (isCivilian)
        {
            character.Chakra = null;
        }
        else
        {
            var maxChakra = ChakraPool.MaxChakraForRank(chakraReservesRank);
            if (character.Chakra is null)
                character.Chakra = new ChakraPool { MaxChakra = maxChakra, CurrentChakra = maxChakra };
            else
                character.Chakra.MaxChakra = maxChakra;
        }
    }

    /// <summary>
    /// Applies the sheet's editable condition: which stress boxes are
    /// checked and current chakra (CP). Runs after the derived fields so
    /// box counts and max chakra already reflect the new skill ranks.
    /// Null means "leave as is". Extra marks beyond the track's box count
    /// are ignored. Current chakra may go negative (chakra exhaustion,
    /// rules: Chakra) but is capped at the pool's max.
    /// </summary>
    private static void ApplyCondition(
        Character character,
        List<bool>? physicalBoxes,
        List<bool>? mentalBoxes,
        int? currentChakra)
    {
        CopyMarks(character.PhysicalStress, physicalBoxes);
        CopyMarks(character.MentalStress, mentalBoxes);

        if (character.Chakra is not null)
        {
            if (currentChakra.HasValue)
                character.Chakra.CurrentChakra = currentChakra.Value;
            character.Chakra.CurrentChakra = Math.Min(character.Chakra.CurrentChakra, character.Chakra.MaxChakra);
        }
    }

    /// <summary>
    /// Takes healed Consequences off the sheet and frees their slots (rules:
    /// Consequences and Injury). The request names the healed ones instead of
    /// the ones to keep, so an editor opened before a fight was committed
    /// can't remove injuries it never showed. Unknown ids are ignored.
    /// </summary>
    private static void HealConsequences(Character character, List<string>? healed)
    {
        if (healed is not { Count: > 0 }) return;
        foreach (var slots in new[] { character.PhysicalConsequences, character.MentalConsequences })
        {
            slots.Active.RemoveAll(c => healed.Contains(c.Id));
            slots.Recount();
        }
    }

    /// <summary>
    /// Replaces the sheet's own aspects (high concept, trouble…) with the
    /// given names, in order. Blank and duplicate names are dropped. An
    /// aspect whose name is unchanged keeps its id, so anything referring
    /// to it stays valid. Null leaves the aspects alone.
    /// </summary>
    private static void ApplyAspects(Character character, List<string>? names)
    {
        if (names is null) return;
        var existing = character.Aspects
            .GroupBy(a => a.Name, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
        var cleaned = names
            .Select(n => n.Trim())
            .Where(n => n.Length > 0)
            .Distinct(StringComparer.Ordinal)
            .ToList();

        character.Aspects.Clear();
        foreach (var name in cleaned)
        {
            character.Aspects.Add(existing.TryGetValue(name, out var kept) ? kept : new Aspect
            {
                Id = Guid.NewGuid().ToString("N"),
                Name = name,
                Source = AspectSource.Character,
                AttachedTo = character.Id,
            });
        }
    }

    /// <summary>
    /// Replaces the sheet's stunts (bloodlines included — they're stunts
    /// tagged stunt:Bloodline). Name and XP cost are copied from the registry
    /// so the sheet and its version snapshots stay readable if the stunt is
    /// later edited or deleted; a stunt already on the sheet that is no
    /// longer in the registry keeps its stored entry. Unmet prerequisites
    /// are NOT refused: like the Skill Pyramid, the creator only warns.
    /// A stunt appears once unless it's tagged stunt:Repeatable.
    /// Null leaves the stunts alone.
    /// </summary>
    private async Task<IActionResult?> ApplyStunts(Character character, List<CharacterStuntInput>? input, CancellationToken ct)
    {
        if (input is null) return null;
        var ids = input.Select(s => s.StuntId).Distinct().ToList();
        var previous = (character.Stunts ?? new()).GroupBy(s => s.StuntId).ToDictionary(g => g.Key, g => g.First());
        var held = previous.Keys.ToList();
        var user = SessionMiddleware.GetUser(HttpContext)!;
        // A stunt that isn't shared with you can stay on a sheet but not be added to one
        var registry = await _db.Stunts.AsNoTracking()
            .Where(s => ids.Contains(s.Id) && (held.Contains(s.Id) || user.IsAdmin || s.IsCanonical
                || s.CreatorId == user.Id || s.Access.Any(a => a.PlayerId == user.Id)))
            .ToDictionaryAsync(s => s.Id, ct);

        var result = new List<CharacterStunt>();
        foreach (var item in input)
        {
            var note = string.IsNullOrWhiteSpace(item.Note) ? null : item.Note.Trim();
            if (registry.TryGetValue(item.StuntId, out var stunt))
            {
                var repeatable = StuntRules.ParseTags(stunt.TagsJson).Contains(StuntTags.Repeatable);
                if (!repeatable && result.Any(r => r.StuntId == stunt.Id)) continue;
                result.Add(new CharacterStunt { StuntId = stunt.Id, Name = stunt.Name, XpCost = stunt.XpCost, Note = note });
            }
            else if (previous.TryGetValue(item.StuntId, out var kept))
            {
                result.Add(kept with { Note = note });
            }
            else
            {
                return BadRequest(new { message = $"No stunt found with id {item.StuntId}." });
            }
        }
        character.Stunts = result.Count > 0 ? result : null; // null keeps old version hashes stable
        return null;
    }

    /// <summary>
    /// Replaces the sheet's inventory. Works like <see cref="ApplyStunts"/>:
    /// names come from the registry, and an item that has since left the
    /// registry keeps its stored entry. Each item is listed once.
    /// Null leaves the inventory alone.
    /// </summary>
    private async Task<IActionResult?> ApplyInventory(Character character, List<CharacterItemInput>? input, CancellationToken ct)
    {
        if (input is null) return null;
        if (input.Any(i => i.Quantity is < 1 or > ItemRules.MaxQuantity))
            return BadRequest(new { message = $"Item quantities must be between 1 and {ItemRules.MaxQuantity}." });
        if (input.GroupBy(i => i.ItemId).Any(g => g.Count() > 1))
            return BadRequest(new { message = "Each item can be listed once; use its quantity." });

        var ids = input.Select(i => i.ItemId).ToList();
        var registry = await _db.Items.Where(i => ids.Contains(i.Id)).AsNoTracking()
            .ToDictionaryAsync(i => i.Id, i => (i.Name, i.Category), ct);
        var names = registry.ToDictionary(kv => kv.Key, kv => kv.Value.Name);
        foreach (var kept in character.Inventory ?? new()) names.TryAdd(kept.ItemId, kept.Name);
        if (input.FirstOrDefault(i => !names.ContainsKey(i.ItemId)) is { } unknown)
            return BadRequest(new { message = $"No item found with id {unknown.ItemId}." });

        // Only armour can be worn, and only while it is in the registry as armour
        character.Inventory = input.Count == 0 ? null : input.Select(i => new CharacterItem
        {
            ItemId = i.ItemId, Name = names[i.ItemId], Quantity = i.Quantity,
            Note = string.IsNullOrWhiteSpace(i.Note) ? null : i.Note.Trim(),
            Worn = i.Worn && registry.TryGetValue(i.ItemId, out var reg) && reg.Category == ItemRules.Armor,
        }).ToList();
        return null;
    }

    private static void CopyMarks(StressTrack track, List<bool>? marks)
    {
        if (marks is null) return;
        for (var i = 0; i < track.Boxes.Count; i++)
            track.Boxes[i] = i < marks.Count && marks[i];
    }

    private static void ResizeStressTrack(StressTrack track, int targetBoxCount)
    {
        if (track.Boxes.Count == targetBoxCount) return;

        if (track.Boxes.Count < targetBoxCount)
            track.Boxes.AddRange(Enumerable.Repeat(false, targetBoxCount - track.Boxes.Count));
        else
            track.Boxes.RemoveRange(targetBoxCount, track.Boxes.Count - targetBoxCount);
    }
}

public sealed record CharacterSummary
{
    public required string Id { get; init; }
    public required string OwnerId { get; init; }
    public required string Name { get; init; }
    public bool IsNpc { get; init; }
    public required DateTimeOffset UpdatedAt { get; init; }
    /// <summary>Branch whose head is the live (combat) sheet.</summary>
    public string ActiveBranch { get; init; } = "main";
    /// <summary>The signed-in player may open and edit the sheet.</summary>
    public bool CanOpen { get; init; }
}

public sealed record CreateCharacterRequest
{
    public required string OwnerId { get; init; }
    public required string Name { get; init; }
    public bool IsNpc { get; init; }
    public bool IsCivilian { get; init; }
    public int StartingFatePoints { get; init; } = 3;
    public required Dictionary<string, int> Skills { get; init; }

    // Editable condition (optional — null leaves the stored value alone).
    public List<bool>? PhysicalStressBoxes { get; init; }
    public List<bool>? MentalStressBoxes { get; init; }
    public int? CurrentChakra { get; init; }

    /// <summary>The sheet's own aspects, by name (null = unchanged).</summary>
    public List<string>? Aspects { get; init; }

    /// <summary>Stunts (and bloodlines) on the sheet, in order (null = unchanged).</summary>
    public List<CharacterStuntInput>? Stunts { get; init; }

    /// <summary>Items carried, in order (null = unchanged).</summary>
    public List<CharacterItemInput>? Inventory { get; init; }
}

public sealed record UpdateCharacterRequest
{
    /// <summary>Ids of Consequences that have healed; they come off the sheet.</summary>
    public List<string>? HealedConsequences { get; init; }

    public required string Name { get; init; }
    public bool IsCivilian { get; init; }
    /// <summary>NPC flag (null = unchanged).</summary>
    public bool? IsNpc { get; init; }
    /// <summary>Branch the editor is saving on (null = don't check). A
    /// mismatch with the active branch is refused with 409.</summary>
    public string? Branch { get; init; }
    public required Dictionary<string, int> Skills { get; init; }

    // Editable condition (optional — null leaves the stored value alone).
    public List<bool>? PhysicalStressBoxes { get; init; }
    public List<bool>? MentalStressBoxes { get; init; }
    public int? CurrentChakra { get; init; }

    /// <summary>The sheet's own aspects, by name (null = unchanged).</summary>
    public List<string>? Aspects { get; init; }

    /// <summary>Stunts (and bloodlines) on the sheet, in order (null = unchanged).</summary>
    public List<CharacterStuntInput>? Stunts { get; init; }

    /// <summary>Items carried, in order (null = unchanged).</summary>
    public List<CharacterItemInput>? Inventory { get; init; }
}

/// <summary>A stunt the editor puts on a sheet; name / cost come from the registry.</summary>
public sealed record CharacterStuntInput
{
    public int StuntId { get; init; }
    /// <summary>Which choice the stunt was bought for, e.g. "Fire" or "Taijutsu primary".</summary>
    public string? Note { get; init; }
}

/// <summary>An item the editor puts in an inventory; its name comes from the registry.</summary>
public sealed record CharacterItemInput
{
    public int ItemId { get; init; }
    public int Quantity { get; init; } = 1;
    public string? Note { get; init; }
    /// <summary>Armour only: wear it (it then counts in combat).</summary>
    public bool Worn { get; init; }
}
