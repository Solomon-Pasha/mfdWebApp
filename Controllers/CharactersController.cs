// ---------------------------------------------------------------------------
// CharactersController.cs
// REST endpoints for character sheets.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Models;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/characters")]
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
    /// for a list row. No per-player filtering yet.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAll(CancellationToken cancellationToken)
    {
        var entities = await _db.Characters
            .AsNoTracking()
            .OrderBy(c => c.Name)
            .ToListAsync(cancellationToken);

        var summaries = entities.Select(e => new CharacterSummary
        {
            Id = e.Id,
            OwnerId = e.OwnerId,
            Name = e.Name,
            IsNpc = e.IsNpc,
            UpdatedAt = e.UpdatedAt,
            ActiveBranch = e.ActiveBranch,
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
        if (string.IsNullOrWhiteSpace(request.Name))
            return BadRequest(new { message = "Character name is required." });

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
        ApplyCondition(character, request.PhysicalStressBoxes, request.MentalStressBoxes, request.CurrentChakra);
        ApplyAspects(character, request.Aspects);

        var entity = CharacterMapper.ToEntity(character);
        var skillRows = CharacterMapper.BuildSkillRows(character.Id, character.Skills, skillNameToId).ToList();

        _db.Characters.Add(entity);
        _db.CharacterSkills.AddRange(skillRows);

        // Grant creator access automatically.
        _db.CharacterAccess.Add(new CharacterAccessEntity
        {
            CharacterId = character.Id,
            PlayerId = request.OwnerId,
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
        ApplyCondition(character, request.PhysicalStressBoxes, request.MentalStressBoxes, request.CurrentChakra);
        ApplyAspects(character, request.Aspects);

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
    /// query. Returns only names that actually exist in the Skills table —
    /// the caller should check for any names missing from the result.
    /// </summary>
    private async Task<Dictionary<string, int>> ResolveSkillIds(
        IEnumerable<string> skillNames,
        CancellationToken cancellationToken)
    {
        var names = skillNames.ToList();
        return await _db.Skills
            .Where(s => names.Contains(s.Name))
            .ToDictionaryAsync(s => s.Name, s => s.Id, cancellationToken);
    }

    private static void ApplySkillsAndDerivedFields(
        Character character,
        Dictionary<string, int> skills,
        bool isCivilian)
    {
        character.Skills = skills.ToDictionary(
            kv => kv.Key,
            kv => new SkillEntry { Skill = kv.Key, Rank = kv.Value });
        character.TotalXp = skills.Sum(kv => Models.Skills.CumulativeCost(kv.Key, kv.Value));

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
}

public sealed record UpdateCharacterRequest
{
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
}
