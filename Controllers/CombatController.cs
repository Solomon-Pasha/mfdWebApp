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
//   POST   /api/combat/{id}/entities/{entityId}/absorb     — take consequences for overflowing stress
//   POST   /api/combat/{id}/entities/{entityId}/full-defense — Full Defense for the round
//
//   POST   /api/combat/{id}/start               — lock initiative order, begin
//   POST   /api/combat/{id}/next-turn           — advance to next entity's turn
//   POST   /api/combat/{id}/end-round           — end current round (clear fragile aspects, reset melee)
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
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using FatedToDie.Combat;
using FatedToDie.Data;
using FatedToDie.Middleware;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/combat")]
[ServiceFilter(typeof(RequireAuthFilter))]
public sealed class CombatController : ControllerBase
{
    private readonly CombatSessionStore _store;
    private readonly FatedToDieDbContext _db;

    public CombatController(CombatSessionStore store, FatedToDieDbContext db)
    {
        _store = store;
        _db = db;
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
        var s = _store.Get(id);
        return s is null ? NotFound(new { message = $"No session '{id}'." }) : Ok(s);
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        var zone = s.Zones.FirstOrDefault(z => z.Id == zoneId);
        if (zone is null) return NotFound(new { message = $"No zone '{zoneId}'." });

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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        var zone = s.Zones.FirstOrDefault(z => z.Id == zoneId);
        if (zone is null) return NotFound(new { message = $"No zone '{zoneId}'." });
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        var zone = s.Zones.FirstOrDefault(z => z.Id == zoneId);
        if (zone is null) return NotFound();
        if (zone.EntityIds.Count > 0)
            return Conflict(new { message = "Cannot remove a zone that contains entities. Move them first." });
        s.Zones.Remove(zone);
        return NoContent();
    }

    // ── Entities ─────────────────────────────────────────────────────────────

