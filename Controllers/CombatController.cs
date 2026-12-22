// ---------------------------------------------------------------------------
// CombatController.cs
// REST API for the in-memory combat simulator.
//
//   GET    /api/combat                          — list active sessions
//   POST   /api/combat                          — create session
//   GET    /api/combat/{id}                     — get full session state
//   DELETE /api/combat/{id}                     — end and remove session
//
//   POST   /api/combat/{id}/zones               — add a zone
//   PUT    /api/combat/{id}/zones/{zoneId}      — update zone (label, borders)
//   PUT    /api/combat/{id}/zones/{zoneId}/border — set one border (mirrored to neighbour)
//   DELETE /api/combat/{id}/zones/{zoneId}      — remove zone
//
//   POST   /api/combat/{id}/entities            — add entity (raw values) to session
//   POST   /api/combat/{id}/entities/from-character — add a saved character
//                                                  (stats read from its sheet)
//   DELETE /api/combat/{id}/entities/{entityId} — remove entity
//   POST   /api/combat/{id}/entities/{entityId}/move — move entity to a zone
//                                                  (costs 1 + Border per zone crossed)
//   POST   /api/combat/{id}/entities/{entityId}/actions/spend  — spend a Standard / Supplemental (reflexive = off-turn)
//   POST   /api/combat/{id}/entities/{entityId}/actions/adjust — GM ± an action pool (this round or per turn)
//   POST   /api/combat/{id}/entities/{entityId}/sprint     — spend a Standard: +1 + Athletics SDC shifts
//   POST   /api/combat/{id}/entities/{entityId}/quick-step — spend a Supplemental: +1 shift
//   POST   /api/combat/{id}/entities/{entityId}/movement-adjust — GM ± shifts
//   GET    /api/combat/{id}/entities/{entityId}/abilities  — skills + jutsu with combat profiles
//   POST   /api/combat/{id}/entities/{entityId}/attack     — attack / maneuver roll vs another unit
//                                                  (with aspect invokes for either side)
//   POST   /api/combat/{id}/entities/{entityId}/area-attack — area attack / maneuver: one roll,
//                                                  every target defends on its own
//   POST   /api/combat/{id}/entities/{entityId}/absorb     — take consequences for overflowing stress
//   POST   /api/combat/{id}/entities/{entityId}/full-defense — Full Defense for the round
//   POST   /api/combat/{id}/entities/{entityId}/cast   — cast a jutsu's effects (buffs, debuffs,
//                                                  power-up aspect, armor, initiative) on units;
//                                                  zone effects on picked zones (ZoneIds), barriers
//                                                  round the target, movement to DestinationZoneId;
//                                                  allowed before combat starts (no action)
//   PATCH  /api/combat/{id}/entities/{entityId}/buffs/{buffId} — switch a buff to its alt value
//   DELETE /api/combat/{id}/entities/{entityId}/buffs/{buffId} — dispel / end a buff
//   DELETE /api/combat/{id}/entities/{entityId}/armors/{armorId} — end jutsu armor
//   DELETE /api/combat/{id}/zone-effects/{effectId}          — end a zone effect (GM / dispelled)
//   DELETE /api/combat/{id}/constructs/{constructId}         — break / dismiss a construct
//   POST   /api/combat/{id}/entities/{entityId}/dispel/{jutsuId} — the caster ends one of its jutsu
//                                                  everywhere (buffs, armor, aspects, zone effects,
//                                                  constructs); free, any time
//   POST   /api/combat/{id}/constructs/{constructId}/damage  — GM: stress on a barrier
//
//   POST   /api/combat/{id}/start               — lock initiative order, begin
//   POST   /api/combat/{id}/next-turn           — advance to next entity's turn
//   POST   /api/combat/{id}/end-round           — end current round (zone hazards resolve, then
//                                                  fragile aspects clear, melee resets, expiry)
//   POST   /api/combat/{id}/end                 — end the fight (results not committed)
//   GET    /api/combat/{id}/summary             — end-of-fight stats per combatant,
//                                                  flagged by whether you own the sheet
//   GET    /api/combat/{id}/log                 — download the combat log as a .txt file
//
//   POST   /api/combat/{id}/melee               — declare melee pair
//   DELETE /api/combat/{id}/melee               — break melee pair
//
//   POST   /api/combat/{id}/aspects/scene       — add scene aspect
//   DELETE /api/combat/{id}/aspects/scene/{aspectId}
//   POST   /api/combat/{id}/zones/{zoneId}/aspects     — add zone aspect
//   DELETE /api/combat/{id}/zones/{zoneId}/aspects/{aspectId}
//   POST   /api/combat/{id}/entities/{entityId}/aspects — add entity aspect
//   DELETE /api/combat/{id}/entities/{entityId}/aspects/{aspectId}
//   PATCH  /api/combat/{id}/aspects/{aspectId}/tag     — use a free tag on an aspect
//
// Attack, area-attack and cast all apply the jutsu's Advantage /
// Disadvantage rows (Combat/JutsuAdvantages.cs, CheckAdvantages and friends):
// off-turn use needs Reflexive Casting, Elemental Requirement needs
// `elementSource`, Clear (Straight) Path checks walls, Attack/Block Bonus rows
// add to rolls (`condition` switches conditional ones on), Static Effect,
// Does Not Deal Stress, Creates Aspect, Selective / Excludes user + melee,
// Multi-Taggable, Breaks Painfully, Skill Bonus / Penalty on the user, and
// the −10 strain elemental-source discount at casting.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Diagnostics.CodeAnalysis;
using System.Text.Json;
using FatedToDie.Combat;
using FatedToDie.Data;
using FatedToDie.Middleware;
using StuntEffect = FatedToDie.Models.StuntEffect;
using StuntBonusCalc = FatedToDie.Models.StuntBonusCalc;
using BonusSubject = FatedToDie.Models.BonusSubject;
using StuntSheetFacts = FatedToDie.Models.StuntSheetFacts;
using StuntRules = FatedToDie.Models.StuntRules;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/combat")]
[ServiceFilter(typeof(RequireAuthFilter))]
public sealed class CombatController : ControllerBase
{
    /// <summary>Longest stress track a hand-made unit can have (a sheet's tops out at 8).</summary>
    private const int MaxStressBoxes = 100;

    private readonly CombatSessionStore _store;
    private readonly FatedToDieDbContext _db;

    public CombatController(CombatSessionStore store, FatedToDieDbContext db)
    {
        _store = store;
        _db = db;
    }

    // ── Lookups: the session / unit a route names, or the 404 to return ──────
    // Used as `if (!FindSession(id, out var s, out var missing)) return missing;`

    private bool FindSession(string id, [NotNullWhen(true)] out CombatSession? s, [NotNullWhen(false)] out IActionResult? missing)
    {
        s = _store.Get(id);
        missing = s is null ? NotFound(new { message = $"No session '{id}'." }) : null;
        return s is not null;
    }

    private bool FindEntity(CombatSession s, string entityId, [NotNullWhen(true)] out CombatEntity? e, [NotNullWhen(false)] out IActionResult? missing)
    {
        missing = s.Entities.TryGetValue(entityId, out e) ? null : NotFound(new { message = $"No entity '{entityId}'." });
        return e is not null;
    }

    private bool FindZone(CombatSession s, string zoneId, [NotNullWhen(true)] out CombatZone? zone, [NotNullWhen(false)] out IActionResult? missing)
    {
        zone = s.Zones.FirstOrDefault(z => z.Id == zoneId);
        missing = zone is null ? NotFound(new { message = $"No zone '{zoneId}'." }) : null;
        return zone is not null;
    }

    // ── Session CRUD ────────────────────────────────────────────────────────

    [HttpGet]
    public IActionResult List()
        => Ok(_store.GetAll().Select(s => new
        {
            s.Id, s.Name, s.Description, s.Phase, s.Round,
            s.CreatedAt,
            EntityCount = s.Entities.Count,
            ZoneCount = s.Zones.Count,
        }));

