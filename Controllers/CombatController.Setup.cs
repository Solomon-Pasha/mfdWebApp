// ---------------------------------------------------------------------------
// CombatController.Setup.cs
// Building the board: zones and their borders, and adding or removing units
// (rules: Combat → Zones; Initiative; Stress tracks from Physique / Resolve).
// Units come from a saved sheet or from raw values.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Combat;
using FatedToDie.Data;
using CharacterItem = FatedToDie.Models.CharacterItem;
using ItemRules = FatedToDie.Models.ItemRules;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    // ── Zones ─────────────────────────────────────────────────────────────────────

    [HttpPost("{id}/zones")]
    public IActionResult AddZone(string id, [FromBody] AddZoneRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (string.IsNullOrWhiteSpace(req.Label))
            return BadRequest(new { message = "Zone label is required." });

        var zone = new CombatZone
        {
            Id = Guid.NewGuid().ToString("N"),
            Label = req.Label.Trim(),
            Position = new ZonePosition(req.X, req.Y),
            BorderNorth = req.BorderNorth,
            BorderSouth = req.BorderSouth,
            BorderEast  = req.BorderEast,
            BorderWest  = req.BorderWest,
        };
        s.Zones.Add(zone);
        return Ok(zone);
    }

    [HttpPut("{id}/zones/{zoneId}")]
    public IActionResult UpdateZone(string id, string zoneId, [FromBody] UpdateZoneRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindZone(s, zoneId, out var zone, out missing)) return missing;

        if (!string.IsNullOrWhiteSpace(req.Label)) zone.Label = req.Label.Trim();
        zone.Position   = new ZonePosition(req.X, req.Y);
        zone.BorderNorth = req.BorderNorth;
        zone.BorderSouth = req.BorderSouth;
        zone.BorderEast  = req.BorderEast;
        zone.BorderWest  = req.BorderWest;
        s.DropStaleMelee();
        return Ok(zone);
    }

    /// <summary>
    /// PUT /api/combat/{id}/zones/{zoneId}/border
    /// Sets one border of a zone and mirrors it onto the neighbouring
    /// zone's opposite side, so both agree on the cost of that edge.
    /// Value: -1 = impassable, 0 = open, n = costs 1 + n shifts to cross.
    /// </summary>
    [HttpPut("{id}/zones/{zoneId}/border")]
    public IActionResult SetBorder(string id, string zoneId, [FromBody] SetBorderRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindZone(s, zoneId, out var zone, out missing)) return missing;
        if (req.Value < -1 || req.Value > 20)
            return BadRequest(new { message = "Border must be between -1 (impassable) and 20." });

        var dir = char.ToUpperInvariant(req.Direction.FirstOrDefault());
        if (!SetSide(zone, dir, req.Value))
            return BadRequest(new { message = "Direction must be N, E, S or W." });

        var neighbour = s.Neighbour(zone, dir);
        if (neighbour is not null)
            SetSide(neighbour, dir switch { 'N' => 'S', 'S' => 'N', 'E' => 'W', _ => 'E' }, req.Value);
        s.DropStaleMelee();

        return Ok(new { zone, neighbour });
    }

    private static bool SetSide(CombatZone z, char dir, int value)
    {
        switch (dir)
        {
            case 'N': z.BorderNorth = value; return true;
            case 'E': z.BorderEast  = value; return true;
            case 'S': z.BorderSouth = value; return true;
            case 'W': z.BorderWest  = value; return true;
            default: return false;
        }
    }

    [HttpDelete("{id}/zones/{zoneId}")]
    public IActionResult RemoveZone(string id, string zoneId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindZone(s, zoneId, out var zone, out missing)) return missing;
        if (zone.EntityIds.Count > 0)
            return Conflict(new { message = "Cannot remove a zone that contains entities. Move them first." });
        s.Zones.Remove(zone);
        // Kamui changes on the zone's edges go with it
        s.KamuiEdges.RemoveAll(e => e.ZoneAId == zone.Id || e.ZoneBId == zone.Id);
        s.RefreshKamui();
        return NoContent();
    }

    // ── Units ─────────────────────────────────────────────────────────────────────

    /// <summary>Longest stress track a hand-made unit can have (a sheet's tops out at 8).</summary>
    private const int MaxStressBoxes = 100;
    [HttpPost("{id}/entities")]
    public IActionResult AddEntity(string id, [FromBody] AddEntityRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (string.IsNullOrWhiteSpace(req.Name))
            return BadRequest(new { message = "Entity name is required." });
        if (req.PhysicalStressBoxes is < 0 or > MaxStressBoxes || req.MentalStressBoxes is < 0 or > MaxStressBoxes)
            return BadRequest(new { message = $"Stress boxes must be between 0 and {MaxStressBoxes}." });

        CombatZone? zone = null;
        if (!string.IsNullOrWhiteSpace(req.ZoneId))
        {
            zone = s.Zones.FirstOrDefault(z => z.Id == req.ZoneId);
            if (zone is null)
                return NotFound(new { message = $"No zone '{req.ZoneId}'." });
            if (zone.EntityIds.Count >= CombatSession.MaxEntitiesPerZone)
                return Conflict(ZoneFullMessage(zone));
        }

        // Each stress track length is set by the Physique/Resolve rank at
        // combat start. The request supplies these directly.
        var entity = new CombatEntity
        {
            Id = Guid.NewGuid().ToString("N"),
            CharacterId = req.CharacterId,
            Name = req.Name.Trim(),
            InitiativeScore = req.InitiativeScore,
            ChakraMax = req.ChakraMax,
            ChakraCurrent = req.ChakraMax,
            FatePoints = req.FatePoints,
            PhysicalStress = new StressTrack
            {
                BoxCount = req.PhysicalStressBoxes,
                Filled   = new bool[req.PhysicalStressBoxes],
            },
            MentalStress = new StressTrack
            {
                BoxCount = req.MentalStressBoxes,
                Filled   = new bool[req.MentalStressBoxes],
            },
            CharacterAspectTexts = req.CharacterAspects ?? new(),
        };

        PlaceNewEntity(s, entity, zone);
        return Ok(entity);
    }

    /// <summary>
    /// POST /api/combat/{id}/entities/from-character
    /// Adds a saved character to the combat, reading its stats from the
    /// character sheet:
    ///   Initiative       = Alertness rank (ties broken by Athletics)
    ///   Physical stress  = boxes for Physique rank
    ///   Mental stress    = boxes for Resolve rank
    ///   Chakra           = sheet's current / max chakra
    ///   Fate points, aspects, unhealed Consequences copied from the sheet
    /// A player character can only be in a combat once; NPC sheets can be
    /// added repeatedly and get numbered names ("Bandit 2", "Bandit 3"…).
    /// NPCs don't carry state between encounters, so every copy starts
    /// fresh: full chakra, no Consequences. Stress always starts empty.
    /// </summary>
    [HttpPost("{id}/entities/from-character")]
    public async Task<IActionResult> AddFromCharacter(
        string id, [FromBody] AddFromCharacterRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (s.Phase == CombatPhase.Ended)
            return BadRequest(new { message = "This combat has ended." });

        var zone = s.Zones.FirstOrDefault(z => z.Id == req.ZoneId);
        if (zone is null)
            return NotFound(new { message = $"No zone '{req.ZoneId}'." });
        if (zone.EntityIds.Count >= CombatSession.MaxEntitiesPerZone)
            return Conflict(ZoneFullMessage(zone));

        var charEntity = await _db.Characters
            .AsNoTracking()
            .Include(c => c.CharacterSkills).ThenInclude(cs => cs.Skill)
            .FirstOrDefaultAsync(c => c.Id == req.CharacterId, ct);
        if (charEntity is null)
            return NotFound(new { message = $"No character '{req.CharacterId}'." });

        var sheet = CharacterMapper.ToModel(charEntity);
        var existing = s.Entities.Values.Count(e => e.CharacterId == sheet.Id);
        var wornArmour = await WornArmourAsync(sheet.Inventory, ct);

        if (existing > 0 && !sheet.IsNpc)
            return Conflict(new { message = $"{sheet.Name} is already in this combat." });

        int Rank(string skill) =>
            sheet.Skills.TryGetValue(skill, out var entry) ? entry.Rank : 0;

        var physicalBoxes = FatedToDie.Models.StressTracks.BoxCountForRank(Rank("Physique"));
        var mentalBoxes   = FatedToDie.Models.StressTracks.BoxCountForRank(Rank("Resolve"));

        var entity = new CombatEntity
        {
            Id                = Guid.NewGuid().ToString("N"),
            CharacterId       = sheet.Id,
            Name              = existing > 0 ? $"{sheet.Name} {existing + 1}" : sheet.Name,
            InitiativeScore   = Rank("Alertness"),
            AthleticsTiebreak = Rank("Athletics"),
            ChakraMax         = sheet.Chakra?.MaxChakra ?? 0,
            ChakraCurrent     = sheet.IsNpc
                                    ? sheet.Chakra?.MaxChakra ?? 0
                                    : sheet.Chakra?.CurrentChakra ?? 0,
            FatePoints        = sheet.FatePoints,
            PhysicalStress    = new StressTrack { BoxCount = physicalBoxes, Filled = new bool[physicalBoxes] },
            MentalStress      = new StressTrack { BoxCount = mentalBoxes,   Filled = new bool[mentalBoxes] },
            PhysicalMildSlots = 1 + FatedToDie.Models.Consequences.ExtraMildSlots(Rank("Physique")),
            MentalMildSlots   = 1 + FatedToDie.Models.Consequences.ExtraMildSlots(Rank("Resolve")),
            CharacterAspectTexts = sheet.Aspects.Select(a => a.Name).ToList(),
            Consequences      = sheet.IsNpc ? new() : SheetConsequences(sheet),
            Armors            = wornArmour,
        };

        // Its combination stunts, so the board previews its first roll right
        await LoadAbilities(entity, ct);
        PlaceNewEntity(s, entity, zone);
        return Ok(entity);
    }

    /// <summary>
    /// The armour a sheet wears, as it stands when the unit joins the fight
    /// (rules: Armor). Ratings come from the registry, never the sheet; carried
    /// but unworn armour, and items that aren't armour any more, do nothing.
    /// Later sheet edits don't reach a fight already under way.
    /// </summary>
    private async Task<List<ActiveArmor>> WornArmourAsync(List<CharacterItem>? inventory, CancellationToken ct)
    {
        var wornIds = (inventory ?? new()).Where(i => i.Worn).Select(i => i.ItemId).Distinct().ToList();
        if (wornIds.Count == 0) return new();
        var items = await _db.Items.AsNoTracking()
            .Where(i => wornIds.Contains(i.Id) && i.Category == ItemRules.Armor).ToListAsync(ct);
        return items.Where(i => i.ArmorRating > 0).Select(i => new ActiveArmor
        {
            Id = Guid.NewGuid().ToString("N"),
            SourceName = i.Name,
            ItemId = i.Id,
            Rating = i.ArmorRating,
            Ablative = i.Ablative,
            // "Both" and "Energy" stop energy; only "Physical" and "Both" stop physical force
            Energy = i.ArmorStops != "Physical",
            StopsPhysical = i.ArmorStops != "Energy",
        }).ToList();
    }

    [HttpDelete("{id}/entities/{entityId}")]
    public IActionResult RemoveEntity(string id, string entityId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!s.Entities.Remove(entityId))
            return NotFound(new { message = $"No entity '{entityId}'." });

        // Remove from whatever zone they're in
        foreach (var zone in s.Zones)
            zone.EntityIds.Remove(entityId);

        // Remove from melee pairs
        s.MeleePairs.RemoveAll(p => p.EntityIdA == entityId || p.EntityIdB == entityId);

        // Remove from the turn order
        s.RemoveFromInitiative(entityId);

        foreach (var c in s.Constructs) { c.ProtectedIds.Remove(entityId); c.TrappedIds.Remove(entityId); }
        s.RefreshZoneEffects();
        return NoContent();
    }

    /// <summary>
    /// The sheet's unhealed Consequences: their slots stay used until they
    /// heal (rules: Consequences and Injury), and they can be invoked and
    /// hurt rolls as before. No free tags: those went with the old fight.
    /// </summary>
    private static List<Consequence> SheetConsequences(FatedToDie.Models.Character sheet) =>
        sheet.PhysicalConsequences.Active.Concat(sheet.MentalConsequences.Active)
            .Where(c => !c.IsHealed)
            .Select(c => new Consequence
            {
                Id = c.Id,
                Severity = Enum.Parse<ConsequenceSeverity>(c.Severity.ToString()),
                Text = c.Text ?? $"{c.Severity} consequence",
                Track = Enum.Parse<StressTrackKind>(c.TrackType.ToString()),
                FromSheet = true,
            })
            .ToList();

    /// <summary>Registers a new entity, puts it in a zone, and — if combat
    /// is already running — slots it into the initiative order.</summary>
    private static void PlaceNewEntity(CombatSession s, CombatEntity entity, CombatZone? zone)
    {
        s.Entities[entity.Id] = entity;
        zone?.EntityIds.Add(entity.Id);
        if (s.Phase == CombatPhase.Active)
            s.InsertIntoInitiative(entity);
        s.RefreshZoneEffects();
    }

    private static object ZoneFullMessage(CombatZone zone) => new
    {
        message = $"{zone.Label} is full — a zone can hold at most " +
                  $"{CombatSession.MaxEntitiesPerZone} units.",
    };
}