    [HttpPost("{id}/entities")]
    public IActionResult AddEntity(string id, [FromBody] AddEntityRequest req)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (string.IsNullOrWhiteSpace(req.Name))
            return BadRequest(new { message = "Entity name is required." });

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
    /// </summary>
    [HttpPost("{id}/entities/from-character")]
    public async Task<IActionResult> AddFromCharacter(
        string id, [FromBody] AddFromCharacterRequest req, CancellationToken ct)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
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
            ChakraCurrent     = sheet.Chakra?.CurrentChakra ?? 0,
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
    }

    private static object ZoneFullMessage(CombatZone zone) => new
    {
        message = $"{zone.Label} is full — a zone can hold at most " +
                  $"{CombatSession.MaxEntitiesPerZone} units.",
    };

    [HttpDelete("{id}/entities/{entityId}")]
    public IActionResult RemoveEntity(string id, string entityId)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.Remove(entityId))
            return NotFound(new { message = $"No entity '{entityId}'." });

        // Remove from whatever zone they're in
        foreach (var zone in s.Zones)
            zone.EntityIds.Remove(entityId);

        // Remove from melee pairs
        s.MeleePairs.RemoveAll(p => p.EntityIdA == entityId || p.EntityIdB == entityId);

        // Remove from the turn order
        s.RemoveFromInitiative(entityId);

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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var entity))
            return NotFound(new { message = $"No entity '{entityId}'." });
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

        // Remove from current zone
        foreach (var zone in s.Zones)
            zone.EntityIds.Remove(entityId);

        // Moving out of a zone breaks melee pairs — moving away resets melee
        s.MeleePairs.RemoveAll(p => p.EntityIdA == entityId || p.EntityIdB == entityId);

        target.EntityIds.Add(entityId);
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });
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
    public IActionResult Sprint(string id, string entityId)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });
        if (Spend(s, e, ActionKind.Standard) is { } refusal) return refusal;

        var dice = Enumerable.Range(0, 4).Select(_ => (Random.Shared.Next(3) - 1) * 3).ToArray();
        var modifier = -3 * e.QuickSteps;
        var total = e.AthleticsTiebreak + dice.Sum() + modifier; // vs TN 0
        var sdc = (int)Math.Floor(total / 10.0);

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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });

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

        var skills = skillRows
            .OrderByDescending(cs => cs.Rank).ThenBy(cs => cs.Skill.Name)
            .Select(cs =>
            {
                var tags = CombatProfiles.ParseStrings(cs.Skill.TagsJson);
                return new AbilitySkill
                {
                    Name           = cs.Skill.Name,
                    Rank           = cs.Rank,
                    Specialization = cs.Specialization,
                    Category       = cs.Skill.Category,
                    Tags           = tags,
                    Profile        = CombatProfiles.ForSkill(cs.Skill.Name, cs.Rank, tags),
                };
            })
            .ToList();

        var jutsu = jutsuRows
            .OrderBy(cj => cj.Jutsu.Name)
            .Select(cj =>
            {
                var profile = CombatProfiles.ForJutsu(cj.Jutsu, cj.Level);
                return new AbilityJutsu
                {
                    JutsuId       = cj.JutsuId,
                    Name          = cj.Jutsu.Name,
                    Type          = cj.Jutsu.Type,
                    Element       = cj.Jutsu.Element,
                    Level         = cj.Level,
                    Tags          = CombatProfiles.ParseStrings(cj.Jutsu.TagsJson),
                    ChakraCost    = profile.CpPerEffect.Length > 0 ? profile.CpAt(1) : null,
                    HasSkillBonus = cj.Jutsu.FeaturesJson?.Contains("Skill Bonus", StringComparison.OrdinalIgnoreCase) ?? false,
                    Description   = cj.Jutsu.Description,
                    Profile       = profile,
                };
            })
            .ToList();

        return new AbilitySet(skills, jutsu);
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var attacker))
            return NotFound(new { message = $"No entity '{entityId}'." });
        if (!s.Entities.TryGetValue(req.TargetEntityId, out var target))
            return NotFound(new { message = $"No entity '{req.TargetEntityId}'." });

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
        var effect = ability.Kind == "jutsu" ? Math.Clamp(req.Effect, 1, ability.MaxEffect) : 1;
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

        // Defence (tag check)
        bool sameZone = fromZone.Id == toZone.Id;
        AbilityProfile? defence = null;
        bool meleeExchange = false;
        if (req.Defence is not null)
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
        int attackCp  = ability.Kind == "jutsu" ? ability.CpAt(effect) : 0;
        int defenceCp = defence?.Kind == "jutsu" ? defence.CpAt(1) : 0;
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
        var attackerInvokes = PlanInvokes(s, attacker, req.AttackerInvokes, ability.Rank, out var aInvokeRefusal);
        if (aInvokeRefusal is not null) return aInvokeRefusal;
        var defenderInvokes = PlanInvokes(s, target, req.DefenderInvokes, defence?.Rank ?? 0, out var dInvokeRefusal);
        if (dInvokeRefusal is not null) return dInvokeRefusal;

        // Action (last check — spending it changes state)
        if (Spend(s, attacker, ability.Action, req.Reflexive || req.Force) is { } actionRefusal)
            return actionRefusal;

        attacker.ChakraCurrent -= attackCp;
        target.ChakraCurrent   -= defenceCp;
        foreach (var inv in attackerInvokes) inv.Apply();
        foreach (var inv in defenderInvokes) inv.Apply();
        int aInvokeBonus = attackerInvokes.Sum(i => i.Bonus);
        int dInvokeBonus = defenderInvokes.Sum(i => i.Bonus);

        // Rolls
        var aDice = RollFudge();
        int aTotal = ability.Rank + aDice.Sum() + req.AttackerModifier + aInvokeBonus;

        int[] dDice = Array.Empty<int>();
        int fullDefenseBonus = 0;
        int dTotal;
        if (defence is null)
        {
            dTotal = 0; // undefended: TN 0
        }
        else
        {
            dDice = RollFudge();
            if (target.IsFullDefense) fullDefenseBonus = CombatProfiles.Ab(defence.Rank);
            dTotal = defence.Rank + dDice.Sum() + req.DefenderModifier + fullDefenseBonus + dInvokeBonus;
        }

        int diff   = aTotal - dTotal;
        bool hit   = diff >= 0;
        int shifts = CombatProfiles.Shifts(diff);
        var track  = CombatProfiles.TrackFor(ability.AttackKinds);

        // Weapon: jutsu Effect counts as a Weapon rating, plus any Weapons row
        int weapon = req.Weapon ?? (ability.Weapon + (ability.Kind == "jutsu" && !req.Maneuver ? effect : 0));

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
                Modifier = req.AttackerModifier + aInvokeBonus, Total = aTotal,
                Invokes = attackerInvokes.Select(i => i.Describe()).ToList(),
            },
            Defender = defence is null ? null : new RollDetail
            {
                Name = defence.Name, Rank = defence.Rank, Dice = dDice,
                Modifier = req.DefenderModifier + fullDefenseBonus + dInvokeBonus, Total = dTotal,
                Invokes = defenderInvokes.Select(i => i.Describe()).ToList(),
            },
            Hit = hit,
            Shifts = shifts,
            Weapon = weapon,
            Track = track,
            ChakraSpent = attackCp,
        };

        string summary;
        if (req.Maneuver)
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
                };
                target.TemporaryAspects.Add(aspect);
                result = result with { Aspect = aspect };
                summary = $"{target.Name} gains “{text}” ({tags} tag{(tags == 1 ? "" : "s")} for {attacker.Name}).";
            }
            else summary = $"{target.Name} resists.";
        }
        else if (hit)
        {
            int stress = shifts + weapon;
            if (req.StressCap is int cap && cap >= 0) stress = Math.Min(stress, cap); // pulled punches
            var box = target.TakeStress(track, stress, attacker.Id);
            result = result with { StressToTarget = stress, TargetBox = box, TargetOverflow = box is null };
            summary = box is null
                ? $"{target.Name} takes {stress} {track.ToString().ToLower()} stress — more than the track holds; consequences needed."
                : stress == 0 ? $"{target.Name} takes no stress." : $"{target.Name} takes {stress} {track.ToString().ToLower()} stress (box {box}).";
        }
        else if (meleeExchange && !ability.NoCounter && !target.IsFullDefense)
        {
            // Counterattack: losing attacker takes the shifts (rules: Melee Attacks)
            var box = attacker.TakeStress(StressTrackKind.Physical, shifts, target.Id);
            result = result with { StressToAttacker = shifts, AttackerBox = box, AttackerOverflow = box is null };
            summary = $"Countered — {attacker.Name} takes {shifts} physical stress" +
                      (box is null ? ", more than the track holds; consequences needed." : $" (box {box}).");
        }
        else summary = $"{target.Name} avoids it.";

        // Melee-range attacks (and melee exchanges) engage the pair in melee
        if (!isSelf && (range == -1 || meleeExchange) && !s.AreInMelee(attacker.Id, target.Id))
            s.MeleePairs.Add(new MeleePair { EntityIdA = attacker.Id, EntityIdB = target.Id, DeclaredOnRound = s.Round });

        var verb = req.Maneuver ? "maneuvers against" : "attacks";
        var defText = defence is null ? "undefended (TN 0)" : $"{defence.Name} {dTotal}";
        var line = $"{attacker.Name} {verb} {target.Name} with {ability.Name}" +
                   (result.Effect is int ef ? $" (Effect {ef}, {attackCp} CP)" : "") +
                   $": {aTotal} vs {defText} → {(hit ? "hit" : "miss")}, {shifts} shift{(shifts == 1 ? "" : "s")}. {summary}";
        if (attackerInvokes.Count > 0)
            line += $" {attacker.Name} invoked {string.Join(", ", attackerInvokes.Select(i => i.Describe()))}.";
        if (defenderInvokes.Count > 0)
            line += $" {target.Name} invoked {string.Join(", ", defenderInvokes.Select(i => i.Describe()))}.";
        s.AddLog(line);
        result = result with { Summary = line };

        return Ok(new { result, attacker, target });
    }

    /// <summary>One invoke that has passed the checks, ready to pay for.</summary>
    private sealed record PlannedInvoke(string Text, int Bonus, bool Free, Action Apply)
    {
        public string Describe() => $"“{Text}” +{Bonus} ({(Free ? "free tag" : "1 FP")})";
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
    /// Returns 409 (reason "invoke" / "fate") through <paramref name="refusal"/>.
    /// </summary>
    private List<PlannedInvoke> PlanInvokes(
        CombatSession s, CombatEntity roller, List<InvokeRef>? refs, int rank, out IActionResult? refusal)
    {
        refusal = null;
        var plans = new List<PlannedInvoke>();
        if (refs is null || refs.Count == 0) return plans;

        int bonus = CombatProfiles.Ab(rank);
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
            plans.Add(new PlannedInvoke(target.Text, bonus, free, () =>
            {
                if (free)
                {
                    var left = tags.GetValueOrDefault(roller.Id) - 1;
                    if (left > 0) tags[roller.Id] = left; else tags.Remove(roller.Id);
                }
                else roller.FatePoints--;
            }));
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
    private static (string Text, Dictionary<string, int> Tags, int MaxPerRoll)? FindInvocable(CombatSession s, string aspectId)
    {
        if (FindAspectAnywhere(s, aspectId) is { } aspect)
            return (aspect.Text, aspect.Tags, Math.Max(1, aspect.MultiTaggable));
        foreach (var e in s.Entities.Values)
            if (e.Consequences.FirstOrDefault(c => c.Id == aspectId) is { } c)
                return (c.Text, c.Tags, 1);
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var e))
            return NotFound(new { message = $"No entity '{entityId}'." });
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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (s.Phase != CombatPhase.Setup)
            return BadRequest(new { message = "Session has already started." });
        if (!s.Entities.Any())
            return BadRequest(new { message = "Cannot start with no entities." });

        // Rules: highest Alertness first, ties broken by Athletics. Any
        // remaining tie keeps insertion order (QM's call).
        s.InitiativeOrder = s.Entities.Values
            .OrderByDescending(e => e.InitiativeScore)
            .ThenByDescending(e => e.AthleticsTiebreak)
            .Select(e => new InitiativeEntry
            {
                EntityId          = e.Id,
                Name              = e.Name,
                Score             = e.InitiativeScore,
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
    public IActionResult NextTurn(string id)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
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
    public IActionResult EndRound(string id)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (s.Phase != CombatPhase.Active)
            return BadRequest(new { message = "Session is not active." });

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
        var s = _store.Get(id);
        if (s is null) return NotFound();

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
        var s = _store.Get(id);
        if (s is null) return NotFound();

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
        var s = _store.Get(id);
        if (s is null) return NotFound();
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
        var s = _store.Get(id);
        if (s is null) return NotFound(new { message = $"No session '{id}'." });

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
        var s = _store.Get(id);
        if (s is null) return NotFound(new { message = $"No session '{id}'." });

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
            sb.AppendLine($"[{entry.At:HH:mm:ss}] {entry.Text}");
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
    /// What does NOT get written back:
    ///   - Temporary aspects (they are by nature transient)
    ///   - Initiative score (derived from Alertness; doesn't change)
    ///   - Zone position (meaningless outside this session)
    /// </summary>
    [HttpPost("{id}/commit")]
    public async Task<IActionResult> CommitResults(string id, CancellationToken ct)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();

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
        var s = _store.Get(id);
        if (s is null) return NotFound();
        var aspect = BuildAspect(req, s.Round);
        s.SceneAspects.Add(aspect);
        return Ok(aspect);
    }

    [HttpDelete("{id}/aspects/scene/{aspectId}")]
    public IActionResult RemoveSceneAspect(string id, string aspectId)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        var removed = s.SceneAspects.RemoveAll(a => a.Id == aspectId);
        return removed > 0 ? NoContent() : NotFound();
    }

    [HttpPost("{id}/zones/{zoneId}/aspects")]
    public IActionResult AddZoneAspect(string id, string zoneId, [FromBody] AddAspectRequest req)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        var zone = s.Zones.FirstOrDefault(z => z.Id == zoneId);
        if (zone is null) return NotFound(new { message = $"No zone '{zoneId}'." });
        var aspect = BuildAspect(req, s.Round);
        zone.ZoneAspects.Add(aspect);
        return Ok(aspect);
    }

    [HttpDelete("{id}/zones/{zoneId}/aspects/{aspectId}")]
    public IActionResult RemoveZoneAspect(string id, string zoneId, string aspectId)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        var zone = s.Zones.FirstOrDefault(z => z.Id == zoneId);
        if (zone is null) return NotFound();
        var removed = zone.ZoneAspects.RemoveAll(a => a.Id == aspectId);
        return removed > 0 ? NoContent() : NotFound();
    }

    [HttpPost("{id}/entities/{entityId}/aspects")]
    public IActionResult AddEntityAspect(string id, string entityId, [FromBody] AddAspectRequest req)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var entity))
            return NotFound(new { message = $"No entity '{entityId}'." });
        var aspect = BuildAspect(req, s.Round);
        entity.TemporaryAspects.Add(aspect);
        return Ok(aspect);
    }

    [HttpDelete("{id}/entities/{entityId}/aspects/{aspectId}")]
    public IActionResult RemoveEntityAspect(string id, string entityId, string aspectId)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.TryGetValue(entityId, out var entity)) return NotFound();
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
        var s = _store.Get(id);
        if (s is null) return NotFound();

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
        var s = _store.Get(id);
        if (s is null) return NotFound();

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

    /// <summary>Aspects each side invokes on this roll (paid with a free
    /// tag if the roller holds one, otherwise a Fate Point).</summary>
    public List<InvokeRef>? AttackerInvokes { get; init; }
    public List<InvokeRef>? DefenderInvokes { get; init; }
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
    public string Summary { get; init; } = "";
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

// ── End-of-fight summary shapes (mirrored in combat/types.ts) ─────────────────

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