    [HttpPost]
    public IActionResult Create([FromBody] CreateSessionRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Name))
            return BadRequest(new { message = "Session name is required." });

        var session = _store.Create(req.Name.Trim(), req.Description?.Trim());
        session.IsCanonical = req.IsCanonical;
        return CreatedAtAction(nameof(Get), new { id = session.Id }, session);
    }

    [HttpGet("{id}")]
    public IActionResult Get(string id)
    {
        return FindSession(id, out var s, out var missing) ? Ok(s) : missing;
    }

    [HttpDelete("{id}")]
    public IActionResult Delete(string id)
    {
        if (!_store.Delete(id))
            return NotFound(new { message = $"No session '{id}'." });
        return NoContent();
    }

    // ── Zones ───────────────────────────────────────────────────────────────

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
        return NoContent();
    }

    // ── Entities ─────────────────────────────────────────────────────────────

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
    ///   Fate points, aspects copied from the sheet
    /// A player character can only be in a combat once; NPC sheets can be
    /// added repeatedly and get numbered names ("Bandit 2", "Bandit 3"…).
    /// NPCs don't carry state between encounters, so every copy starts
    /// fresh at full chakra (stress and consequences always start empty).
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
            CharacterAspectTexts = sheet.Aspects.Select(a => a.Name).ToList(),
        };

        PlaceNewEntity(s, entity, zone);
        return Ok(entity);
    }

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

    /// <summary>
    /// Puts a unit in another zone (checks are the caller's): moving away
    /// breaks its melee pairs, loses zone-bound aspects (Defend the Log), and
    /// zone effects are re-applied (zone buffs gained / lost).
    /// </summary>
    private static void Relocate(CombatSession s, CombatEntity entity, CombatZone target)
    {
        foreach (var zone in s.Zones) zone.EntityIds.Remove(entity.Id);
        s.MeleePairs.RemoveAll(p => p.EntityIdA == entity.Id || p.EntityIdB == entity.Id);
        target.EntityIds.Add(entity.Id);
        var lost = entity.TemporaryAspects.Where(a => a.BoundZoneId is { } z && z != target.Id).ToList();
        foreach (var a in lost)
        {
            entity.TemporaryAspects.Remove(a);
            s.AddLog($"{entity.Name} leaves the area of “{a.Text}” and loses it.");
        }
        s.RefreshZoneEffects();
    }

    /// <summary>Checks a movement jutsu's route (H1); returns a refusal
    /// message or null. <paramref name="who"/> names the unit moving.</summary>
    private static string? CheckJutsuMove(CombatSession s, AbilityProfile ability, MovementDef mv, int effect,
        CombatEntity who, CombatZone from, CombatZone dest)
    {
        if (from.Id == dest.Id) return null;
        if (dest.EntityIds.Count >= CombatSession.MaxEntitiesPerZone)
            return $"{dest.Label} is full.";
        if (s.TrapFor(who.Id) is { } trap)
            return $"{who.Name} is caught in {trap.Name} and can't leave until it breaks.";
        int zones = Math.Max(0, mv.Zones.Eval(effect, ability.Rank));
        int ignore = Math.Max(0, mv.IgnoreBorder?.Eval(effect, ability.Rank) ?? 0);
        var cost = s.JutsuMoveCost(from, dest, zones, ignore, mv.Straight);
        if (cost is null)
            return mv.Straight
                ? $"{ability.Name} only moves in a straight line, and walls or the map edge are in the way to {dest.Label}."
                : $"There's no way from {from.Label} to {dest.Label}.";
        if (cost > zones)
            return $"Reaching {dest.Label} costs {cost} (1 + Border per zone{(ignore > 0 ? $", {ignore} border ignored" : "")}); " +
                   $"{ability.Name} at Effect {effect} moves {zones}.";
        return null;
    }

    private static object ZoneFullMessage(CombatZone zone) => new
    {
        message = $"{zone.Label} is full — a zone can hold at most " +
                  $"{CombatSession.MaxEntitiesPerZone} units.",
    };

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
    /// Moves an entity to another zone.
    ///
    /// Setup phase: free placement, no movement cost.
    /// Active phase: only the entity whose turn it is may move, and the
    /// cheapest route's border cost (1 + Border per zone crossed) must fit
    /// in its remaining movement shifts for the round. The cost is then
    /// deducted. <c>Force = true</c> skips the turn and budget checks (GM
    /// override: knock-backs, corrections) and costs nothing.
    ///
    /// Refusals return 409 with a <c>reason</c>: full | turn | budget | route.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/move")]
    public IActionResult MoveEntity(string id, string entityId, [FromBody] MoveEntityRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var entity, out missing)) return missing;
        if (s.Phase == CombatPhase.Ended)
            return BadRequest(new { message = "This combat has ended." });

        var target = s.Zones.FirstOrDefault(z => z.Id == req.ZoneId);
        if (target is null)
            return NotFound(new { message = $"No zone '{req.ZoneId}'." });

        // Staying put is a no-op (and must not trip the capacity check)
        var from = s.ZoneOf(entityId);
        if (from?.Id == target.Id)
            return Ok(new { entityId, zoneId = req.ZoneId, cost = 0, entity.MovementRemaining });

        if (target.EntityIds.Count >= CombatSession.MaxEntitiesPerZone)
            return Conflict(new
            {
                reason = "full",
                message = $"{target.Label} is full — a zone can hold at most " +
                          $"{CombatSession.MaxEntitiesPerZone} units.",
            });

        if (!req.Force && s.Phase == CombatPhase.Active && s.TrapFor(entityId) is { } trap)
            return Conflict(new
            {
                reason = "trapped",
                message = $"{entity.Name} is caught in {trap.Name} and can't leave until it breaks.",
            });

        int cost = 0;
        bool budgeted = s.Phase == CombatPhase.Active && !req.Force && from is not null;
        if (budgeted)
        {
            if (s.CurrentEntityId != entityId)
                return Conflict(new
                {
                    reason = "turn",
                    message = $"It isn't {entity.Name}'s turn. Shift + right-click to move anyway.",
                });

            var cheapest = s.CheapestMoveCost(from!, target);
            if (cheapest is null)
                return Conflict(new
                {
                    reason = "route",
                    message = $"There's no way from {from!.Label} to {target.Label} — the borders are impassable.",
                });

            cost = cheapest.Value;
            if (cost > entity.MovementRemaining)
                return Conflict(new
                {
                    reason = "budget",
                    cost,
                    remaining = entity.MovementRemaining,
                    message = $"Reaching {target.Label} costs {cost} shift{(cost == 1 ? "" : "s")}; " +
                              $"{entity.Name} has {entity.MovementRemaining} left this round. " +
                              (entity.ActionsLeft.Standard > 0 ? "Sprint for more. " : ""),
                });
        }

        Relocate(s, entity, target);
        entity.MovementSpent += cost;
        return Ok(new { entityId, zoneId = req.ZoneId, cost, entity.MovementRemaining });
    }

    // ── Actions and movement ─────────────────────────────────────────────────

    /// <summary>
    /// Checks that an entity may act now: combat active, not taken out, and
    /// its own turn — unless the action is reflexive (taken outside its
    /// turn, e.g. a Reflexive Casting jutsu) or forced by the GM.
    /// </summary>
    private IActionResult? CheckCanAct(CombatSession s, CombatEntity e, bool offTurnAllowed = false)
    {
        if (s.Phase != CombatPhase.Active)
            return Conflict(new { reason = "phase", message = "Start the combat before taking actions." });
        if (e.IsTakenOut)
            return Conflict(new { reason = "out", message = $"{e.Name} has been taken out." });
        if (!offTurnAllowed && s.CurrentEntityId != e.Id)
            return Conflict(new
            {
                reason = "turn",
                message = $"It isn't {e.Name}'s turn — mark the action as reflexive to use it off-turn.",
            });
        return null;
    }

    /// <summary>Checks, then spends, one action. Returns a refusal or null.</summary>
    private IActionResult? Spend(CombatSession s, CombatEntity e, ActionKind kind, bool offTurnAllowed = false)
    {
        if (CheckCanAct(s, e, offTurnAllowed) is { } refusal) return refusal;
        if (e.TrySpend(kind) is { } message)
            return Conflict(new { reason = "actions", message });
        return null;
    }

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/actions/spend
    /// Spends one action from the entity's pools (an attack, maneuver,
    /// block, jutsu…). Supplementals fall back to the Standard when none are
    /// left. <c>Reflexive = true</c> allows it outside the entity's turn; it
    /// still comes out of the same pools.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/actions/spend")]
    public IActionResult SpendAction(string id, string entityId, [FromBody] SpendActionRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        if (Spend(s, e, req.Kind, req.Reflexive || req.Force) is { } refusal) return refusal;
        return Ok(e);
    }

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/actions/adjust
    /// GM adjustment of an action pool. <c>PerTurn = false</c> changes what's
    /// left this round (refund, jutsu granting an extra action);
    /// <c>PerTurn = true</c> changes the allowance from next round on (and
    /// moves this round's remainder by the same amount).
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/actions/adjust")]
    public IActionResult AdjustActions(string id, string entityId, [FromBody] AdjustActionRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        if (s.Phase == CombatPhase.Ended)
            return BadRequest(new { message = "This combat has ended." });

        if (req.PerTurn)
            e.ActionsPerTurn.Set(req.Kind, e.ActionsPerTurn.Get(req.Kind) + req.Delta);
        // Setup: keep "left" equal to the allowance; Active: shift the remainder
        if (s.Phase == CombatPhase.Setup)
            e.ActionsLeft = e.ActionsPerTurn.Clone();
        else
            e.ActionsLeft.Set(req.Kind, e.ActionsLeft.Get(req.Kind) + req.Delta);
        return Ok(e);
    }

    /// <summary>
    /// Sprint: spends a Standard action and adds 1 + (Athletics vs TN 0) SDC
    /// shifts to the movement balance. Rolled server-side with 4dF (faces
    /// -3/0/+3); -3 per quick step already taken this round.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/sprint")]
    public async Task<IActionResult> Sprint(string id, string entityId, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        // Passive stunt bonuses to Athletics (Iron Nerve…) add to the roll
        var athletics = (await LoadAbilities(e, ct)).Find(new AbilityRef { Kind = "skill", Name = "Athletics" });
        if (Spend(s, e, ActionKind.Standard) is { } refusal) return refusal;

        var dice = Enumerable.Range(0, 4).Select(_ => (Random.Shared.Next(3) - 1) * 3).ToArray();
        // Buffs and debuffs on Athletics (jutsu) add to the Sprint roll
        var roll = new RollBreakdown().Base("Athletics", e.AthleticsTiebreak).Dice(dice)
            .Add(athletics?.StuntLabel ?? "Stunts", athletics?.StuntBonus ?? 0)
            .AddRange(e.BuffTerms(new AbilityProfile { Kind = "skill", Name = "Athletics" }))
            .Add("Quick steps", -3 * e.QuickSteps);
        var modifier = roll.ModifierTotal;
        var total = roll.Total; // vs TN 0
        var sdc = (int)Math.Floor(total / 10.0);
        s.AddLog($"{e.Name} sprints: {roll.Format()} → SDC {sdc}, {Math.Max(0, 1 + sdc)} shift{(Math.Max(0, 1 + sdc) == 1 ? "" : "s")}.");

        e.Sprints.Add(new SprintRoll
        {
            Dice = dice,
            Athletics = e.AthleticsTiebreak,
            Modifier = modifier,
            Total = total,
            Sdc = sdc,
            Shifts = Math.Max(0, 1 + sdc),
        });
        return Ok(e);
    }

    /// <summary>
    /// Quick step: spends a Supplemental action (or the Standard, if no
    /// Supplementals are left) for 1 shift. Each quick step is -3 on later
    /// Sprint rolls and takes 1 shift off every Sprint this round.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/quick-step")]
    public IActionResult QuickStep(string id, string entityId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        if (Spend(s, e, ActionKind.Supplemental) is { } refusal) return refusal;

        e.QuickSteps++;
        return Ok(e);
    }

    /// <summary>
    /// GM adjustment to an entity's movement shifts for this round (Sprint
    /// jutsu, rulings). Allowed at any time during an active combat.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/movement-adjust")]
    public IActionResult AdjustMovement(string id, string entityId, [FromBody] MovementAdjustRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        if (s.Phase != CombatPhase.Active)
            return Conflict(new { reason = "phase", message = "Movement shifts only apply once combat has started." });

        e.MovementAdjustment += req.Delta;
        // Never let the total drop below what has already been spent
        var floor = e.MovementSpent - e.MovementFromActions;
        if (e.MovementAdjustment < floor) e.MovementAdjustment = floor;
        return Ok(e);
    }

    // ── Abilities (skills panel) ─────────────────────────────────────────────

    /// <summary>
    /// GET /api/combat/{id}/entities/{entityId}/abilities
    /// The entity's skills (rank &gt; 0) and known jutsu from its character
    /// sheet, each with its combat profile (range, attack kinds, defences,
    /// weapon — see CombatProfiles.cs). The client shows the ones with
    /// <c>profile.combat</c> and groups them by role tag.
    /// </summary>
    [HttpGet("{id}/entities/{entityId}/abilities")]
    public async Task<IActionResult> GetAbilities(string id, string entityId, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;

        var set = await LoadAbilities(e, ct);
        return Ok(new { entityId, characterId = e.CharacterId, skills = set.Skills, jutsu = set.Jutsu });
    }

    private sealed record AbilitySet(List<AbilitySkill> Skills, List<AbilityJutsu> Jutsu)
    {
        public AbilityProfile? Find(AbilityRef r) =>
            r.Kind == "jutsu"
                ? Jutsu.FirstOrDefault(j => j.JutsuId == r.JutsuId)?.Profile
                : Skills.FirstOrDefault(sk => string.Equals(sk.Name, r.Name, StringComparison.OrdinalIgnoreCase))?.Profile;
    }

    /// <summary>Reads an entity's skills and jutsu from its sheet and builds
    /// their combat profiles.</summary>
    private async Task<AbilitySet> LoadAbilities(CombatEntity e, CancellationToken ct)
    {
        var skillRows = await _db.CharacterSkills
            .AsNoTracking()
            .Where(cs => cs.CharacterId == e.CharacterId && cs.Rank > 0)
            .Include(cs => cs.Skill)
            .ToListAsync(ct);

        var jutsuRows = await _db.CharacterJutsu
            .AsNoTracking()
            .Where(cj => cj.CharacterId == e.CharacterId)
            .Include(cj => cj.Jutsu)
            .ToListAsync(ct);

        // For sheets whose Effect range uses another skill's AB, stunt
        // bonuses and stunt-action jutsu levels
        int RankOf(string name) =>
            skillRows.FirstOrDefault(cs => string.Equals(cs.Skill.Name, name, StringComparison.OrdinalIgnoreCase))?.Rank ?? 0;

        var stunts = await ActiveStunts(e.CharacterId, RankOf, jutsuRows, ct);

        var skills = skillRows
            .OrderByDescending(cs => cs.Rank).ThenBy(cs => cs.Skill.Name)
            .Select(cs =>
            {
                var tags = CombatProfiles.ParseStrings(cs.Skill.TagsJson);
                var bonus = StuntBonusCalc.For(BonusSubject.Skill(cs.Skill.Name, cs.Rank, cs.Skill.Category, tags), stunts, RankOf);
                var profile = CombatProfiles.ForSkill(cs.Skill.Name, cs.Rank, tags) with
                {
                    StuntBonus = Amounts.Sum(bonus.Select(b => b.Value)),
                    StuntLabel = bonus.Count == 0 ? null : string.Join(", ", bonus.Select(b => b.Stunt).Distinct()),
                };
                return new AbilitySkill
                {
                    Name           = cs.Skill.Name,
                    Rank           = cs.Rank,
                    Specialization = cs.Specialization,
                    Category       = cs.Skill.Category,
                    Tags           = tags,
                    Profile        = profile,
                };
            })
            .ToList();

        var jutsu = jutsuRows
            .OrderBy(cj => cj.Jutsu.Name)
            .Select(cj =>
            {
                // Stunt actions (src:StuntAction) roll at their skill's rank
                int level = CombatProfiles.LevelSkillOf(cj.Jutsu) is { } ls ? RankOf(ls) : cj.Level;
                var jtags = CombatProfiles.ParseStrings(cj.Jutsu.TagsJson);
                // Stunt bonuses aimed at jutsu (tag:elem:Fire, tag:role:Combat…)
                var jbonus = StuntBonusCalc.For(BonusSubject.Jutsu(cj.Jutsu.Name, level, cj.Jutsu.Element.ToString(), jtags), stunts, RankOf);
                var profile = CombatProfiles.ForJutsu(cj.Jutsu, level, RankOf) with
                {
                    StuntBonus = Amounts.Sum(jbonus.Select(b => b.Value)),
                    StuntLabel = jbonus.Count == 0 ? null : string.Join(", ", jbonus.Select(b => b.Stunt).Distinct()),
                };
                return new AbilityJutsu
                {
                    JutsuId       = cj.JutsuId,
                    Name          = cj.Jutsu.Name,
                    Type          = cj.Jutsu.Type,
                    Element       = cj.Jutsu.Element,
                    Level         = level,
                    Tags          = jtags,
                    ChakraCost    = profile.CpPerEffect.Length > 0 ? profile.CpAt(profile.MinEffect) : null,
                    HasSkillBonus = cj.Jutsu.FeaturesJson?.Contains("Skill Bonus", StringComparison.OrdinalIgnoreCase) ?? false,
                    Description   = cj.Jutsu.Description,
                    Profile       = profile,
                };
            })
            .ToList();

        return new AbilitySet(skills, jutsu);
    }

    /// <summary>
    /// The character's stunts (from the sheet's DataJson) whose checkable
    /// requirements are met, with their parsed effects — the source of
    /// passive stunt bonuses (rules: Stunts; formula in Models/Stunts.cs).
    /// </summary>
    private async Task<List<(string Name, StuntEffect Effect)>> ActiveStunts(string characterId,
        Func<string, int> rankOf, List<CharacterJutsuEntity> jutsuRows, CancellationToken ct)
    {
        var data = await _db.Characters.AsNoTracking().Where(c => c.Id == characterId)
            .Select(c => c.DataJson).FirstOrDefaultAsync(ct);
        var ids = SheetStuntIds(data);
        if (ids.Count == 0) return new();
        var rows = await _db.Stunts.AsNoTracking().Where(st => ids.Contains(st.Id)).ToListAsync(ct);
        var facts = new StuntSheetFacts
        {
            RankOf = rankOf,
            Jutsu = jutsuRows.Select(cj => (cj.JutsuId, cj.Jutsu.Element.ToString(), cj.Level)).ToList(),
            StuntIds = ids.ToHashSet(),
        };
        return rows
            .Where(st => StuntBonusCalc.RequirementsMet(StuntRules.ParsePrerequisites(st.PrerequisitesJson), facts))
            .Select(st => (st.Name, StuntRules.ParseEffect(st.EffectJson)))
            .Where(x => x.Item2.Bonuses is { Count: > 0 })
            .ToList();
    }

    /// <summary>Stunt ids on a sheet (DataJson "Stunts": [{ "StuntId": n }]).</summary>
    private static List<int> SheetStuntIds(string? dataJson)
    {
        if (string.IsNullOrWhiteSpace(dataJson)) return new();
        try
        {
            using var doc = JsonDocument.Parse(dataJson);
            foreach (var p in doc.RootElement.EnumerateObject())
                if (string.Equals(p.Name, "Stunts", StringComparison.OrdinalIgnoreCase) && p.Value.ValueKind == JsonValueKind.Array)
                    return p.Value.EnumerateArray()
                        .Select(x => x.EnumerateObject().FirstOrDefault(q => string.Equals(q.Name, "StuntId", StringComparison.OrdinalIgnoreCase)))
                        .Where(q => q.Value.ValueKind == JsonValueKind.Number)
                        .Select(q => q.Value.GetInt32()).ToList();
        }
        catch (JsonException) { }
        return new();
    }

    // ── Attacks and maneuvers ────────────────────────────────────────────────

    private static int[] RollFudge() =>
        Enumerable.Range(0, 4).Select(_ => (Random.Shared.Next(3) - 1) * 3).ToArray();

    private static string KindList(IEnumerable<AttackKind> kinds) => string.Join("/", kinds);

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/attack
    ///
    /// Rolls an Attack or Maneuver with one of the entity's combat skills or
    /// jutsu against another entity (rules: Attack, Maneuver, Shifts and
    /// Stress). Checks, in order:
    ///   • the ability is a combat ability that can attack / maneuver
    ///   • the target is within the ability's range (zones, N/E/S/W)
    ///   • the chosen defence may be rolled against this attack (tags)
    ///   • enough chakra for the jutsu at the chosen Effect
    ///   • the action (Standard / Supplemental) can be spent — own turn,
    ///     unless reflexive
    /// Then rolls both sides (4dF, faces −3/0/+3) and applies the outcome:
    ///   Attack hit     target takes shifts + Weapon stress (overflow → pending)
    ///   Attack miss    if the defence was a melee counter, attacker takes shifts
    ///   Maneuver hit   target gains an aspect; attacker gets the tag(s)
    /// Refusals return 409 with a <c>reason</c>.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/attack")]
    public async Task<IActionResult> Attack(string id, string entityId, [FromBody] AttackRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var attacker, out missing)) return missing;
        if (!FindEntity(s, req.TargetEntityId, out var target, out missing)) return missing;

        if (CheckCanAct(s, attacker, offTurnAllowed: true) is { } phaseRefusal) return phaseRefusal;
        if (target.IsTakenOut)
            return Conflict(new { reason = "target", message = $"{target.Name} has already been taken out." });

        var attackerSet = await LoadAbilities(attacker, ct);
        var ability = attackerSet.Find(req.Ability);
        if (ability is null)
            return NotFound(new { message = $"{attacker.Name} doesn't have that skill or jutsu." });
        if (!ability.Combat)
            return Conflict(new { reason = "ability", message = $"{ability.Name} isn't a combat ability." });
        if (req.Maneuver ? !ability.CanManeuver : !ability.CanAttack)
            return Conflict(new
            {
                reason = "ability",
                message = $"{ability.Name} can't be used to {(req.Maneuver ? "maneuver" : "attack")}.",
            });

        // Range
        var effect = ability.Kind == "jutsu" ? ability.ClampEffect(req.Effect) : 1;
        var fromZone = s.ZoneOf(attacker.Id);
        var toZone   = s.ZoneOf(target.Id);
        if (fromZone is null || toZone is null)
            return BadRequest(new { message = "Both units must be on the board." });
        bool isSelf = attacker.Id == target.Id;
        int distance = CombatProfiles.ZoneDistance(fromZone, toZone);
        int range = ability.RangeAt(effect);
        if (!CombatProfiles.InRange(range, distance, isSelf))
            return Conflict(new
            {
                reason = "range",
                message = isSelf
                    ? $"{ability.Name} can't target its user."
                    : $"{target.Name} is {distance} zone{(distance == 1 ? "" : "s")} away — out of range for {ability.Name} ({RangeText(range)}).",
            });
        if (CheckAdvantages(s, attacker, ability, fromZone, new[] { toZone }, req.ElementSource, req.Force) is { } advRefusal)
            return advRefusal;

        // A barrier around the target takes the attack instead (I1)
        var barrier = isSelf ? null : s.BarrierFor(target, attacker);

        // Push on a hit (H1): check the destination before anything is spent
        CombatZone? pushTo = null;
        var push = ability.Effects?.Movement is { Who: "target" } pm ? pm : null;
        if (push is not null && !string.IsNullOrEmpty(req.PushZoneId) && req.PushZoneId != toZone.Id && !req.Maneuver)
        {
            pushTo = s.Zones.FirstOrDefault(z => z.Id == req.PushZoneId);
            if (pushTo is null) return NotFound(new { message = $"No zone '{req.PushZoneId}'." });
            if (CheckJutsuMove(s, ability, push, effect, target, toZone, pushTo) is { } pushRefusal)
                return Conflict(new { reason = "push", message = pushRefusal });
        }

        // Persistent jutsu (Water Whip): free to use again while it's up
        bool persistent = ability.Effects?.Construct is { Kind: "persistent" };
        bool alreadyUp = persistent && s.Constructs.Any(c => c.Kind == "persistent" && c.CasterId == attacker.Id && c.JutsuId == ability.JutsuId);

        // Defence (tag check)
        bool sameZone = fromZone.Id == toZone.Id;
        AbilityProfile? defence = null;
        bool meleeExchange = false;
        if (req.Defence is not null && barrier is null)
        {
            var targetSet = await LoadAbilities(target, ct);
            defence = targetSet.Find(req.Defence);
            if (defence is null)
                return NotFound(new { message = $"{target.Name} doesn't have that defence." });
            if (!CombatProfiles.CanDefend(defence, ability, sameZone, out meleeExchange))
                return Conflict(new
                {
                    reason = "defence",
                    message = $"{defence.Name} can't be rolled against a {KindList(ability.AttackKinds)} attack.",
                });
        }

        // Chakra
        int attackCp  = ability.Kind == "jutsu" && !alreadyUp ? ability.CpAt(effect, req.ElementSource) : 0;
        int defenceCp = defence?.Kind == "jutsu" ? defence.CpAt(defence.MinEffect) : 0;
        if (attackCp > attacker.ChakraCurrent)
            return Conflict(new
            {
                reason = "chakra",
                message = $"{ability.Name} at Effect {effect} costs {attackCp} CP; {attacker.Name} has {attacker.ChakraCurrent}.",
            });
        if (defenceCp > target.ChakraCurrent)
            return Conflict(new
            {
                reason = "chakra",
                message = $"{defence!.Name} costs {defenceCp} CP; {target.Name} has {target.ChakraCurrent}.",
            });

        // Aspect invokes (rules: Fate Points, Using Aspects in Combat)
        if ((req.DefenderInvokes?.Count ?? 0) > 0 && defence is null)
            return Conflict(new { reason = "invoke", message = $"{target.Name} isn't rolling, so has nothing to invoke on." });
        var attackerInvokes = PlanInvokes(s, attacker, req.AttackerInvokes, ability, out var aInvokeRefusal);
        if (aInvokeRefusal is not null) return aInvokeRefusal;
        var defenderInvokes = PlanInvokes(s, target, req.DefenderInvokes, defence, out var dInvokeRefusal);
        if (dInvokeRefusal is not null) return dInvokeRefusal;
        if ((req.DefenderConsequences?.Count ?? 0) > 0 && defence is null)
            return Conflict(new { reason = "consequence", message = $"{target.Name} isn't rolling, so has no roll to penalise." });
        if (ConsequencePenalty(attacker, req.AttackerConsequences, ability.Rank, out var aConseq) is { } acRefusal) return acRefusal;
        if (ConsequencePenalty(target, req.DefenderConsequences, defence?.Rank ?? 0, out var dConseq) is { } dcRefusal) return dcRefusal;

        // Action (last check — spending it changes state)
        if (Spend(s, attacker, ability.Action, req.Reflexive || req.Force) is { } actionRefusal)
            return actionRefusal;

        attacker.ChakraCurrent -= attackCp;
        target.ChakraCurrent   -= defenceCp;
        ApplyCasterBuffs(s, attacker, ability, effect);
        if (persistent && !alreadyUp) MakePersistent(s, attacker, ability, effect, fromZone);
        foreach (var inv in attackerInvokes) inv.Apply();
        foreach (var inv in defenderInvokes) inv.Apply();
        int aInvokeBonus = attackerInvokes.Sum(i => i.Bonus);
        int dInvokeBonus = defenderInvokes.Sum(i => i.Bonus);

        // Buffs (rules: Buff Stacking — only the strongest buff applies to a
        // roll; every debuff does)
        var aBuff = attacker.BuffTotal(ability);
        var dBuff = defence is null ? (Total: 0, Parts: new List<string>()) : target.BuffTotal(defence);
        // Advantage rows: Attack Bonus / Penalty, Block Bonus (JutsuAdvantages)
        var aAdv = AdvRollMods(ability.Adv?.AttackMods, effect, ability.Rank, req.Condition);
        var dAdv = AdvRollMods(defence?.Adv?.DefenceMods, defence?.MinEffect ?? 1, defence?.Rank ?? 0, false);
        aBuff.Parts.AddRange(aAdv.Parts);
        dBuff.Parts.AddRange(dAdv.Parts);

        // Rolls, itemised for the log (RollBreakdown)
        var aDice = RollFudge();
        var aRoll = new RollBreakdown().Base(ability.Name, ability.Rank).Dice(aDice)
            .Add(ability.StuntLabel ?? "Stunts", ability.StuntBonus)
            .AddRange(attacker.BuffTerms(ability)).AddRange(aAdv.Terms)
            .Add("Invokes", aInvokeBonus, attackerInvokes.Count)
            .Add("Consequences", aConseq?.Value ?? 0, aConseq?.AbK)
            .Add("Modifier", req.AttackerModifier);
        int aTotal = aRoll.Total;

        int[] dDice = Array.Empty<int>();
        RollBreakdown? dRoll = null;
        int dTotal;
        if (defence is null)
        {
            dTotal = barrier?.Tn ?? 0; // undefended: TN 0; a barrier: its TN
        }
        else
        {
            dDice = RollFudge();
            dRoll = new RollBreakdown().Base(defence.Name, defence.Rank).Dice(dDice)
                .Add(defence.StuntLabel ?? "Stunts", defence.StuntBonus)
                .AddRange(target.BuffTerms(defence)).AddRange(dAdv.Terms)
                .Add("Full Defense", target.IsFullDefense ? CombatProfiles.Ab(defence.Rank) : 0, 1)
                .Add("Invokes", dInvokeBonus, defenderInvokes.Count)
                .Add("Consequences", dConseq?.Value ?? 0, dConseq?.AbK)
                .Add("Modifier", req.DefenderModifier);
            dTotal = dRoll.Total;
        }

        int diff   = aTotal - dTotal;
        bool hit   = diff >= 0;
        int shifts = CombatProfiles.Shifts(diff);
        var track  = CombatProfiles.TrackFor(ability.AttackKinds);

        // Weapon: jutsu Effect counts as a Weapon rating, plus any Weapons row
        int weapon = req.Weapon ?? (ability.WeaponAt(effect) + (ability.Kind == "jutsu" && !req.Maneuver ? effect : 0));

        var result = new AttackResult
        {
            AttackerId = attacker.Id,
            TargetId = target.Id,
            AbilityName = ability.Name,
            Maneuver = req.Maneuver,
            Effect = ability.Kind == "jutsu" ? effect : null,
            Distance = distance,
            Attacker = new RollDetail
            {
                Name = ability.Name, Rank = ability.Rank, Dice = aDice,
                Modifier = aRoll.ModifierTotal, Total = aTotal,
                Invokes = attackerInvokes.Select(i => i.Describe()).ToList(),
                Buff = aBuff.Parts.Count > 0 ? string.Join(", ", aBuff.Parts) : null,
                Breakdown = aRoll.Format(),
            },
            Defender = defence is null ? null : new RollDetail
            {
                Name = defence.Name, Rank = defence.Rank, Dice = dDice,
                Modifier = dRoll!.ModifierTotal, Total = dTotal,
                Invokes = defenderInvokes.Select(i => i.Describe()).ToList(),
                Buff = dBuff.Parts.Count > 0 ? string.Join(", ", dBuff.Parts) : null,
                Breakdown = dRoll.Format(),
            },
            Hit = hit,
            Shifts = shifts,
            Weapon = weapon,
            Track = track,
            ChakraSpent = attackCp,
        };

        string summary;
        bool pushed = false;
        if (barrier is not null)
        {
            var note = BarrierHit(s, barrier, hit, req.Maneuver ? 0 : shifts + weapon);
            result = result with { Barrier = note };
            summary = $"{target.Name} is behind {barrier.Name} (TN {barrier.Tn}): {note}";
        }
        else if (req.Maneuver)
        {
            if (hit)
            {
                bool ambush = ability.AttackKinds.Contains(AttackKind.Ambush);
                var text = string.IsNullOrWhiteSpace(req.AspectText)
                    ? (ambush ? "Flat-Footed" : $"{ability.Name}")
                    : req.AspectText.Trim();
                int tags = ability.Kind == "jutsu" ? Math.Max(1, effect) : 1;
                var aspect = new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = text,
                    IsFragile = req.AspectFragile || ambush,
                    Tags = new Dictionary<string, int> { [attacker.Id] = tags },
                    CreatedByCharacterId = attacker.CharacterId,
                    CreatedOnRound = s.Round,
                    MultiTaggable = ability.Adv?.MultiTag ?? 1,
                    StressAtMax = ability.Adv?.StressAtMax == true,
                };
                target.TemporaryAspects.Add(aspect);
                result = result with { Aspect = aspect };
                summary = $"{target.Name} gains “{text}” ({tags} tag{(tags == 1 ? "" : "s")} for {attacker.Name}).";
            }
            else summary = $"{target.Name} resists.";
        }
        else if (hit)
        {
            int stress = ability.Adv?.NoStress == true ? 0 : shifts + weapon;
            string armorNote = "";
            if (track == StressTrackKind.Physical)
            {
                var (blocked, name) = ApplyArmor(s, target, stress, ability.Energy, ability.ArmorPiercing);
                if (blocked > 0)
                {
                    stress -= blocked;
                    armorNote = $" {name} absorbs {blocked}.";
                    result = result with { ArmorBlocked = blocked, ArmorName = name };
                }
            }
            if (req.StressCap is int cap && cap >= 0) stress = Math.Min(stress, cap); // pulled punches
            var box = stress <= 0 ? null : target.TakeStress(track, stress, attacker.Id);
            result = result with { StressToTarget = stress, TargetBox = box, TargetOverflow = box is null && stress > 0 };
            summary = armorNote.TrimStart() + (armorNote == "" ? "" : " ") + (stress <= 0
                ? $"{target.Name} takes no stress."
                : box is null
                ? $"{target.Name} takes {stress} {track.ToString().ToLower()} stress — more than the track holds; consequences needed."
                : $"{target.Name} takes {stress} {track.ToString().ToLower()} stress (box {box}).");
            if (ability.Adv?.CreatesAspect == true)
            {
                var aspect = HitAspect(s, attacker, ability, req.AspectText, req.AspectFragile);
                target.TemporaryAspects.Add(aspect);
                result = result with { Aspect = aspect };
                summary += $" {target.Name} gains “{aspect.Text}” (1 tag for {attacker.Name}).";
            }
            if (pushTo is not null && !target.IsTakenOut)
            {
                Relocate(s, target, pushTo);
                pushed = true;
                result = result with { PushedTo = pushTo.Label };
                summary += $" {target.Name} is pushed to {pushTo.Label}.";
            }
        }
        else if (meleeExchange && !ability.NoCounter && !target.IsFullDefense && barrier is null)
        {
            // Counterattack: losing attacker takes the shifts (rules: Melee
            // Attacks). Counters are physical, so the attacker's armor helps.
            int counter = shifts;
            var (blocked, name) = ApplyArmor(s, attacker, counter, false, false);
            counter -= blocked;
            var box = counter <= 0 ? null : attacker.TakeStress(StressTrackKind.Physical, counter, target.Id);
            result = result with { StressToAttacker = counter, AttackerBox = box, AttackerOverflow = box is null && counter > 0 };
            if (blocked > 0) result = result with { ArmorBlocked = blocked, ArmorName = name };
            summary = $"Countered — " + (blocked > 0 ? $"{name} absorbs {blocked}; " : "") +
                      (counter <= 0 ? $"{attacker.Name} takes no stress."
                       : $"{attacker.Name} takes {counter} physical stress" +
                         (box is null ? ", more than the track holds; consequences needed." : $" (box {box})."));
        }
        else summary = $"{target.Name} avoids it.";

        // Melee-range attacks (and melee exchanges) engage the pair in melee
        if (!isSelf && !pushed && barrier is null && (range == -1 || meleeExchange) && !s.AreInMelee(attacker.Id, target.Id))
            s.MeleePairs.Add(new MeleePair { EntityIdA = attacker.Id, EntityIdB = target.Id, DeclaredOnRound = s.Round });

        var verb = req.Maneuver ? "maneuvers against" : "attacks";
        var defText = defence is null ? "undefended (TN 0)" : $"{defence.Name} {dTotal}";
        var line = $"{attacker.Name} {verb} {target.Name} with {ability.Name}" +
                   (result.Effect is int ef ? $" (Effect {ef}, {attackCp} CP{(alreadyUp ? ", already up" : "")})" : "") +
                   $": {aTotal} vs {defText} → {(hit ? "hit" : "miss")}, {shifts} shift{(shifts == 1 ? "" : "s")}. {summary}" +
                   $" {attacker.Name}: {aRoll.Format()}." +
                   (dRoll is not null ? $" {target.Name}: {dRoll.Format()}." : "");
        if (attackerInvokes.Count > 0)
            line += $" {attacker.Name} invoked {string.Join(", ", attackerInvokes.Select(i => i.Describe()))}.";
        if (defenderInvokes.Count > 0)
            line += $" {target.Name} invoked {string.Join(", ", defenderInvokes.Select(i => i.Describe()))}.";
        s.AddLog(line);
        result = result with { Summary = line };

        return Ok(new { result, attacker, target });
    }

    // ── Area attacks ─────────────────────────────────────────────────────────

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/area-attack
    ///
    /// An Attack or Maneuver with an AOE jutsu (rules: Jutsu Design → AOE;
    /// Attack; Maneuver). The attacker rolls once; each target rolls its own
    /// defence against that total. Who may be hit depends on the AOE row
    /// (<see cref="AreaSpec"/>):
    ///   zone     units in one zone within range (the caster can't hit
    ///            itself; allies may be — the GM picks who is caught)
    ///   melee    the first target plus units in melee with it
    ///   targets  up to N units, each within range
    /// Rulings: an area attack can't be counterattacked; CP and the action
    /// are paid once; every target that is hit takes shifts + Weapon,
    /// reduced by its own armor. Refusals are 409s.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/area-attack")]
    public async Task<IActionResult> AreaAttack(string id, string entityId, [FromBody] AreaAttackRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var attacker, out missing)) return missing;
        if (CheckCanAct(s, attacker, offTurnAllowed: true) is { } phaseRefusal) return phaseRefusal;

        var set = await LoadAbilities(attacker, ct);
        var ability = set.Find(req.Ability);
        if (ability is null)
            return NotFound(new { message = $"{attacker.Name} doesn't have that skill or jutsu." });
        if (ability.Area is not { } area)
            return Conflict(new { reason = "ability", message = $"{ability.Name} isn't an area attack — use a normal attack." });
        if (req.Maneuver ? !ability.CanManeuver : !ability.CanAttack)
            return Conflict(new { reason = "ability", message = $"{ability.Name} can't be used to {(req.Maneuver ? "maneuver" : "attack")}." });

        int effect = ability.Kind == "jutsu" ? ability.ClampEffect(req.Effect) : 1;
        int range = ability.RangeAt(effect);
        var fromZone = s.ZoneOf(attacker.Id);
        if (fromZone is null) return BadRequest(new { message = "The attacker must be on the board." });

        // ── Who is caught ──
        var ids = (req.Targets ?? new()).Select(t => t.EntityId).Distinct().ToList();
        if (ids.Count == 0)
            return Conflict(new { reason = "target", message = "Pick at least one unit to hit." });
        if (ids.Contains(attacker.Id))
            return Conflict(new { reason = "target", message = $"{attacker.Name} can't catch themself in their own attack." });
        var targets = new List<CombatEntity>();
        foreach (var tid in ids)
        {
            if (!FindEntity(s, tid, out var t, out missing)) return missing;
            if (t.IsTakenOut) return Conflict(new { reason = "target", message = $"{t.Name} has already been taken out." });
            targets.Add(t);
        }

        if (CheckAdvantages(s, attacker, ability, fromZone,
                targets.Select(t => s.ZoneOf(t.Id)).OfType<CombatZone>().Distinct(), req.ElementSource, req.Force) is { } advRefusal)
            return advRefusal;
        if (area.ExcludeMelee && targets.FirstOrDefault(t => s.AreInMelee(attacker.Id, t.Id)) is { } partner)
            return Conflict(new { reason = "target", message = $"{ability.Name} excludes its user's melee partners — {partner.Name} can't be caught." });

        CombatZone? areaZone = null;
        switch (area.Mode)
        {
            case "zone":
                areaZone = s.Zones.FirstOrDefault(z => z.Id == req.ZoneId) ?? s.ZoneOf(targets[0].Id);
                if (areaZone is null) return BadRequest(new { message = "No target zone." });
                if (!CombatProfiles.InRange(range, CombatProfiles.ZoneDistance(fromZone, areaZone), false))
                    return Conflict(new { reason = "range", message = $"{areaZone.Label} is out of range for {ability.Name} ({RangeText(range)})." });
                if (targets.FirstOrDefault(t => !areaZone.EntityIds.Contains(t.Id)) is { } outside)
                    return Conflict(new { reason = "target", message = $"{outside.Name} isn't in {areaZone.Label}." });
                // Without "Selective" the whole zone is caught (rules: AOE)
                if (!area.Selective && !req.Force)
                {
                    var missed = areaZone.EntityIds
                        .Where(x => x != attacker.Id && !ids.Contains(x)
                                    && s.Entities.TryGetValue(x, out var u) && !u.IsTakenOut
                                    && !(area.ExcludeMelee && s.AreInMelee(attacker.Id, x)))
                        .Select(x => s.Entities[x].Name).ToList();
                    if (missed.Count > 0)
                        return Conflict(new { reason = "target", message = $"{ability.Name} isn't Selective — it catches everyone in {areaZone.Label}, including {string.Join(", ", missed)} (GM can force)." });
                }
                break;
            case "melee":
                var primary = targets[0];
                var pz = s.ZoneOf(primary.Id);
                if (pz is null || !CombatProfiles.InRange(range, CombatProfiles.ZoneDistance(fromZone, pz), false))
                    return Conflict(new { reason = "range", message = $"{primary.Name} is out of range for {ability.Name} ({RangeText(range)})." });
                if (targets.Skip(1).FirstOrDefault(t => !s.AreInMelee(primary.Id, t.Id)) is { } notMelee)
                    return Conflict(new { reason = "target", message = $"{notMelee.Name} isn't in melee with {primary.Name}." });
                if (!area.Selective && !req.Force)
                {
                    var missed = s.MeleePairs
                        .Where(m => m.EntityIdA == primary.Id || m.EntityIdB == primary.Id)
                        .Select(m => m.EntityIdA == primary.Id ? m.EntityIdB : m.EntityIdA)
                        .Where(x => x != attacker.Id && !ids.Contains(x) && s.Entities.TryGetValue(x, out var u) && !u.IsTakenOut
                                    && !(area.ExcludeMelee && s.AreInMelee(attacker.Id, x)))
                        .Select(x => s.Entities[x].Name).Distinct().ToList();
                    if (missed.Count > 0)
                        return Conflict(new { reason = "target", message = $"{ability.Name} isn't Selective — it also catches {string.Join(", ", missed)} (GM can force)." });
                }
                break;
            default: // targets
                int max = area.MaxTargetsByEffect is { Length: > 0 } byE
                    ? byE[Math.Clamp(effect - ability.MinEffect, 0, byE.Length - 1)]
                    : area.MaxTargets ?? 1;
                if (targets.Count > max)
                    return Conflict(new { reason = "target", message = $"{ability.Name} hits at most {max} target{(max == 1 ? "" : "s")}." });
                foreach (var t in targets)
                {
                    var tz = s.ZoneOf(t.Id);
                    if (tz is null || !CombatProfiles.InRange(range, CombatProfiles.ZoneDistance(fromZone, tz), false))
                        return Conflict(new { reason = "range", message = $"{t.Name} is out of range for {ability.Name} ({RangeText(range)})." });
                }
                break;
        }

        // ── Each target's defence ──
        var plans = new List<(CombatEntity Target, AbilityProfile? Defence, int Cp, AreaTarget Req, bool SameZone)>();
        foreach (var t in targets)
        {
            var tr = req.Targets!.First(x => x.EntityId == t.Id);
            var tz = s.ZoneOf(t.Id);
            bool sameZone = tz?.Id == fromZone.Id;
            AbilityProfile? defence = null;
            if (tr.Defence is not null)
            {
                var tset = await LoadAbilities(t, ct);
                defence = tset.Find(tr.Defence);
                if (defence is null) return NotFound(new { message = $"{t.Name} doesn't have that defence." });
                if (!CombatProfiles.CanDefend(defence, ability, sameZone, out _))
                    return Conflict(new { reason = "defence", message = $"{t.Name} can't roll {defence.Name} against a {KindList(ability.AttackKinds)} attack." });
            }
            int dcp = defence?.Kind == "jutsu" ? defence.CpAt(defence.MinEffect) : 0;
            if (dcp > t.ChakraCurrent)
                return Conflict(new { reason = "chakra", message = $"{defence!.Name} costs {dcp} CP; {t.Name} has {t.ChakraCurrent}." });
            plans.Add((t, defence, dcp, tr, sameZone));
        }

        int attackCp = ability.Kind == "jutsu" ? ability.CpAt(effect, req.ElementSource) : 0;
        if (attackCp > attacker.ChakraCurrent)
            return Conflict(new { reason = "chakra", message = $"{ability.Name} at Effect {effect} costs {attackCp} CP; {attacker.Name} has {attacker.ChakraCurrent}." });
        var attackerInvokes = PlanInvokes(s, attacker, req.AttackerInvokes, ability, out var invRefusal);
        if (invRefusal is not null) return invRefusal;
        if (ConsequencePenalty(attacker, req.AttackerConsequences, ability.Rank, out var aConseq) is { } acRefusal) return acRefusal;
        foreach (var (t, defence, _, tr, _) in plans)
            if (tr.Consequences is { Count: > 0 } && defence is null)
                return Conflict(new { reason = "consequence", message = $"{t.Name} isn't rolling, so has no roll to penalise." });
            else if (ConsequencePenalty(t, tr.Consequences, defence?.Rank ?? 0, out _) is { } tcRefusal) return tcRefusal;

        if (Spend(s, attacker, ability.Action, req.Reflexive || req.Force) is { } actionRefusal)
            return actionRefusal;
        attacker.ChakraCurrent -= attackCp;
        foreach (var inv in attackerInvokes) inv.Apply();
        ApplyCasterBuffs(s, attacker, ability, effect);

        // ── One attack roll ──
        var aBuff = attacker.BuffTotal(ability);
        var aAdv = AdvRollMods(ability.Adv?.AttackMods, effect, ability.Rank, req.Condition);
        aBuff.Parts.AddRange(aAdv.Parts);
        var aDice = RollFudge();
        var aRoll = new RollBreakdown().Base(ability.Name, ability.Rank).Dice(aDice)
            .Add(ability.StuntLabel ?? "Stunts", ability.StuntBonus)
            .AddRange(attacker.BuffTerms(ability)).AddRange(aAdv.Terms)
            .Add("Invokes", attackerInvokes.Sum(i => i.Bonus), attackerInvokes.Count)
            .Add("Consequences", aConseq?.Value ?? 0, aConseq?.AbK)
            .Add("Modifier", req.AttackerModifier);
        int aMod = aRoll.ModifierTotal;
        int aTotal = aRoll.Total;
        var track = CombatProfiles.TrackFor(ability.AttackKinds);
        int weapon = req.Weapon ?? (ability.WeaponAt(effect) + (ability.Kind == "jutsu" && !req.Maneuver ? effect : 0));
        bool ambush = ability.AttackKinds.Contains(AttackKind.Ambush);
        var aspectText = string.IsNullOrWhiteSpace(req.AspectText) ? (ambush ? "Flat-Footed" : ability.Name) : req.AspectText.Trim();
        int maneuverTags = ability.Kind == "jutsu" ? Math.Max(1, effect) : 1;

        var results = new List<AreaTargetResult>();
        var barriersHit = new HashSet<string>();
        foreach (var (t, defence, dcp, tr, _) in plans)
        {
            // Behind a barrier (I1): the attack meets the barrier instead,
            // once per barrier
            if (s.BarrierFor(t, attacker) is { } bar)
            {
                string bnote = barriersHit.Add(bar.Id)
                    ? BarrierHit(s, bar, aTotal >= bar.Tn, req.Maneuver ? 0 : CombatProfiles.Shifts(aTotal - bar.Tn) + weapon)
                    : "already struck";
                results.Add(new AreaTargetResult
                {
                    TargetId = t.Id, Hit = false, Shifts = 0,
                    Summary = $"behind {bar.Name} (TN {bar.Tn}): {bnote}.",
                });
                continue;
            }
            t.ChakraCurrent -= dcp;
            int[] dDice = Array.Empty<int>();
            int dTotal = 0;
            RollDetail? dDetail = null;
            RollBreakdown? dRoll = null;
            if (defence is not null)
            {
                dDice = RollFudge();
                var dBuff = t.BuffTotal(defence);
                var dAdv = AdvRollMods(defence.Adv?.DefenceMods, defence.MinEffect, defence.Rank, false);
                dBuff.Parts.AddRange(dAdv.Parts);
                ConsequencePenalty(t, tr.Consequences, defence.Rank, out var dConseq); // ids checked above
                dRoll = new RollBreakdown().Base(defence.Name, defence.Rank).Dice(dDice)
                    .Add(defence.StuntLabel ?? "Stunts", defence.StuntBonus)
                    .AddRange(t.BuffTerms(defence)).AddRange(dAdv.Terms)
                    .Add("Full Defense", t.IsFullDefense ? CombatProfiles.Ab(defence.Rank) : 0, 1)
                    .Add("Consequences", dConseq?.Value ?? 0, dConseq?.AbK)
                    .Add("Modifier", tr.Modifier);
                dTotal = dRoll.Total;
                dDetail = new RollDetail
                {
                    Name = defence.Name, Rank = defence.Rank, Dice = dDice, Modifier = dRoll.ModifierTotal, Total = dTotal,
                    Buff = dBuff.Parts.Count > 0 ? string.Join(", ", dBuff.Parts) : null,
                    Breakdown = dRoll.Format(),
                };
            }
            int diff = aTotal - dTotal;
            bool hit = diff >= 0;
            int shifts = CombatProfiles.Shifts(diff);
            var r = new AreaTargetResult { TargetId = t.Id, Defender = dDetail, Hit = hit, Shifts = shifts };
            string outcome;
            if (!hit) outcome = $"{t.Name} avoids it";
            else if (req.Maneuver)
            {
                var aspect = new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = aspectText,
                    IsFragile = req.AspectFragile || ambush,
                    Tags = new Dictionary<string, int> { [attacker.Id] = maneuverTags },
                    CreatedByCharacterId = attacker.CharacterId,
                    CreatedOnRound = s.Round,
                    MultiTaggable = ability.Adv?.MultiTag ?? 1,
                    StressAtMax = ability.Adv?.StressAtMax == true,
                };
                t.TemporaryAspects.Add(aspect);
                r = r with { Aspect = aspect };
                outcome = $"{t.Name} gains “{aspectText}”";
            }
            else
            {
                int stress = ability.Adv?.NoStress == true ? 0 : shifts + weapon;
                string armorNote = "";
                if (track == StressTrackKind.Physical)
                {
                    var (blocked, name) = ApplyArmor(s, t, stress, ability.Energy, ability.ArmorPiercing);
                    if (blocked > 0)
                    {
                        stress -= blocked;
                        armorNote = $" ({name} absorbs {blocked})";
                        r = r with { ArmorBlocked = blocked, ArmorName = name };
                    }
                }
                if (req.StressCap is int cap && cap >= 0) stress = Math.Min(stress, cap);
                var box = stress <= 0 ? null : t.TakeStress(track, stress, attacker.Id);
                r = r with { StressToTarget = stress, TargetBox = box, TargetOverflow = box is null && stress > 0 };
                outcome = stress <= 0 ? $"{t.Name} takes no stress{armorNote}"
                    : box is null ? $"{t.Name} takes {stress} {track.ToString().ToLower()} stress{armorNote} — consequences needed"
                    : $"{t.Name} takes {stress} {track.ToString().ToLower()} stress{armorNote} (box {box})";
                if (ability.Adv?.CreatesAspect == true)
                {
                    var aspect = HitAspect(s, attacker, ability, req.AspectText, req.AspectFragile);
                    t.TemporaryAspects.Add(aspect);
                    r = r with { Aspect = aspect };
                    outcome += $" and gains “{aspect.Text}”";
                }
            }
            var defText = dRoll is null ? "undefended" : $"{dRoll.Format()}";
            r = r with { Summary = $"{defText} → {(hit ? "hit" : "miss")}, {shifts} shift{(shifts == 1 ? "" : "s")}: {outcome}." };
            results.Add(r);
        }

        var where = area.Mode == "zone" ? $" on {areaZone!.Label}" : "";
        var line = $"{attacker.Name} {(req.Maneuver ? "maneuvers" : "attacks")} with {ability.Name}{where}" +
                   (ability.Kind == "jutsu" ? $" (Effect {effect}, {attackCp} CP)" : "") +
                   $", rolling {aRoll.Format()}: " +
                   string.Join(" ", results.Select(x => $"{s.Entities[x.TargetId].Name}: {x.Summary}"));
        if (attackerInvokes.Count > 0) line += $" Invoked {string.Join(", ", attackerInvokes.Select(i => i.Describe()))}.";
        s.AddLog(line);

        var result = new AreaAttackResult
        {
            AttackerId = attacker.Id,
            AbilityName = ability.Name,
            Maneuver = req.Maneuver,
            Effect = ability.Kind == "jutsu" ? effect : null,
            ZoneId = areaZone?.Id,
            Attacker = new RollDetail
            {
                Name = ability.Name, Rank = ability.Rank, Dice = aDice, Modifier = aMod, Total = aTotal,
                Breakdown = aRoll.Format(),
                Invokes = attackerInvokes.Select(i => i.Describe()).ToList(),
                Buff = aBuff.Parts.Count > 0 ? string.Join(", ", aBuff.Parts) : null,
            },
            Weapon = weapon,
            Track = track,
            ChakraSpent = attackCp,
            Targets = results,
            Summary = line,
        };
        return Ok(new { result, attacker });
    }

    // ── Zone effects, constructs, hazards (G, I) ───────────────────────────

    /// <summary>Puts a zone effect on the board (recasting replaces the
    /// caster's earlier one of the same jutsu). Returns a log note.</summary>
    private static string CastZoneEffect(CombatSession s, CombatEntity caster, AbilityProfile ability,
        ZoneEffectDef zd, int effect, List<CombatZone> zones, int? lastRound)
    {
        int level = ability.Rank;
        foreach (var old in s.ZoneEffects.Where(f => f.CasterId == caster.Id && f.JutsuId == ability.JutsuId).ToList())
        {
            s.ZoneEffects.Remove(old);
            foreach (var z in s.Zones) z.ZoneAspects.RemoveAll(a => old.AspectIds.Contains(a.Id));
        }
        var parts = new List<string>();
        var aspectIds = new List<string>();
        if (!string.IsNullOrWhiteSpace(zd.Aspect))
        {
            int tags = Math.Max(0, zd.Tags.Eval(effect, level));
            foreach (var z in zones)
            {
                var a = new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = zd.Aspect.Trim(),
                    Tags = new Dictionary<string, int> { [caster.Id] = tags },
                    CreatedByCharacterId = caster.CharacterId,
                    CreatedOnRound = s.Round,
                    RefreshTags = zd.Refresh == "round" ? tags : null,
                    ExpiresAfterRound = lastRound,
                    SourceJutsuId = ability.JutsuId,
                    SourceCasterId = caster.Id,
                    MultiTaggable = ability.Adv?.MultiTag ?? 1,
                };
                z.ZoneAspects.Add(a);
                aspectIds.Add(a.Id);
            }
            parts.Add($"“{zd.Aspect.Trim()}” ({tags} tag{(tags == 1 ? "" : "s")}{(zd.Refresh == "round" ? " a round" : "")} for {caster.Name})");
        }
        int border = 0;
        if (zd.Border is { } bf)
        {
            border = Math.Max(0, bf.Eval(effect, level));
            if (zd.BorderCap is int cap) border = Math.Min(border, cap);
            if (border > 0) parts.Add(zd.BorderMode == "add" ? $"borders +{border}" : $"borders at least {border}");
        }
        var buffs = zd.Buffs.Where(b => b.Element is not null || b.Skills.Count > 0).Select(b =>
        {
            int v = Math.Abs(b.Formula.Eval(effect, level));
            return new ZoneBuff(b.Skills.ToList(), b.Element, b.Negative ? -v : v, b.Formula.AbK(b.Negative));
        }).ToList();
        foreach (var b in buffs)
            parts.Add($"{b.Bonus:+0;-0} to {(b.Element is not null ? $"{b.Element} rolls" : SkillMatch.Describe(b.Skills))} inside");
        int hazard = zd.HazardStress is { } hs ? Math.Max(0, hs.Eval(effect, level)) : 0;
        int? hazardAtk = zd.HazardAttack is { } ha ? level + ha.Eval(effect, level) : null;
        if (hazard > 0) parts.Add($"{hazard} stress a round to everyone inside");
        if (hazardAtk is int hat) parts.Add($"attacks everyone inside each round at {hat}{(zd.HazardDefence is { } hd ? $" (vs {hd})" : "")}");

        var label = string.Join(", ", zones.Select(z => z.Label));
        s.ZoneEffects.Add(new ActiveZoneEffect
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = ability.Name,
            JutsuId = ability.JutsuId,
            CasterId = caster.Id,
            ZoneIds = zones.Select(z => z.Id).ToList(),
            ZoneLabel = label,
            AspectIds = aspectIds,
            BorderAtLeast = zd.BorderMode == "add" ? 0 : border,
            BorderAdd = zd.BorderMode == "add" ? border : 0,
            Buffs = buffs,
            SparesCaster = zd.SparesCaster,
            HazardStress = hazard,
            HazardAttack = hazardAtk,
            HazardDefence = zd.HazardDefence,
            Effect = effect,
            CastOnRound = s.Round,
            ExpiresAfterRound = lastRound,
        });
        return $"{label}: {(parts.Count > 0 ? string.Join(", ", parts) : "zone effect")}";
    }

    /// <summary>Raises a barrier construct in the target's zone (I1).</summary>
    private static string CastConstruct(CombatSession s, CombatEntity caster, CombatEntity target, AbilityProfile ability,
        ConstructDef cd, int effect, CombatZone zone, int? lastRound)
    {
        s.Constructs.RemoveAll(c => c.CasterId == caster.Id && c.JutsuId == ability.JutsuId);
        int dur = ability.DurabilityAt(effect);
        var protectedIds = new List<string>();
        var trapped = new List<string>();
        if (cd.ProtectsCaster && zone.EntityIds.Contains(caster.Id)) protectedIds.Add(caster.Id);
        if (target.Id != caster.Id)
        {
            protectedIds.Add(target.Id);
            if (cd.TrapsTarget) trapped.Add(target.Id);
        }
        var name = string.IsNullOrWhiteSpace(cd.Name) ? ability.Name : cd.Name.Trim();
        s.Constructs.Add(new ActiveConstruct
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = name,
            JutsuId = ability.JutsuId,
            CasterId = caster.Id,
            ZoneId = zone.Id,
            Kind = "barrier",
            Durability = dur,
            Boxes = new bool[dur],
            ProtectedIds = protectedIds,
            TrappedIds = trapped,
            ExpiresAfterRound = lastRound,
        });
        var who = protectedIds.Select(x => s.Entities[x].Name).ToList();
        return $"{name} rises in {zone.Label} (Durability {dur}, TN {10 * dur})" +
               (who.Count > 0 ? $" around {string.Join(" and ", who)}" : "") +
               (trapped.Count > 0 ? $"; {string.Join(", ", trapped.Select(x => s.Entities[x].Name))} can't leave" : "");
    }

    /// <summary>Marks a persistent jutsu (Water Whip) as up for its duration.</summary>
    private static void MakePersistent(CombatSession s, CombatEntity caster, AbilityProfile ability, int effect, CombatZone zone)
    {
        var cd = ability.Effects!.Construct!;
        int dur = ability.DurabilityAt(effect);
        s.Constructs.Add(new ActiveConstruct
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = string.IsNullOrWhiteSpace(cd.Name) ? ability.Name : cd.Name.Trim(),
            JutsuId = ability.JutsuId,
            CasterId = caster.Id,
            ZoneId = zone.Id,
            Kind = "persistent",
            Durability = dur,
            Boxes = new bool[dur],
            ExpiresAfterRound = LastRound(s, ability),
        });
    }

    /// <summary>An attack meets a barrier (rules: Attacking Objects): on a
    /// hit the stress goes on its track; past the track it breaks.</summary>
    private static string BarrierHit(CombatSession s, ActiveConstruct barrier, bool hit, int stress)
    {
        if (!hit) return "the attack doesn't get through";
        if (stress <= 0) return "it holds";
        var box = barrier.TakeStress(stress);
        if (box is null)
        {
            s.Constructs.Remove(barrier);
            s.AddLog($"{barrier.Name} is broken.");
            return $"{stress} stress breaks it";
        }
        return $"it takes {stress} stress (box {box} of {barrier.Boxes.Length})";
    }

    /// <summary>
    /// Zone hazards at the end of each round (G3). Ruling: they resolve once
    /// a round for everyone still inside, rather than at the end of each
    /// unit's turn. Flat stress ignores armor; a hazard attack rolls the
    /// jutsu's total + 4dF against the named skill + 4dF.
    /// </summary>
    private async Task ApplyHazards(CombatSession s, CancellationToken ct)
    {
        foreach (var fx in s.ZoneEffects.ToList())
        {
            if (fx.HazardStress <= 0 && fx.HazardAttack is null) continue;
            foreach (var zid in fx.ZoneIds)
            {
                var zone = s.Zones.FirstOrDefault(z => z.Id == zid);
                if (zone is null) continue;
                foreach (var eid in zone.EntityIds.ToList())
                {
                    if (!s.Entities.TryGetValue(eid, out var e) || e.IsTakenOut) continue;
                    if (fx.SparesCaster && eid == fx.CasterId) continue;
                    if (fx.HazardStress > 0)
                    {
                        var box = e.TakeStress(StressTrackKind.Physical, fx.HazardStress, fx.CasterId);
                        s.AddLog($"{fx.Name}: {e.Name} takes {fx.HazardStress} physical stress" +
                                 (box is null ? " — more than the track holds; consequences needed." : $" (box {box})."));
                    }
                    if (fx.HazardAttack is int atk)
                    {
                        int rank = 0;
                        AbilityProfile? hd = null;
                        if (fx.HazardDefence is { } skill)
                        {
                            var set = await LoadAbilities(e, ct);
                            hd = set.Find(new AbilityRef { Kind = "skill", Name = skill });
                            rank = hd?.Rank ?? 0;
                        }
                        var aRoll = new RollBreakdown().Base(fx.Name, atk).Dice(RollFudge());
                        var dRoll = new RollBreakdown().Base(fx.HazardDefence ?? "TN", rank).Dice(RollFudge())
                            .Add(hd?.StuntLabel ?? "Stunts", hd?.StuntBonus ?? 0);
                        int a = aRoll.Total, d = dRoll.Total;
                        var rolls = $" ({fx.Name}: {aRoll.Format()}; {e.Name}: {dRoll.Format()})";
                        if (a >= d)
                        {
                            int st = CombatProfiles.Shifts(a - d);
                            var box = e.TakeStress(StressTrackKind.Physical, st, fx.CasterId);
                            s.AddLog($"{fx.Name} attacks {e.Name}: {a} vs {fx.HazardDefence ?? "TN"} {d} → {st} physical stress" +
                                     (box is null ? " — consequences needed." : $" (box {box}).") + rolls);
                        }
                        else s.AddLog($"{fx.Name} attacks {e.Name}: {a} vs {fx.HazardDefence ?? "TN"} {d} → resisted." + rolls);
                    }
                }
            }
        }
    }

    /// <summary>
    /// POST .../entities/{entityId}/dispel/{jutsuId} — the caster lets go of
    /// one of its jutsu (ruling: a caster may dispel its own jutsu at any
    /// time, on or off its turn, for no action). Removes everything that
    /// caster's cast of it left: buffs / debuffs and armor on any unit (and
    /// buffs linked to that armor), power-up and zone aspects, initiative
    /// bonuses, zone effects (with their aspects, borders and inside-buffs)
    /// and constructs (barriers, persistent jutsu). Another caster's copy of
    /// the same jutsu is left alone. 409 `dispel` when nothing of it is up.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/dispel/{jutsuId:int}")]
    public IActionResult Dispel(string id, string entityId, int jutsuId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var caster, out missing)) return missing;

        string? name = null, aspectName = null; // aspect text only if nothing names the jutsu
        int removed = 0;
        int Count(int n) { removed += n; return n; }

        var zoneFx = s.ZoneEffects.Where(f => f.CasterId == caster.Id && f.JutsuId == jutsuId).ToList();
        foreach (var fx in zoneFx)
        {
            name ??= fx.Name;
            s.ZoneEffects.Remove(fx);
            foreach (var z in s.Zones) z.ZoneAspects.RemoveAll(a => fx.AspectIds.Contains(a.Id));
            removed++;
        }
        foreach (var z in s.Zones)
            Count(z.ZoneAspects.RemoveAll(a => a.SourceJutsuId == jutsuId && a.SourceCasterId == caster.Id));

        var constructs = s.Constructs.Where(c => c.CasterId == caster.Id && c.JutsuId == jutsuId).ToList();
        foreach (var c in constructs) { name ??= c.Name; s.Constructs.Remove(c); removed++; }

        foreach (var u in s.Entities.Values)
        {
            var armors = u.Armors.Where(a => a.CasterId == caster.Id && a.JutsuId == jutsuId).ToList();
            foreach (var a in armors)
            {
                name ??= a.SourceName;
                u.Armors.Remove(a);
                u.Buffs.RemoveAll(b => b.LinkedArmorId == a.Id);
                removed++;
            }
            name ??= u.Buffs.FirstOrDefault(b => b.CasterId == caster.Id && b.JutsuId == jutsuId && b.ZoneEffectId is null)?.SourceName;
            Count(u.Buffs.RemoveAll(b => b.CasterId == caster.Id && b.JutsuId == jutsuId && b.ZoneEffectId is null));
            aspectName ??= u.TemporaryAspects.FirstOrDefault(a => a.SourceJutsuId == jutsuId && a.SourceCasterId == caster.Id)?.Text;
            Count(u.TemporaryAspects.RemoveAll(a => a.SourceJutsuId == jutsuId && a.SourceCasterId == caster.Id));
            Count(u.InitiativeBonuses.RemoveAll(b => b.JutsuId == jutsuId && b.CasterId == caster.Id));
        }

        if (removed == 0)
            return Conflict(new { reason = "dispel", message = $"{caster.Name} has nothing of that jutsu active." });

        if (zoneFx.Count > 0) s.RefreshZoneEffects();
        s.AddLog($"{caster.Name} dispels {name ?? aspectName ?? "a jutsu"}.");
        return Ok(s);
    }

    /// <summary>DELETE .../zone-effects/{effectId} — dispel a zone effect.</summary>
    [HttpDelete("{id}/zone-effects/{effectId}")]
    public IActionResult RemoveZoneEffect(string id, string effectId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var fx = s.ZoneEffects.FirstOrDefault(f => f.Id == effectId);
        if (fx is null) return NotFound(new { message = "No such zone effect." });
        s.ZoneEffects.Remove(fx);
        foreach (var z in s.Zones) z.ZoneAspects.RemoveAll(a => fx.AspectIds.Contains(a.Id));
        s.RefreshZoneEffects();
        s.AddLog($"{fx.Name} is dispelled from {fx.ZoneLabel}.");
        return Ok(s);
    }

    /// <summary>DELETE .../constructs/{constructId} — dismiss a construct.</summary>
    [HttpDelete("{id}/constructs/{constructId}")]
    public IActionResult RemoveConstruct(string id, string constructId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var c = s.Constructs.FirstOrDefault(x => x.Id == constructId);
        if (c is null) return NotFound(new { message = "No such construct." });
        s.Constructs.Remove(c);
        s.AddLog($"{c.Name} is dismissed.");
        return Ok(s);
    }

    /// <summary>POST .../constructs/{constructId}/damage — GM marks stress on a
    /// construct (e.g. an attack on the object itself, rules: Attacking Objects).</summary>
    [HttpPost("{id}/constructs/{constructId}/damage")]
    public IActionResult DamageConstruct(string id, string constructId, [FromBody] ConstructDamageRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var c = s.Constructs.FirstOrDefault(x => x.Id == constructId);
        if (c is null) return NotFound(new { message = "No such construct." });
        var note = BarrierHit(s, c, true, req.Amount);
        s.AddLog($"{c.Name}: {note}.");
        return Ok(s);
    }

    // ── Advantages & disadvantages (Combat/JutsuAdvantages.cs) ──────────────

    /// <summary>
    /// Refusals from a jutsu's adv/dis rows: used off-turn without Reflexive
    /// Casting; Elemental Requirement with no source nearby; Clear (Straight)
    /// Path to Target blocked by walls. The GM's Force skips them.
    /// </summary>
    private IActionResult? CheckAdvantages(CombatSession s, CombatEntity user, AbilityProfile ability,
        CombatZone? from, IEnumerable<CombatZone?> targetZones, bool elementSource, bool force)
    {
        if (ability.Adv is not { } adv || force) return null;
        if (s.Phase == CombatPhase.Active && s.CurrentEntityId != user.Id && !adv.Reflexive)
            return Conflict(new
            {
                reason = "reflexive",
                message = $"{ability.Name} can't be used off-turn — it doesn't have Reflexive Casting (GM can force).",
            });
        if (adv.ElementalRequirement && !elementSource)
            return Conflict(new
            {
                reason = "element",
                message = $"{ability.Name} needs a source of {ElementText(ability)} nearby (Elemental Requirement) — tick “source nearby” if there is one.",
            });
        if (adv.Path is { } path && from is not null)
        {
            bool straight = path == "straight";
            foreach (var tz in targetZones)
                if (tz is not null && !s.PathClear(from, tz, straight))
                    return Conflict(new
                    {
                        reason = "path",
                        message = $"Walls block the path from {from.Label} to {tz.Label} — {ability.Name} needs a clear{(straight ? ", straight" : "")} path (GM can force).",
                    });
        }
        return null;
    }

    private static string ElementText(AbilityProfile a) =>
        a.Elements.Count > 0 ? string.Join("/", a.Elements).ToLowerInvariant() : "its element";

    /// <summary>Roll bonuses from adv rows (conditional ones only when the GM
    /// says the condition holds), with log parts.</summary>
    private static (int Total, List<string> Parts, List<RollTerm> Terms) AdvRollMods(List<RollMod>? mods, int effect, int level, bool condition)
    {
        var parts = new List<string>();
        var terms = new List<RollTerm>();
        int total = 0;
        foreach (var m in mods ?? new())
        {
            if (m.Conditional && !condition) continue;
            int v = m.Eval(effect, level);
            total += v;
            parts.Add($"{m.Label} {v:+0;-0}");
            terms.Add(new RollTerm(m.Label, v, m.Formula.AbK(m.Negative)));
        }
        return (total, parts, terms);
    }

    /// <summary>
    /// Consequence penalties on a roll (rules: Consequences and Injury): the
    /// GM ticks which of the roller's consequences hurt this skill; each is
    /// −½ (Mild), −1 (Moderate) or −2 (Severe) × the AB of the rank rolled,
    /// cumulative, rounded up in size. Returns 404 for an unknown id.
    /// </summary>
    private IActionResult? ConsequencePenalty(CombatEntity roller, List<string>? ids, int rank, out RollTerm? term)
    {
        term = null;
        if (ids is null || ids.Count == 0) return null;
        double k = 0;
        foreach (var cid in ids.Distinct())
        {
            var c = roller.Consequences.FirstOrDefault(x => x.Id == cid);
            if (c is null) return NotFound(new { message = $"{roller.Name} has no consequence '{cid}'." });
            k += c.Severity switch
            {
                ConsequenceSeverity.Mild => 0.5,
                ConsequenceSeverity.Moderate => 1,
                _ => 2,
            };
        }
        int v = -(int)Math.Ceiling(k * CombatProfiles.Ab(rank) - 1e-9);
        term = new RollTerm("Consequences", v, -k);
        return null;
    }

    /// <summary>Last round a jutsu's effects last: 1 round per Duration turn,
    /// rounded up; null = the rest of the fight.</summary>
    private static int? LastRound(CombatSession s, AbilityProfile ability) =>
        ability.DurationTurns is double turns && !double.IsInfinity(turns)
            ? s.Round + Math.Max(1, (int)Math.Ceiling(turns)) - 1
            : null;

    /// <summary>
    /// A buff / debuff put on someone by using a jutsu (cast effects and
    /// "on the caster" Skill Bonus rows). An element buff applies to that
    /// element's jutsu, not to skills, so it carries no skill list.
    /// </summary>
    private static ActiveBuff NewJutsuBuff(
        CombatSession s, AbilityProfile ability, CombatEntity caster, BuffDef bd, int effect, int? lastRound,
        int bonus, double? abK, int? altBonus = null, string? altLabel = null, double? altAbK = null,
        string? linkedArmorId = null, double armorK = 1, bool onUser = false) => new()
    {
        Id = Guid.NewGuid().ToString("N"),
        SourceName = ability.Name,
        JutsuId = ability.JutsuId,
        CasterId = caster.Id,
        Skills = bd.Element is null ? bd.Skills.ToList() : new(),
        Element = bd.Element,
        Bonus = bonus,
        AbK = abK,
        AltBonus = altBonus,
        AltLabel = altLabel,
        AltAbK = altAbK,
        LinkedArmorId = linkedArmorId,
        ArmorK = armorK,
        Effect = effect,
        CastOnRound = s.Round,
        ExpiresAfterRound = lastRound,
        OnUser = onUser,
    };

    /// <summary>
    /// Skill Bonus / Skill Penalty rows aimed at the user ("on the caster"):
    /// put on the caster every time the jutsu is used, replacing the last
    /// use's. Returns a log note, or null if there are none.
    /// </summary>
    private static string? ApplyCasterBuffs(CombatSession s, CombatEntity caster, AbilityProfile ability, int effect)
    {
        if (ability.Adv is not { CasterBuffs.Count: > 0 } adv) return null;
        int? lastRound = LastRound(s, ability);
        caster.Buffs.RemoveAll(b => b.JutsuId == ability.JutsuId && b.OnUser);
        var parts = new List<string>();
        foreach (var bd in adv.CasterBuffs)
        {
            int v = Math.Abs(bd.Formula.Eval(effect, ability.Rank));
            int amount = bd.Negative ? -v : v;
            caster.Buffs.Add(NewJutsuBuff(s, ability, caster, bd, effect, lastRound,
                bonus: amount, abK: bd.Formula.AbK(bd.Negative), onUser: true));
            parts.Add($"{amount:+0;-0} to {bd.TargetText}");
        }
        var note = $"{caster.Name}: {string.Join(", ", parts)} from using it";
        return note;
    }

    /// <summary>The aspect a "Creates Aspect" attack puts on a target it hits
    /// (1 free tag for the attacker; Multi-Taggable applies).</summary>
    private static CombatAspect HitAspect(CombatSession s, CombatEntity attacker, AbilityProfile ability, string? text, bool fragile) => new()
    {
        Id = Guid.NewGuid().ToString("N"),
        Text = string.IsNullOrWhiteSpace(text) ? ability.Name : text.Trim(),
        IsFragile = fragile,
        Tags = new Dictionary<string, int> { [attacker.Id] = 1 },
        CreatedByCharacterId = attacker.CharacterId,
        CreatedOnRound = s.Round,
        MultiTaggable = ability.Adv?.MultiTag ?? 1,
        StressAtMax = ability.Adv?.StressAtMax == true,
    };

    // ── Armor ────────────────────────────────────────────────────────────────

    /// <summary>
    /// Takes a unit's armor off a hit (rules: Armor). The highest rating that
    /// stops this kind of attack applies (ratings don't stack); armor-piercing
    /// attacks halve it. Ablative armor loses the points it blocked, and at 0
    /// the jutsu ends — with everything else it gave this unit.
    /// Returns the stress absorbed and the armor's name.
    /// </summary>
    private static (int Blocked, string? Name) ApplyArmor(CombatSession s, CombatEntity unit, int stress, bool energy, bool piercing)
    {
        var (armor, rating) = unit.ArmorAgainst(energy, piercing);
        if (armor is null || rating <= 0 || stress <= 0) return (0, null);
        int blocked = Math.Min(rating, stress);
        if (armor.Ablative)
        {
            armor.Rating -= blocked;
            if (armor.Rating <= 0)
            {
                unit.Armors.Remove(armor);
                if (armor.JutsuId is int jid) RemoveJutsuEffects(unit, jid);
                unit.Buffs.RemoveAll(b => b.LinkedArmorId == armor.Id);
                s.AddLog($"{armor.SourceName} on {unit.Name} is broken.");
                // Breaks Painfully: the caster pays (stress can't be armored)
                if (armor.BreakStress > 0 && armor.CasterId is { } cid && s.Entities.TryGetValue(cid, out var caster))
                {
                    var box = caster.TakeStress(StressTrackKind.Physical, armor.BreakStress, null);
                    s.AddLog($"{armor.SourceName} breaks painfully: {caster.Name} takes {armor.BreakStress} physical stress" +
                             (box is null ? " — more than the track holds; consequences needed." : $" (box {box})."));
                }
            }
        }
        return (blocked, armor.SourceName);
    }

    /// <summary>Ends everything one jutsu put on a unit (recast or broken).</summary>
    private static void RemoveJutsuEffects(CombatEntity unit, int jutsuId)
    {
        unit.Buffs.RemoveAll(b => b.JutsuId == jutsuId);
        unit.Armors.RemoveAll(a => a.JutsuId == jutsuId);
        unit.TemporaryAspects.RemoveAll(a => a.SourceJutsuId == jutsuId);
        unit.InitiativeBonuses.RemoveAll(b => b.JutsuId == jutsuId);
    }

    // ── Cast jutsu effects ───────────────────────────────────────────────────

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/cast
    ///
    /// Casts a jutsu whose sheet has combat effects (JutsuEffects.cs) — no
    /// roll, the effects just happen:
    ///   • buffs / debuffs on the target, or on everyone in the target's zone
    ///     (rules: Skill Bonus / Penalty; Buff Stacking is applied at roll time)
    ///   • a power-up aspect with free tags for the target, and for the
    ///     chosen allies in the caster's zone when the jutsu shares it
    ///   • Armor:N on the target (rules: Armor)
    ///   • an initiative bonus — only before combat starts (rules: Initiative)
    /// Lasts for the Duration row: 1 round per turn, rounded up; anything over
    /// 10 minutes lasts the whole fight. Recasting the same jutsu on a unit
    /// replaces what it gave before. The caster may always target itself.
    /// Before combat starts (Setup) no action is spent — reflexive casting
    /// at the start of a fight; CP is still paid. Refusals are 409s.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/cast")]
    public async Task<IActionResult> Cast(string id, string entityId, [FromBody] CastRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var caster, out missing)) return missing;
        if (!FindEntity(s, req.TargetEntityId, out var target, out missing)) return missing;
        bool setup = s.Phase == CombatPhase.Setup;
        if (s.Phase == CombatPhase.Ended)
            return Conflict(new { reason = "phase", message = "This combat has ended." });
        if (!setup && CheckCanAct(s, caster, offTurnAllowed: true) is { } phaseRefusal) return phaseRefusal;
        if (caster.IsTakenOut)
            return Conflict(new { reason = "taken-out", message = $"{caster.Name} has been taken out." });
        if (target.IsTakenOut)
            return Conflict(new { reason = "target", message = $"{target.Name} has been taken out." });

        var set = await LoadAbilities(caster, ct);
        var ability = set.Find(new AbilityRef { Kind = "jutsu", JutsuId = req.JutsuId });
        if (ability is null)
            return NotFound(new { message = $"{caster.Name} doesn't know that jutsu." });
        if (ability.Effects is not { } fx)
            return Conflict(new { reason = "ability", message = $"{ability.Name} has no cast effects — set them in the jutsu editor." });
        if (fx.Buffs.Any(b => b.Element is null && b.Skills.Count == 0))
            return Conflict(new { reason = "ability", message = $"{ability.Name} has a buff with no skill or element — set it in the jutsu editor." });

        int effect = ability.ClampEffect(req.Effect);
        var fromZone = s.ZoneOf(caster.Id);
        var toZone   = s.ZoneOf(target.Id);
        if (fromZone is null || toZone is null)
            return BadRequest(new { message = "Both units must be on the board." });
        bool isSelf = caster.Id == target.Id;
        int distance = CombatProfiles.ZoneDistance(fromZone, toZone);
        int range = ability.RangeAt(effect);
        if (!isSelf && !CombatProfiles.InRange(range, distance, false))
            return Conflict(new
            {
                reason = "range",
                message = $"{target.Name} is {distance} zone{(distance == 1 ? "" : "s")} away — out of range for {ability.Name} ({RangeText(range)}).",
            });

        // Zone effect (G): the zones it covers
        var fxZones = new List<CombatZone>();
        if (fx.Zone is { } zdef)
        {
            var zids = (req.ZoneIds ?? new()).Distinct().ToList();
            if (zids.Count == 0) zids.Add(fromZone.Id);
            foreach (var zid in zids)
            {
                var z = s.Zones.FirstOrDefault(q => q.Id == zid);
                if (z is null) return NotFound(new { message = $"No zone '{zid}'." });
                fxZones.Add(z);
            }
            int maxZones = Math.Max(1, zdef.Zones.Eval(effect, ability.Rank));
            if (fxZones.Count > maxZones)
                return Conflict(new { reason = "zones", message = $"{ability.Name} at Effect {effect} covers {maxZones} zone{(maxZones == 1 ? "" : "s")}." });
            int zd = CombatProfiles.ZoneDistance(fromZone, fxZones[0]);
            if (!(CombatProfiles.InRange(range, zd, false) || (range <= -2 && fxZones[0].Id == fromZone.Id)))
                return Conflict(new { reason = "range", message = $"{fxZones[0].Label} is out of range for {ability.Name} ({RangeText(range)})." });
            for (int i = 1; i < fxZones.Count; i++)
                if (!fxZones.Take(i).Any(prev => CombatProfiles.ZoneDistance(prev, fxZones[i]) == 1))
                    return Conflict(new { reason = "zones", message = $"{fxZones[i].Label} isn't next to the other zones — they must be contiguous." });
        }

        // Movement (H1): where the user goes
        CombatZone? dest = null;
        if (fx.Movement is { Who: "self" } mvSelf)
        {
            dest = s.Zones.FirstOrDefault(z => z.Id == req.DestinationZoneId);
            if (dest is null)
                return Conflict(new { reason = "move", message = $"Pick the zone {caster.Name} moves to." });
            if (CheckJutsuMove(s, ability, mvSelf, effect, caster, fromZone, dest) is { } moveRefusal)
                return Conflict(new { reason = "move", message = moveRefusal });
        }

        var advZones = fxZones.Count > 0 ? fxZones : dest is not null ? new List<CombatZone> { dest } : new List<CombatZone> { toZone };
        if (CheckAdvantages(s, caster, ability, fromZone, advZones, req.ElementSource, req.Force || setup) is { } advRefusal)
            return advRefusal;

        int cp = ability.CpAt(effect, req.ElementSource);
        if (cp > caster.ChakraCurrent)
            return Conflict(new
            {
                reason = "chakra",
                message = $"{ability.Name} at Effect {effect} costs {cp} CP; {caster.Name} has {caster.ChakraCurrent}.",
            });

        if (!setup && Spend(s, caster, ability.Action, req.Reflexive || req.Force) is { } actionRefusal)
            return actionRefusal;
        caster.ChakraCurrent -= cp;

        int level = ability.Rank;
        int jutsuId = ability.JutsuId ?? 0;
        int? lastRound = LastRound(s, ability);
        var until = lastRound is int r
            ? (r == s.Round ? "until the end of this round" : $"through round {r}")
            : "for the rest of the fight";

        var notes = new List<string>();
        var affected = new HashSet<CombatEntity>();
        void Fresh(CombatEntity u)
        {
            if (affected.Add(u)) RemoveJutsuEffects(u, jutsuId);
        }

        // Armor first, so buffs "equal to current armor" can link to it
        ActiveArmor? armor = null;
        if (fx.Armor is { } ad)
        {
            Fresh(target);
            armor = new ActiveArmor
            {
                Id = Guid.NewGuid().ToString("N"),
                SourceName = ability.Name,
                JutsuId = ability.JutsuId,
                Rating = Math.Max(0, ad.Rating.Eval(effect, level)),
                Ablative = ad.Ablative,
                Energy = ad.Energy,
                ExpiresAfterRound = lastRound,
                CasterId = caster.Id,
                // Breaks Painfully (ruling): the caster takes the cast Effect
                // as physical stress if the armor is broken
                BreakStress = ability.Adv?.BreaksPainfully == true ? effect : 0,
            };
            target.Armors.Add(armor);
            notes.Add($"{target.Name} gains {armor.Describe().Replace(ability.Name + ": ", "")}");
        }

        foreach (var bd in fx.Buffs)
        {
            var who = bd.Who == "zone"
                ? toZone.EntityIds.Select(x => s.Entities.GetValueOrDefault(x)).Where(x => x is { IsTakenOut: false }).Cast<CombatEntity>().ToList()
                : new List<CombatEntity> { target };
            bool linked = bd.Formula.Kind == "armor";
            if (linked && armor is null)
                return Conflict(new { reason = "ability", message = $"{ability.Name} has a buff equal to its armor but no armor." });
            int Sign(int v) => bd.Negative ? -Math.Abs(v) : v;
            int amount = linked ? 0 : Sign(bd.Formula.Eval(effect, level));
            int? alt = bd.Alt is { } af ? Sign(af.Eval(effect, level)) : null;
            foreach (var u in who)
            {
                Fresh(u);
                if (linked && u != target) continue;
                u.Buffs.Add(NewJutsuBuff(s, ability, caster, bd, effect, lastRound,
                    bonus: linked ? (bd.Negative ? -1 : 1) : amount,
                    abK: linked ? null : bd.Formula.AbK(bd.Negative),
                    altBonus: alt, altLabel: bd.AltLabel, altAbK: bd.Alt?.AbK(bd.Negative),
                    linkedArmorId: linked ? armor!.Id : null, armorK: bd.Formula.K));
            }
            var amountText = linked ? $"{(bd.Negative ? "−" : "+")}{bd.Formula.Describe()}" : $"{(amount >= 0 ? "+" : "")}{amount}";
            notes.Add($"{amountText} to {bd.TargetText} for {(bd.Who == "zone" ? $"everyone in {toZone.Label}" : target.Name)}" +
                      (alt is int a ? $" ({a:+0;-0} {bd.AltLabel ?? "alt"})" : ""));
        }

        if (fx.PowerUp is { } pu)
        {
            var holders = new List<CombatEntity> { target };
            if (pu.Share == "zone")
                foreach (var allyId in req.AllyIds ?? new())
                    if (s.Entities.TryGetValue(allyId, out var ally) && !ally.IsTakenOut && !holders.Contains(ally)
                        && fromZone.EntityIds.Contains(allyId))
                        holders.Add(ally);
            int tags = Math.Max(0, pu.Tags.Eval(effect, level));
            var text = string.IsNullOrWhiteSpace(pu.Aspect) ? ability.Name : pu.Aspect.Trim();
            foreach (var u in holders)
            {
                Fresh(u);
                u.TemporaryAspects.Add(new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = text,
                    MultiTaggable = Math.Max(1, pu.MaxPerRoll),
                    Tags = new Dictionary<string, int> { [u.Id] = tags },
                    CreatedByCharacterId = caster.CharacterId,
                    CreatedOnRound = s.Round,
                    TagSkills = pu.Skills.Count > 0 ? pu.Skills.ToList() : null,
                    RefreshTags = pu.Refresh == "round" ? tags : null,
                    ExpiresAfterRound = lastRound,
                    SourceJutsuId = ability.JutsuId,
                    SourceCasterId = caster.Id,
                    BoundZoneId = pu.ZoneBound ? fromZone.Id : null,
                    StressAtMax = pu.MaxPerRoll >= 4 || ability.Adv?.StressAtMax == true,
                });
            }
            notes.Add($"“{text}” with {tags} free tag{(tags == 1 ? "" : "s")}" +
                      (pu.Refresh == "round" ? " a round" : "") +
                      (pu.Skills.Count > 0 ? $" on {SkillMatch.Describe(pu.Skills)}" : "") +
                      $" for {string.Join(", ", holders.Select(h => h.Name))}");
        }

        if (fx.Initiative is { } init)
        {
            if (setup)
            {
                Fresh(target);
                int bonus = init.Eval(effect, level);
                target.InitiativeBonuses.Add(new InitiativeBonus(ability.Name, ability.JutsuId, bonus, caster.Id));
                notes.Add($"+{bonus} initiative for {target.Name}");
            }
            else notes.Add("no initiative bonus (the order is already set)");
        }

        if (ApplyCasterBuffs(s, caster, ability, effect) is { } selfNote) notes.Add(selfNote);
        if (fx.Zone is { } zfx) notes.Add(CastZoneEffect(s, caster, ability, zfx, effect, fxZones, lastRound));
        if (fx.Construct is { Kind: "barrier" } cdef)
            notes.Add(CastConstruct(s, caster, target, ability, cdef, effect, toZone, lastRound));
        if (dest is not null && dest.Id != fromZone.Id)
        {
            Relocate(s, caster, dest);
            notes.Add($"{caster.Name} moves to {dest.Label}");
        }
        s.RefreshZoneEffects();
        s.AddLog($"{caster.Name} casts {ability.Name} (Effect {effect}, {cp} CP" + (setup ? ", before combat" : "") + ") on " +
                 $"{(isSelf ? "themself" : target.Name)}: {string.Join("; ", notes)} {until}.");

        return Ok(new { caster, affected = affected.ToList() });
    }

    /// <summary>PATCH .../buffs/{buffId} — switch a buff between its main and
    /// alternate value (C4, e.g. Living Roots while the user moves).</summary>
    [HttpPatch("{id}/entities/{entityId}/buffs/{buffId}")]
    public IActionResult SetBuffAlt(string id, string entityId, string buffId, [FromBody] SetBuffAltRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        var buff = e.Buffs.FirstOrDefault(b => b.Id == buffId);
        if (buff is null) return NotFound(new { message = "No such buff." });
        if (buff.AltBonus is null)
            return Conflict(new { reason = "buff", message = $"{buff.SourceName} has no alternate value." });
        buff.UseAlt = req.UseAlt;
        s.AddLog($"{buff.SourceName} on {e.Name} now {buff.Describe(e)}.");
        return Ok(e);
    }

    /// <summary>DELETE .../armors/{armorId} — jutsu armor ends early.</summary>
    [HttpDelete("{id}/entities/{entityId}/armors/{armorId}")]
    public IActionResult RemoveArmor(string id, string entityId, string armorId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        var armor = e.Armors.FirstOrDefault(a => a.Id == armorId);
        if (armor is null) return NotFound(new { message = "No such armor." });
        e.Armors.Remove(armor);
        e.Buffs.RemoveAll(b => b.LinkedArmorId == armor.Id);
        s.AddLog($"{armor.SourceName} on {e.Name} ends.");
        return Ok(e);
    }

    /// <summary>DELETE .../entities/{entityId}/buffs/{buffId} — the buff ends
    /// early (dispelled, dropped, GM ruling).</summary>
    [HttpDelete("{id}/entities/{entityId}/buffs/{buffId}")]
    public IActionResult RemoveBuff(string id, string entityId, string buffId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        var buff = e.Buffs.FirstOrDefault(b => b.Id == buffId);
        if (buff is null) return NotFound(new { message = "No such buff." });
        e.Buffs.Remove(buff);
        s.AddLog($"{buff.SourceName} on {e.Name} ends.");
        return Ok(e);
    }

    /// <summary>One invoke that has passed the checks, ready to pay for.</summary>
    private sealed record PlannedInvoke(string Text, int Bonus, bool Free, Action Apply, bool Stress = false)
    {
        public string Describe() => $"“{Text}” +{Bonus} ({(Free ? "free tag" : "1 FP")}{(Stress ? ", 1 stress" : "")})";
    }

    /// <summary>
    /// Checks a roller's aspect invokes and works out how each is paid for
    /// (rules: Fate Points — What You Can Do With Them; Using Aspects in
    /// Combat). Nothing is changed until each plan's <c>Apply</c> runs.
    ///   • Bonus per invoke = AB of the unmodified rank being rolled.
    ///   • Board aspects (scene, zone, on a unit) and consequences: a free
    ///     tag the roller holds is used first, otherwise 1 FP. Each may be
    ///     invoked once per roll (up to MultiTaggable times for aspects
    ///     that allow it).
    ///   • The roller's own sheet aspects: 1 FP, once per combat.
    ///   • Power-up aspects from jutsu only help the rolls they name, and
    ///     tagging a 4×+ Multi-Taggable aspect its maximum times on one roll
    ///     costs the roller 1 physical stress (Multi-Taggable advantage).
    /// Returns 409 (reason "invoke" / "fate") through <paramref name="refusal"/>.
    /// </summary>
    private List<PlannedInvoke> PlanInvokes(
        CombatSession s, CombatEntity roller, List<InvokeRef>? refs, AbilityProfile? rolled, out IActionResult? refusal)
    {
        refusal = null;
        var plans = new List<PlannedInvoke>();
        if (refs is null || refs.Count == 0) return plans;

        int bonus = CombatProfiles.Ab(rolled?.Rank ?? 0);
        int fpNeeded = 0;
        var usesThisRoll = new Dictionary<string, int>();
        var tagsLeft = new Dictionary<string, int>();

        foreach (var r in refs)
        {
            if (!string.IsNullOrWhiteSpace(r.SheetAspect))
            {
                var text = r.SheetAspect.Trim();
                if (!roller.CharacterAspectTexts.Contains(text))
                {
                    refusal = Conflict(new { reason = "invoke", message = $"“{text}” isn't one of {roller.Name}'s aspects." });
                    return plans;
                }
                if (roller.UsedCharacterAspects.Contains(text) || usesThisRoll.ContainsKey("sheet:" + text))
                {
                    refusal = Conflict(new { reason = "invoke", message = $"{roller.Name} has already invoked “{text}” this combat." });
                    return plans;
                }
                usesThisRoll["sheet:" + text] = 1;
                fpNeeded++;
                plans.Add(new PlannedInvoke(text, bonus, false, () =>
                {
                    roller.UsedCharacterAspects.Add(text);
                    roller.FatePoints--;
                }));
                continue;
            }

            if (string.IsNullOrWhiteSpace(r.AspectId) || FindInvocable(s, r.AspectId) is not { } target)
            {
                refusal = NotFound(new { message = "That aspect is no longer on the board." });
                return plans;
            }

            if (target.TagSkills is { Count: > 0 } only && (rolled is null || !SkillMatch.Matches(only, rolled)))
            {
                refusal = Conflict(new
                {
                    reason = "invoke",
                    message = $"“{target.Text}” only helps {SkillMatch.Describe(only)}, not {rolled?.Name ?? "this roll"}.",
                });
                return plans;
            }

            var used = usesThisRoll.GetValueOrDefault(r.AspectId) + 1;
            if (used > target.MaxPerRoll)
            {
                refusal = Conflict(new
                {
                    reason = "invoke",
                    message = target.MaxPerRoll == 1
                        ? $"“{target.Text}” can only be invoked once per roll."
                        : $"“{target.Text}” can be invoked at most {target.MaxPerRoll} times per roll.",
                });
                return plans;
            }
            usesThisRoll[r.AspectId] = used;

            if (!tagsLeft.ContainsKey(r.AspectId))
                tagsLeft[r.AspectId] = target.Tags.GetValueOrDefault(roller.Id);
            bool free = tagsLeft[r.AspectId] > 0;
            if (free) tagsLeft[r.AspectId]--;
            else fpNeeded++;

            var tags = target.Tags;
            bool stress = target.StressAtMax && used == target.MaxPerRoll && target.MaxPerRoll >= 4;
            plans.Add(new PlannedInvoke(target.Text, bonus, free, () =>
            {
                if (free)
                {
                    var left = tags.GetValueOrDefault(roller.Id) - 1;
                    if (left > 0) tags[roller.Id] = left; else tags.Remove(roller.Id);
                }
                else roller.FatePoints--;
                if (stress) roller.TakeStress(StressTrackKind.Physical, 1, roller.Id);
            }, stress));
        }

        if (fpNeeded > roller.FatePoints)
        {
            refusal = Conflict(new
            {
                reason = "fate",
                message = $"{roller.Name} needs {fpNeeded} Fate Point{(fpNeeded == 1 ? "" : "s")} for those invokes but has {roller.FatePoints}.",
            });
            return plans;
        }
        return plans;
    }

    /// <summary>An aspect or consequence anywhere in the session that can be
    /// invoked, with its free-tag pool and how often one roll may use it.</summary>
    private static (string Text, Dictionary<string, int> Tags, int MaxPerRoll, List<string>? TagSkills, bool StressAtMax)? FindInvocable(CombatSession s, string aspectId)
    {
        if (FindAspectAnywhere(s, aspectId) is { } aspect)
            return (aspect.Text, aspect.Tags, Math.Max(1, aspect.MultiTaggable), aspect.TagSkills, aspect.StressAtMax);
        foreach (var e in s.Entities.Values)
            if (e.Consequences.FirstOrDefault(c => c.Id == aspectId) is { } c)
                return (c.Text, c.Tags, 1, null, false);
        return null;
    }

    private static string RangeText(int range) => range switch
    {
        <= -2 => "self only",
        -1    => "melee, same zone",
        0     => "same zone",
        >= CombatProfiles.AnyRange => "any distance",
        _     => $"up to {range} zone{(range == 1 ? "" : "s")}",
    };

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/absorb
    /// Resolves pending stress that overflowed a track: take Consequences
    /// (Mild −2, Moderate −3, Severe −4; one of each per track) so the rest
    /// fits, or choose to be Taken Out. The entity that caused the stress
    /// gets a free tag on each new Consequence.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/absorb")]
    public IActionResult Absorb(string id, string entityId, [FromBody] AbsorbRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        var pending = e.PendingStress.FirstOrDefault(p => p.Id == req.PendingId);
        if (pending is null)
            return NotFound(new { message = "That stress has already been resolved." });

        if (req.TakeOut)
        {
            e.PendingStress.Remove(pending);
            e.IsTakenOut = true;
            s.AddLog($"{e.Name} is Taken Out ({pending.Amount} {pending.Track.ToString().ToLower()} stress).");
            return Ok(e);
        }

        var chosen = req.Consequences ?? new List<ConsequenceInput>();
        if (chosen.Select(c => c.Severity).Distinct().Count() != chosen.Count)
            return BadRequest(new { message = "Take at most one of each severity." });
        foreach (var c in chosen)
        {
            if (string.IsNullOrWhiteSpace(c.Text))
                return BadRequest(new { message = $"Name the {c.Severity} consequence." });
            if (e.Consequences.Any(x => x.Track == pending.Track && x.Severity == c.Severity))
                return Conflict(new
                {
                    reason = "slot",
                    message = $"{e.Name} already has a {c.Severity} {pending.Track.ToString().ToLower()} consequence.",
                });
        }

        int reduce = chosen.Sum(c => c.Severity switch
        {
            ConsequenceSeverity.Mild => 2,
            ConsequenceSeverity.Moderate => 3,
            _ => 4,
        });
        int remaining = pending.Amount - reduce;
        var trackObj = e.Track(pending.Track);
        int? box = remaining <= 0 ? 0 : trackObj.TryAbsorb(remaining);
        if (box is null)
            return Conflict(new
            {
                reason = "overflow",
                remaining,
                message = $"{remaining} stress still doesn't fit the {trackObj.BoxCount}-box track. " +
                          "Take more consequences or be Taken Out.",
            });

        foreach (var c in chosen)
            e.Consequences.Add(new Consequence
            {
                Id = Guid.NewGuid().ToString("N"),
                Severity = c.Severity,
                Text = c.Text.Trim(),
                Track = pending.Track,
                Tags = pending.FromEntityId is null
                    ? new Dictionary<string, int>()
                    : new Dictionary<string, int> { [pending.FromEntityId] = 1 },
            });
        e.PendingStress.Remove(pending);

        var names = string.Join(", ", chosen.Select(c => $"{c.Severity} “{c.Text.Trim()}”"));
        s.AddLog($"{e.Name} takes {(names.Length > 0 ? names : "no consequences")}" +
                 (remaining > 0 ? $" and {remaining} stress (box {box})." : "."));
        return Ok(e);
    }

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/full-defense
    /// Full Defense (Standard action): do nothing else this round; every
    /// defence roll gets a bonus equal to that skill's Aspect bonus, and
    /// there's no counterattack. Uses up the rest of the round's actions.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/full-defense")]
    public IActionResult FullDefense(string id, string entityId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        if (e.IsFullDefense)
            return Conflict(new { reason = "used", message = $"{e.Name} is already on Full Defense." });
        if (Spend(s, e, ActionKind.Standard) is { } refusal) return refusal;

        e.IsFullDefense = true;
        e.ActionsLeft.Supplemental = 0;
        s.AddLog($"{e.Name} goes on Full Defense.");
        return Ok(e);
    }

    // ── Combat Flow ──────────────────────────────────────────────────────────

    /// <summary>
    /// Locks initiative order and starts the combat.
    /// Entities are sorted by InitiativeScore descending, then Athletics
    /// tiebreak descending. Initiative is fixed for the session.
    /// </summary>
    [HttpPost("{id}/start")]
    public IActionResult Start(string id)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (s.Phase != CombatPhase.Setup)
            return BadRequest(new { message = "Session has already started." });
        if (!s.Entities.Any())
            return BadRequest(new { message = "Cannot start with no entities." });

        // Rules: highest Alertness first, ties broken by Athletics. Any
        // remaining tie keeps insertion order (QM's call). Jutsu cast before
        // the start with "Affects Initiative" add their bonus (the highest).
        s.InitiativeOrder = s.Entities.Values
            .OrderByDescending(e => e.InitiativeScore + e.InitiativeBonusTotal)
            .ThenByDescending(e => e.AthleticsTiebreak)
            .Select(e => new InitiativeEntry
            {
                EntityId          = e.Id,
                Name              = e.Name,
                Score             = e.InitiativeScore + e.InitiativeBonusTotal,
                AthleticsTiebreak = e.AthleticsTiebreak,
            })
            .ToList();

        foreach (var ent in s.Entities.Values) ent.ResetForRound();
        s.Phase = CombatPhase.Active;
        s.CurrentInitiativeIndex = 0;
        s.SkipUnableToAct();
        return Ok(s);
    }

    /// <summary>Advances to the next entity in initiative order.</summary>
    [HttpPost("{id}/next-turn")]
    public async Task<IActionResult> NextTurn(string id, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (s.Phase != CombatPhase.Active)
            return BadRequest(new { message = "Session is not active." });

        // Mark current entity as having acted
        if (s.CurrentInitiativeIndex >= 0 &&
            s.CurrentInitiativeIndex < s.InitiativeOrder.Count)
        {
            var currentId = s.InitiativeOrder[s.CurrentInitiativeIndex].EntityId;
            if (s.Entities.TryGetValue(currentId, out var current))
                current.HasActedThisRound = true;
        }

        s.CurrentInitiativeIndex++;
        s.SkipUnableToAct();

        // If everyone has acted, end the round automatically and start the
        // next one with the first entity still able to act.
        if (s.CurrentInitiativeIndex >= s.InitiativeOrder.Count)
        {
            await ApplyHazards(s, ct);
            s.EndRound();
            s.SkipUnableToAct();
            // Everyone is taken out — leave the pointer at the top
            if (s.CurrentInitiativeIndex >= s.InitiativeOrder.Count)
                s.CurrentInitiativeIndex = 0;
        }

        return Ok(new
        {
            s.Round,
            s.CurrentInitiativeIndex,
            CurrentEntityId = s.InitiativeOrder.ElementAtOrDefault(s.CurrentInitiativeIndex)?.EntityId,
        });
    }

    /// <summary>Manually triggers end-of-round cleanup (fragile aspects,
    /// melee reset, round counter increment).</summary>
    [HttpPost("{id}/end-round")]
    public async Task<IActionResult> EndRound(string id, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (s.Phase != CombatPhase.Active)
            return BadRequest(new { message = "Session is not active." });

        await ApplyHazards(s, ct);
        s.EndRound();
        s.SkipUnableToAct();
        if (s.CurrentInitiativeIndex >= s.InitiativeOrder.Count)
            s.CurrentInitiativeIndex = 0;
        return Ok(new { s.Round, message = "Round ended. Fragile aspects cleared, melee pairs reset." });
    }

    // ── Melee ────────────────────────────────────────────────────────────────

    [HttpPost("{id}/melee")]
    public IActionResult DeclareMelee(string id, [FromBody] MeleePairRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        if (!s.Entities.ContainsKey(req.EntityIdA) || !s.Entities.ContainsKey(req.EntityIdB))
            return NotFound(new { message = "One or both entities not found." });

        if (req.EntityIdA == req.EntityIdB)
            return BadRequest(new { message = "An entity cannot be in melee with itself." });

        // Both must be in the same zone
        var zoneA = s.ZoneOf(req.EntityIdA);
        var zoneB = s.ZoneOf(req.EntityIdB);
        if (zoneA is null || zoneB is null || zoneA.Id != zoneB.Id)
            return BadRequest(new { message = "Entities must be in the same zone to engage in melee." });

        if (s.AreInMelee(req.EntityIdA, req.EntityIdB))
            return Conflict(new { message = "These entities are already in melee." });

        s.MeleePairs.Add(new MeleePair
        {
            EntityIdA      = req.EntityIdA,
            EntityIdB      = req.EntityIdB,
            DeclaredOnRound = s.Round,
        });
        return Ok(new { req.EntityIdA, req.EntityIdB, round = s.Round });
    }

    [HttpDelete("{id}/melee")]
    public IActionResult BreakMelee(string id, [FromBody] MeleePairRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        var removed = s.MeleePairs.RemoveAll(p =>
            (p.EntityIdA == req.EntityIdA && p.EntityIdB == req.EntityIdB) ||
            (p.EntityIdA == req.EntityIdB && p.EntityIdB == req.EntityIdA));

        return removed > 0 ? NoContent()
            : NotFound(new { message = "No melee pair found between these entities." });
    }

    // ── End Combat / Commit Results ─────────────────────────────────────────

    /// <summary>
    /// POST /api/combat/{id}/end
    /// Marks the combat as ended. Does NOT commit results — that is a
    /// separate explicit action. Can be called from any phase.
    /// </summary>
    [HttpPost("{id}/end")]
    public IActionResult EndCombat(string id)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (s.Phase != CombatPhase.Ended)
        {
            s.Phase = CombatPhase.Ended;
            s.AddLog($"Combat ended after round {s.Round}.");
        }
        return Ok(new
        {
            s.Id, s.Phase, s.Round, s.IsCanonical, s.ResultsCommitted,
            message = s.IsCanonical
                ? "Combat ended. Call POST /commit to apply results to character sheets."
                : "Combat ended. This was a theoretical session — results will not be applied.",
        });
    }

    /// <summary>
    /// GET /api/combat/{id}/summary
    /// The state every combatant finished in (stress, consequences,
    /// chakra, fate points, taken out) plus the skills on their sheet.
    /// <c>IsYours</c> is true when the signed-in user owns the character,
    /// so the client can list opponents (everyone else) first.
    /// </summary>
    [HttpGet("{id}/summary")]
    public async Task<IActionResult> Summary(string id, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        var userId = SessionMiddleware.GetUser(HttpContext)?.Id;
        var characterIds = s.Entities.Values.Select(e => e.CharacterId).Distinct().ToList();

        var owners = await _db.Characters.AsNoTracking()
            .Where(c => characterIds.Contains(c.Id))
            .ToDictionaryAsync(c => c.Id, c => c.OwnerId, ct);

        var skillRows = await _db.CharacterSkills.AsNoTracking()
            .Where(cs => characterIds.Contains(cs.CharacterId) && cs.Rank > 0)
            .Select(cs => new { cs.CharacterId, cs.Skill.Name, cs.Rank })
            .ToListAsync(ct);
        var skillsByCharacter = skillRows
            .GroupBy(r => r.CharacterId)
            .ToDictionary(
                g => g.Key,
                g => g.OrderByDescending(r => r.Rank).ThenBy(r => r.Name)
                      .Select(r => new CombatSummarySkill(r.Name, r.Rank)).ToList());

        var combatants = s.Entities.Values
            .OrderBy(e => s.InitiativeOrder.FindIndex(x => x.EntityId == e.Id) is var i && i < 0 ? int.MaxValue : i)
            .Select(e => new CombatSummaryEntity
            {
                Id = e.Id,
                CharacterId = e.CharacterId,
                Name = e.Name,
                IsYours = userId is not null && owners.GetValueOrDefault(e.CharacterId) == userId,
                IsTakenOut = e.IsTakenOut,
                PhysicalStress = e.PhysicalStress.Filled,
                MentalStress = e.MentalStress.Filled,
                PendingStress = e.PendingStress.Sum(p => p.Amount),
                Consequences = e.Consequences
                    .Select(c => new CombatSummaryConsequence(c.Severity.ToString(), c.Track.ToString(), c.Text))
                    .ToList(),
                ChakraCurrent = e.ChakraCurrent,
                ChakraMax = e.ChakraMax,
                FatePoints = e.FatePoints,
                Skills = skillsByCharacter.GetValueOrDefault(e.CharacterId) ?? new(),
            })
            .ToList();

        return Ok(new
        {
            s.Id, s.Name, s.Phase, s.Round, s.IsCanonical, s.ResultsCommitted,
            LogEntries = s.Log.Count,
            Combatants = combatants,
        });
    }

    /// <summary>
    /// GET /api/combat/{id}/log
    /// The combat log (every roll and outcome, oldest first) as a plain
    /// text download, with a short header and the final state of each
    /// combatant at the end.
    /// </summary>
    [HttpGet("{id}/log")]
    public IActionResult DownloadLog(string id)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        var sb = new System.Text.StringBuilder();
        sb.AppendLine($"Fated to Die — combat log: {s.Name}");
        sb.AppendLine($"{(s.IsCanonical ? "Canonical" : "Theoretical")} combat · {s.Phase} · round {s.Round}");
        sb.AppendLine($"Started {s.CreatedAt:yyyy-MM-dd HH:mm} UTC · exported {DateTimeOffset.UtcNow:yyyy-MM-dd HH:mm} UTC");
        sb.AppendLine();

        if (s.Log.Count == 0)
            sb.AppendLine("(No rolls or actions were logged.)");

        int? lastRound = null;
        foreach (var entry in s.Log)
        {
            if (entry.Round != lastRound)
            {
                if (lastRound is not null) sb.AppendLine();
                sb.AppendLine($"== Round {entry.Round} ==");
                lastRound = entry.Round;
            }
            sb.AppendLine(entry.Text);
        }

        sb.AppendLine();
        sb.AppendLine("== Final state ==");
        foreach (var e in s.Entities.Values)
        {
            static string Track(StressTrack t) =>
                string.Concat(t.Filled.Select(f => f ? "[x]" : "[ ]"));
            sb.AppendLine($"{e.Name}{(e.IsTakenOut ? " — TAKEN OUT" : "")}");
            sb.AppendLine($"  Physical {Track(e.PhysicalStress)}  Mental {Track(e.MentalStress)}");
            if (e.ChakraMax > 0) sb.AppendLine($"  Chakra {e.ChakraCurrent}/{e.ChakraMax} CP");
            sb.AppendLine($"  Fate points {e.FatePoints}");
            foreach (var c in e.Consequences)
                sb.AppendLine($"  {c.Severity} ({c.Track}) consequence: {c.Text}");
        }

        var safeName = string.Concat(s.Name.Select(ch => char.IsLetterOrDigit(ch) ? ch : '-')).Trim('-');
        if (safeName.Length == 0) safeName = "combat";
        return File(
            System.Text.Encoding.UTF8.GetBytes(sb.ToString()),
            "text/plain; charset=utf-8",
            $"{safeName}-log.txt");
    }

    /// <summary>
    /// POST /api/combat/{id}/commit
    /// Commits the combat results back to the persistent character sheets.
    /// Only works when IsCanonical = true and the combat has ended.
    /// Idempotent: calling it twice returns the same result without
    /// double-applying changes.
    ///
    /// What gets written back per entity:
    ///   - Physical and mental stress (filled boxes)
    ///   - Consequences (text + severity)
    ///   - Current chakra
    ///   - Current fate points
    ///   - IsTakenOut flag
    ///
    /// NPC sheets are skipped entirely — they're templates, so their stats
    /// are never carried from one encounter to the next.
    ///
    /// What does NOT get written back:
    ///   - Temporary aspects (they are by nature transient)
    ///   - Initiative score (derived from Alertness; doesn't change)
    ///   - Zone position (meaningless outside this session)
    /// </summary>
    [HttpPost("{id}/commit")]
    public async Task<IActionResult> CommitResults(string id, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        if (!s.IsCanonical)
            return BadRequest(new
            {
                message = "This is a theoretical session (IsCanonical = false). " +
                          "Results are never written back to character sheets."
            });

        if (s.Phase != CombatPhase.Ended)
            return BadRequest(new
            {
                message = "Combat must be ended before committing results. " +
                          "Call POST /end first."
            });

        if (s.ResultsCommitted)
            return Ok(new
            {
                message = "Results were already committed.",
                s.ResultsCommitted,
            });

        // Build a summary of what changed for the response
        var applied = new List<object>();
        var skipped = new List<object>();

        foreach (var entity in s.Entities.Values)
        {
            // Only write back to real characters (not clones/summons with
            // no persistent CharacterId)
            if (string.IsNullOrWhiteSpace(entity.CharacterId))
            {
                skipped.Add(new { entity.Name, reason = "No CharacterId — not a persistent character." });
                continue;
            }

            var charEntity = await _db.Characters
                .FirstOrDefaultAsync(c => c.Id == entity.CharacterId, ct);

            if (charEntity is null)
            {
                skipped.Add(new { entity.Name, entity.CharacterId, reason = "Character not found in database." });
                continue;
            }

            if (charEntity.IsNpc)
            {
                skipped.Add(new { entity.Name, entity.CharacterId, reason = "NPC — stats aren't kept between encounters." });
                continue;
            }

            // Deserialise the character's DataJson, apply changes, re-serialise
            var options = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            var data = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(
                charEntity.DataJson, options) ?? new();

            // Apply stress — represented as arrays of filled booleans
            data["physicalStressFilled"] = JsonSerializer.SerializeToElement(entity.PhysicalStress.Filled);
            data["mentalStressFilled"]   = JsonSerializer.SerializeToElement(entity.MentalStress.Filled);

            // Apply consequences — replace the existing consequence slots
            var consequenceData = entity.Consequences.Select(c => new
            {
                id       = c.Id,
                severity = c.Severity.ToString(),
                text     = c.Text,
            });
            data["activeConsequences"] = JsonSerializer.SerializeToElement(consequenceData);

            // Apply chakra
            if (entity.ChakraMax > 0)
            {
                data["chakraCurrent"] = JsonSerializer.SerializeToElement(entity.ChakraCurrent);
            }

            // Apply fate points
            data["fatePoints"] = JsonSerializer.SerializeToElement(entity.FatePoints);

            // Apply taken-out status
            data["isTakenOut"] = JsonSerializer.SerializeToElement(entity.IsTakenOut);

            charEntity.DataJson  = JsonSerializer.Serialize(data);
            charEntity.UpdatedAt = DateTimeOffset.UtcNow;

            applied.Add(new
            {
                entity.Name,
                entity.CharacterId,
                entity.IsTakenOut,
                physicalStress = entity.PhysicalStress.Filled.Count(f => f),
                mentalStress   = entity.MentalStress.Filled.Count(f => f),
                consequences   = entity.Consequences.Count,
                chakra         = entity.ChakraCurrent,
                fatePoints     = entity.FatePoints,
            });
        }

        await _db.SaveChangesAsync(ct);
        s.ResultsCommitted = true;

        return Ok(new
        {
            message = $"Results committed. {applied.Count} character(s) updated, {skipped.Count} skipped.",
            applied,
            skipped,
        });
    }

    // ── Aspects ──────────────────────────────────────────────────────────────

    [HttpPost("{id}/aspects/scene")]
    public IActionResult AddSceneAspect(string id, [FromBody] AddAspectRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var aspect = BuildAspect(req, s.Round);
        s.SceneAspects.Add(aspect);
        return Ok(aspect);
    }

    [HttpDelete("{id}/aspects/scene/{aspectId}")]
    public IActionResult RemoveSceneAspect(string id, string aspectId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        var removed = s.SceneAspects.RemoveAll(a => a.Id == aspectId);
        return removed > 0 ? NoContent() : NotFound();
    }

    [HttpPost("{id}/zones/{zoneId}/aspects")]
    public IActionResult AddZoneAspect(string id, string zoneId, [FromBody] AddAspectRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindZone(s, zoneId, out var zone, out missing)) return missing;
        var aspect = BuildAspect(req, s.Round);
        zone.ZoneAspects.Add(aspect);
        return Ok(aspect);
    }

    [HttpDelete("{id}/zones/{zoneId}/aspects/{aspectId}")]
    public IActionResult RemoveZoneAspect(string id, string zoneId, string aspectId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindZone(s, zoneId, out var zone, out missing)) return missing;
        var removed = zone.ZoneAspects.RemoveAll(a => a.Id == aspectId);
        return removed > 0 ? NoContent() : NotFound();
    }

    [HttpPost("{id}/entities/{entityId}/aspects")]
    public IActionResult AddEntityAspect(string id, string entityId, [FromBody] AddAspectRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var entity, out missing)) return missing;
        var aspect = BuildAspect(req, s.Round);
        entity.TemporaryAspects.Add(aspect);
        return Ok(aspect);
    }

    [HttpDelete("{id}/entities/{entityId}/aspects/{aspectId}")]
    public IActionResult RemoveEntityAspect(string id, string entityId, string aspectId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var entity, out missing)) return missing;
        var removed = entity.TemporaryAspects.RemoveAll(a => a.Id == aspectId);
        return removed > 0 ? NoContent() : NotFound();
    }

    /// <summary>
    /// PATCH /api/combat/{id}/aspects/{aspectId}/tag
    /// Spends one free tag from a specific character's pool on this aspect.
    /// Returns 409 if that character has no free tags (must spend a FP).
    /// Returns 404 if the character isn't in this session.
    /// </summary>
    [HttpPatch("{id}/aspects/{aspectId}/tag")]
    public IActionResult UseTag(string id, string aspectId, [FromBody] UseTagRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        if (!s.Entities.ContainsKey(req.CharacterId))
            return NotFound(new { message = $"No entity '{req.CharacterId}' in this session." });

        var aspect = FindAspectAnywhere(s, aspectId);
        if (aspect is null) return NotFound(new { message = $"No aspect '{aspectId}'." });

        aspect.Tags.TryGetValue(req.CharacterId, out var current);
        if (current <= 0)
            return Conflict(new
            {
                message = $"'{s.Entities[req.CharacterId].Name}' has no free tags on this aspect. Spend a Fate Point to invoke.",
                characterId   = req.CharacterId,
                tagsRemaining = 0,
                multiTaggable = aspect.MultiTaggable,
            });

        aspect.Tags[req.CharacterId] = current - 1;
        if (aspect.Tags[req.CharacterId] == 0)
            aspect.Tags.Remove(req.CharacterId); // clean up zero entries

        return Ok(new
        {
            aspect.Id,
            aspect.Text,
            characterId   = req.CharacterId,
            tagsRemaining = aspect.Tags.GetValueOrDefault(req.CharacterId, 0),
            multiTaggable = aspect.MultiTaggable,
            allTags       = aspect.Tags,
        });
    }

    /// <summary>
    /// POST /api/combat/{id}/aspects/{aspectId}/grant-tag
    /// Grants free tags to a specific character on this aspect. Used for:
    ///   - Passing a tag to an ally (call UseTag on self first, then
    ///     GrantTag to the ally)
    ///   - Jutsu effects that grant tags to specific characters
    ///   - Consequence infliction (grant tag to the attacker)
    /// </summary>
    [HttpPost("{id}/aspects/{aspectId}/grant-tag")]
    public IActionResult GrantTag(string id, string aspectId, [FromBody] GrantTagRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        if (!s.Entities.ContainsKey(req.CharacterId))
            return NotFound(new { message = $"No entity '{req.CharacterId}' in this session." });

        var aspect = FindAspectAnywhere(s, aspectId);
        if (aspect is null) return NotFound(new { message = $"No aspect '{aspectId}'." });

        aspect.Tags.TryGetValue(req.CharacterId, out var current);
        aspect.Tags[req.CharacterId] = current + req.Count;

        return Ok(new
        {
            aspect.Id,
            aspect.Text,
            characterId   = req.CharacterId,
            tagsRemaining = aspect.Tags[req.CharacterId],
            multiTaggable = aspect.MultiTaggable,
            allTags       = aspect.Tags,
        });
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    private static CombatAspect BuildAspect(AddAspectRequest req, int currentRound)
        => new()
        {
            Id                   = Guid.NewGuid().ToString("N"),
            Text                 = req.Text.Trim(),
            IsFragile            = req.IsFragile,
            Tags                 = req.Tags is not null
                                     ? new Dictionary<string, int>(req.Tags)
                                     : new Dictionary<string, int>(),
            MultiTaggable        = Math.Max(1, req.MultiTaggable),
            CreatedByCharacterId = req.CreatedByCharacterId,
            CreatedOnRound       = currentRound,
        };

    private static CombatAspect? FindAspectAnywhere(CombatSession s, string aspectId)
    {
        var inScene = s.SceneAspects.FirstOrDefault(a => a.Id == aspectId);
        if (inScene is not null) return inScene;

        foreach (var zone in s.Zones)
        {
            var inZone = zone.ZoneAspects.FirstOrDefault(a => a.Id == aspectId);
            if (inZone is not null) return inZone;
        }

        foreach (var entity in s.Entities.Values)
        {
            var onEntity = entity.TemporaryAspects.FirstOrDefault(a => a.Id == aspectId);
            if (onEntity is not null) return onEntity;
        }

        return null;
    }
}

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

public sealed record CreateSessionRequest
{
    public required string Name { get; init; }
    public string? Description { get; init; }

    /// <summary>
    /// True = actual game session; results can be committed to character
    /// sheets. False (default) = theoretical/sandbox; results are never
    /// written back regardless of what is requested.
    /// </summary>
    public bool IsCanonical { get; init; }
}

public sealed record AddZoneRequest
{
    public required string Label { get; init; }
    public int X { get; init; }
    public int Y { get; init; }
    public int BorderNorth { get; init; }
    public int BorderSouth { get; init; }
    public int BorderEast  { get; init; }
    public int BorderWest  { get; init; }
}

public sealed record UpdateZoneRequest
{
    public string? Label { get; init; }
    public int X { get; init; }
    public int Y { get; init; }
    public int BorderNorth { get; init; }
    public int BorderSouth { get; init; }
    public int BorderEast  { get; init; }
    public int BorderWest  { get; init; }
}

public sealed record AddEntityRequest
{
    public required string Name { get; init; }
    public required string CharacterId { get; init; }
    public int InitiativeScore { get; init; }
    public int ChakraMax { get; init; }
    public int FatePoints { get; init; }
    public int PhysicalStressBoxes { get; init; } = 3;
    public int MentalStressBoxes { get; init; } = 3;
    public string? ZoneId { get; init; }
    public List<string>? CharacterAspects { get; init; }
}

public sealed record AddFromCharacterRequest
{
    public required string CharacterId { get; init; }
    public required string ZoneId { get; init; }
}

public sealed record MoveEntityRequest
{
    public required string ZoneId { get; init; }

    /// <summary>GM override: ignore whose turn it is and the movement
    /// budget. The move costs nothing.</summary>
    public bool Force { get; init; }
}

public sealed record SpendActionRequest
{
    public ActionKind Kind { get; init; }

    /// <summary>Taken outside the entity's own turn (reflexive). Comes out
    /// of the same Standard / Supplemental pools.</summary>
    public bool Reflexive { get; init; }

    /// <summary>GM override: allow it outside the entity's turn without
    /// calling it reflexive.</summary>
    public bool Force { get; init; }
}

public sealed record AdjustActionRequest
{
    public ActionKind Kind { get; init; }
    public int Delta { get; init; }

    /// <summary>True = change the per-turn allowance; false = only what's
    /// left this round.</summary>
    public bool PerTurn { get; init; }
}

public sealed record MovementAdjustRequest
{
    public int Delta { get; init; }
}

public sealed record SetBorderRequest
{
    /// <summary>"N", "E", "S" or "W".</summary>
    public required string Direction { get; init; }
    public int Value { get; init; }
}

public sealed record AbilitySkill
{
    public required string Name { get; init; }
    public int Rank { get; init; }
    public string? Specialization { get; init; }
    public required string Category { get; init; }
    public List<string> Tags { get; init; } = new();
    public required AbilityProfile Profile { get; init; }
}

public sealed record AbilityJutsu
{
    public int JutsuId { get; init; }
    public required string Name { get; init; }
    public JutsuType Type { get; init; }
    public JutsuElement Element { get; init; }
    public int Level { get; init; }
    public List<string> Tags { get; init; } = new();
    /// <summary>Chakra cost at Effect 1 (see Profile.CpPerEffect for the rest).</summary>
    public int? ChakraCost { get; init; }
    /// <summary>True if the spec sheet has a Skill Bonus advantage — used to
    /// classify untagged jutsu as buffs.</summary>
    public bool HasSkillBonus { get; init; }
    public string? Description { get; init; }
    public required AbilityProfile Profile { get; init; }
}

/// <summary>Identifies one of an entity's skills ("skill" + Name) or jutsu
/// ("jutsu" + JutsuId).</summary>
public sealed record AbilityRef
{
    public required string Kind { get; init; }
    public string? Name { get; init; }
    public int? JutsuId { get; init; }
}

public sealed record AttackRequest
{
    public required AbilityRef Ability { get; init; }
    public required string TargetEntityId { get; init; }
    /// <summary>Maneuver (place an aspect) instead of an Attack (stress).</summary>
    public bool Maneuver { get; init; }
    /// <summary>Jutsu Effect to cast at (1..MaxEffect). Ignored for skills.</summary>
    public int Effect { get; init; } = 1;
    /// <summary>Target's defence. Null = undefended (attacker rolls vs TN 0).</summary>
    public AbilityRef? Defence { get; init; }
    /// <summary>Aspect invokes, consequence penalties, circumstance…</summary>
    public int AttackerModifier { get; init; }
    public int DefenderModifier { get; init; }
    /// <summary>Override the Weapon rating (e.g. a sword is Weapon:2).</summary>
    public int? Weapon { get; init; }
    /// <summary>Pull punches: inflict at most this much stress.</summary>
    public int? StressCap { get; init; }
    public string? AspectText { get; init; }
    public bool AspectFragile { get; init; }
    /// <summary>Taken outside the attacker's turn (same action pools).</summary>
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
    /// <summary>A source of the jutsu's element is nearby (Elemental
    /// Requirement; otherwise −10 strain at casting).</summary>
    public bool ElementSource { get; init; }
    /// <summary>The GM says a conditional attack bonus / malus applies.</summary>
    public bool Condition { get; init; }
    /// <summary>Movement "target" jutsu: where a hit pushes the target.</summary>
    public string? PushZoneId { get; init; }

    /// <summary>Aspects each side invokes on this roll (paid with a free
    /// tag if the roller holds one, otherwise a Fate Point).</summary>
    public List<InvokeRef>? AttackerInvokes { get; init; }
    public List<InvokeRef>? DefenderInvokes { get; init; }

    /// <summary>Ids of each side's consequences the GM rules hurt this roll
    /// (−½ / −1 / −2 × AB of the rank rolled; rules: Consequences and Injury).</summary>
    public List<string>? AttackerConsequences { get; init; }
    public List<string>? DefenderConsequences { get; init; }
}

/// <summary>One invoke: a board aspect / consequence by id, or one of the
/// roller's own sheet aspects by text. Set exactly one.</summary>
public sealed record InvokeRef
{
    public string? AspectId { get; init; }
    public string? SheetAspect { get; init; }
}

public sealed record RollDetail
{
    public required string Name { get; init; }
    public int Rank { get; init; }
    public int[] Dice { get; init; } = Array.Empty<int>();
    public int Modifier { get; init; }
    public int Total { get; init; }
    /// <summary>Invokes on this roll, e.g. "“Will of Fire” +3 (1 FP)".</summary>
    public List<string> Invokes { get; init; } = new();
    /// <summary>The buff that applied, e.g. "Flame Aura +4" (already in Modifier).</summary>
    public string? Buff { get; init; }
    /// <summary>Itemised total, e.g. "20 (Taijutsu) + 0 (dice 0 0 0 0) + 6 (2AB; Invokes) = 26".</summary>
    public string? Breakdown { get; init; }
}

public sealed record CastRequest
{
    public required int JutsuId { get; init; }
    public required string TargetEntityId { get; init; }
    public int Effect { get; init; } = 1;
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
    /// <summary>A source of the jutsu's element is nearby (Elemental
    /// Requirement; otherwise −10 strain at casting).</summary>
    public bool ElementSource { get; init; }
    /// <summary>Zone effect: the zones it covers (first one in range, the
    /// rest contiguous). Empty = the caster's zone.</summary>
    public List<string>? ZoneIds { get; init; }
    /// <summary>Movement "self" jutsu: where the user goes.</summary>
    public string? DestinationZoneId { get; init; }
    /// <summary>Allies in the caster's zone who also get a shared power-up aspect.</summary>
    public List<string>? AllyIds { get; init; }
}

public sealed record AreaTarget
{
    public required string EntityId { get; init; }
    /// <summary>Null = undefended (TN 0).</summary>
    public AbilityRef? Defence { get; init; }
    public int Modifier { get; init; }
    /// <summary>This target's consequences that hurt its defence roll.</summary>
    public List<string>? Consequences { get; init; }
}

public sealed record AreaAttackRequest
{
    public required AbilityRef Ability { get; init; }
    /// <summary>Zone hit (zone mode).</summary>
    public string? ZoneId { get; init; }
    /// <summary>Units caught; in melee mode the first is the main target.</summary>
    public List<AreaTarget>? Targets { get; init; }
    public bool Maneuver { get; init; }
    public int Effect { get; init; } = 1;
    public int AttackerModifier { get; init; }
    public List<InvokeRef>? AttackerInvokes { get; init; }
    public List<string>? AttackerConsequences { get; init; }
    public int? Weapon { get; init; }
    public int? StressCap { get; init; }
    public string? AspectText { get; init; }
    public bool AspectFragile { get; init; }
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
    /// <summary>A source of the jutsu's element is nearby (Elemental
    /// Requirement; otherwise −10 strain at casting).</summary>
    public bool ElementSource { get; init; }
    public bool Condition { get; init; }
}

public sealed record AreaTargetResult
{
    public required string TargetId { get; init; }
    public RollDetail? Defender { get; init; }
    public bool Hit { get; init; }
    public int Shifts { get; init; }
    public int StressToTarget { get; init; }
    public int? TargetBox { get; init; }
    public bool TargetOverflow { get; init; }
    public int ArmorBlocked { get; init; }
    public string? ArmorName { get; init; }
    public CombatAspect? Aspect { get; init; }
    public string Summary { get; init; } = "";
}

public sealed record AreaAttackResult
{
    public required string AttackerId { get; init; }
    public required string AbilityName { get; init; }
    public bool Maneuver { get; init; }
    public int? Effect { get; init; }
    public string? ZoneId { get; init; }
    public required RollDetail Attacker { get; init; }
    public int Weapon { get; init; }
    public StressTrackKind Track { get; init; }
    public int ChakraSpent { get; init; }
    public List<AreaTargetResult> Targets { get; init; } = new();
    public string Summary { get; init; } = "";
}

public sealed record SetBuffAltRequest
{
    public bool UseAlt { get; init; }
}

public sealed record AttackResult
{
    public required string AttackerId { get; init; }
    public required string TargetId { get; init; }
    public required string AbilityName { get; init; }
    public bool Maneuver { get; init; }
    public int? Effect { get; init; }
    public int Distance { get; init; }
    public required RollDetail Attacker { get; init; }
    /// <summary>Null when undefended (TN 0).</summary>
    public RollDetail? Defender { get; init; }
    public bool Hit { get; init; }
    public int Shifts { get; init; }
    public int Weapon { get; init; }
    public StressTrackKind Track { get; init; }
    public int ChakraSpent { get; init; }
    public int StressToTarget { get; init; }
    public int? TargetBox { get; init; }
    public bool TargetOverflow { get; init; }
    public int StressToAttacker { get; init; }
    public int? AttackerBox { get; init; }
    public bool AttackerOverflow { get; init; }
    public CombatAspect? Aspect { get; init; }
    /// <summary>Stress taken off by armor (target's on a hit, attacker's on a counter).</summary>
    public int ArmorBlocked { get; init; }
    public string? ArmorName { get; init; }
    /// <summary>The attack hit a barrier instead (I1): what happened to it.</summary>
    public string? Barrier { get; init; }
    /// <summary>Zone the target was pushed to (H1), if any.</summary>
    public string? PushedTo { get; init; }
    public string Summary { get; init; } = "";
}

public sealed record ConstructDamageRequest
{
    public int Amount { get; init; }
}

public sealed record ConsequenceInput
{
    public ConsequenceSeverity Severity { get; init; }
    public string Text { get; init; } = "";
}

public sealed record AbsorbRequest
{
    public required string PendingId { get; init; }
    public List<ConsequenceInput>? Consequences { get; init; }
    public bool TakeOut { get; init; }
}

public sealed record MeleePairRequest
{
    public required string EntityIdA { get; init; }
    public required string EntityIdB { get; init; }
}

public sealed record AddAspectRequest
{
    public required string Text { get; init; }
    public bool IsFragile { get; init; }

    /// <summary>
    /// Initial per-character tag pool. Key = entity id, value = number of
    /// free tags granted to that character. Typically just one entry for
    /// the creator: { "entity-alice": 1 }. Omit or send empty to create
    /// an aspect with no free tags (GM-placed scene aspects, etc.).
    /// </summary>
    public Dictionary<string, int>? Tags { get; init; }

    /// <summary>Maximum times this aspect can be tagged on a single roll.</summary>
    public int MultiTaggable { get; init; } = 1;

    public string? CreatedByCharacterId { get; init; }
}

public sealed record UseTagRequest
{
    /// <summary>Entity id of the character spending the tag.</summary>
    public required string CharacterId { get; init; }
}

public sealed record GrantTagRequest
{
    /// <summary>Entity id of the character receiving the tag.</summary>
    public required string CharacterId { get; init; }

    /// <summary>Number of tags to add. Defaults to 1.</summary>
    public int Count { get; init; } = 1;
}

// ── End-of-fight summary shapes (mirrored in features/combat/lib/types.ts) ─────────────────

public sealed record CombatSummarySkill(string Name, int Rank);

public sealed record CombatSummaryConsequence(string Severity, string Track, string Text);

public sealed record CombatSummaryEntity
{
    public required string Id { get; init; }
    public required string CharacterId { get; init; }
    public required string Name { get; init; }
    public bool IsYours { get; init; }
    public bool IsTakenOut { get; init; }
    public required bool[] PhysicalStress { get; init; }
    public required bool[] MentalStress { get; init; }
    public int PendingStress { get; init; }
    public required List<CombatSummaryConsequence> Consequences { get; init; }
    public int ChakraCurrent { get; init; }
    public int ChakraMax { get; init; }
    public int FatePoints { get; init; }
    public required List<CombatSummarySkill> Skills { get; init; }
}
