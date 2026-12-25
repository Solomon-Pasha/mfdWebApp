// ---------------------------------------------------------------------------
// CombatController.cs
// REST API for the in-memory combat simulator. The class is split over the
// files below by topic; this one has the sessions and the lookups they all use.
// Rolls, stress and armor are in CombatController.Rolls.cs, request and result
// shapes in CombatDtos.cs.
//
// CombatController.cs — sessions
//   GET    /api/combat                          — list active sessions
//   POST   /api/combat                          — create session
//   GET    /api/combat/{id}                     — get full session state
//   DELETE /api/combat/{id}                     — end and remove session
//
// CombatController.Setup.cs — zones and units
//   POST   /api/combat/{id}/zones               — add a zone
//   PUT    /api/combat/{id}/zones/{zoneId}      — update zone (label, borders)
//   PUT    /api/combat/{id}/zones/{zoneId}/border — set one border (mirrored to neighbour)
//   DELETE /api/combat/{id}/zones/{zoneId}      — remove zone
//   POST   /api/combat/{id}/entities            — add entity (raw values) to session
//   POST   /api/combat/{id}/entities/from-character — add a saved character
//                                                  (stats read from its sheet)
//   DELETE /api/combat/{id}/entities/{entityId} — remove entity
//
// CombatController.Turns.cs — rounds, actions, movement, melee pairs
//   POST   /api/combat/{id}/start               — lock initiative order, begin
//                                                  (optional body: an ambush, CombatController.Ambush.cs)
//   POST   /api/combat/{id}/next-turn           — advance to next entity's turn
//   POST   /api/combat/{id}/end-round           — end current round (zone hazards resolve, then
//                                                  fragile aspects clear, melee resets, expiry)
//   POST   /api/combat/{id}/entities/{entityId}/actions/spend  — spend a Standard / Supplemental (reflexive = off-turn)
//   POST   /api/combat/{id}/entities/{entityId}/actions/adjust — GM ± an action pool (this round or per turn)
//   POST   /api/combat/{id}/entities/{entityId}/full-defense — Full Defense for the round
//   POST   /api/combat/{id}/entities/{entityId}/move — move entity to a zone
//                                                  (costs 1 + Border per zone crossed)
//   POST   /api/combat/{id}/entities/{entityId}/sprint     — spend a Standard: +1 + Athletics SDC shifts
//   POST   /api/combat/{id}/entities/{entityId}/quick-step — spend a Supplemental: +1 shift
//   POST   /api/combat/{id}/entities/{entityId}/movement-adjust — GM ± shifts
//   POST   /api/combat/{id}/melee               — declare melee pair
//   DELETE /api/combat/{id}/melee               — break melee pair
//
// CombatController.Abilities.cs — what a unit can use
//   GET    /api/combat/{id}/entities/{entityId}/abilities  — skills + jutsu with combat profiles
//
// CombatController.Attacks.cs — attacks and their consequences
//   POST   /api/combat/{id}/entities/{entityId}/attack     — attack / maneuver roll vs another unit
//                                                  (with aspect invokes for either side)
//   POST   /api/combat/{id}/entities/{entityId}/area-attack — area attack / maneuver: one roll,
//                                                  every target defends on its own
//   POST   /api/combat/{id}/entities/{entityId}/absorb     — take consequences for overflowing stress
//
// CombatController.Casting.cs — jutsu effects on units
//   POST   /api/combat/{id}/entities/{entityId}/cast   — cast a jutsu's effects (buffs, debuffs,
//                                                  power-up aspect, armor, initiative) on units;
//                                                  zone effects on picked zones (ZoneIds), barriers
//                                                  round the target, movement to DestinationZoneId;
//                                                  allowed before combat starts (no action)
//   PATCH  /api/combat/{id}/entities/{entityId}/buffs/{buffId} — switch a buff to its alt value
//   DELETE /api/combat/{id}/entities/{entityId}/buffs/{buffId} — dispel / end a buff
//   DELETE /api/combat/{id}/entities/{entityId}/armors/{armorId} — end jutsu armor
//   POST   /api/combat/{id}/entities/{entityId}/dispel/{jutsuId} — the caster ends one of its jutsu
//                                                  everywhere (buffs, armor, aspects, zone effects,
//                                                  constructs); free, any time
//
// CombatController.ZoneEffects.cs — jutsu effects on the board
//   DELETE /api/combat/{id}/zone-effects/{effectId}          — end a zone effect (GM / dispelled)
//   DELETE /api/combat/{id}/constructs/{constructId}         — break / dismiss a construct
//   POST   /api/combat/{id}/constructs/{constructId}/damage  — GM: stress on a barrier
//
// CombatController.Objects.cs — scene objects (rules: Attacking Objects)
//   POST   /api/combat/{id}/objects                          — GM places an object in a zone
//   POST   /api/combat/{id}/entities/{entityId}/attack-object — attack an object (TN = Durability)
//
// CombatController.Healing.cs — Rapid Rejuvenation (rules: known-jutsu.md)
//   POST   /api/combat/{id}/entities/{entityId}/rejuvenate — Medical Ninjutsu heal of an ally's
//                                                  physical stress (Standard; the ally's Standard too
//                                                  if its turn is yet to come)
//
// CombatController.Kamui.cs — Kamui "Bend Space" (known-stunts.md → Kamui)
//   POST   /api/combat/{id}/entities/{entityId}/kamui/open   — free: 25 CP, 1 physical stress, 3 uses
//                                                  until the user's next turn (reflexive off-turn)
//   POST   /api/combat/{id}/entities/{entityId}/kamui/bend   — one use: ±1 on one edge next to the user
//   POST   /api/combat/{id}/entities/{entityId}/kamui/cancel — free: undo the changes on one edge

// CombatController.Aspects.cs — aspects, tags and invokes
//   POST   /api/combat/{id}/aspects/scene       — add scene aspect
//   DELETE /api/combat/{id}/aspects/scene/{aspectId}
//   POST   /api/combat/{id}/zones/{zoneId}/aspects     — add zone aspect
//   DELETE /api/combat/{id}/zones/{zoneId}/aspects/{aspectId}
//   POST   /api/combat/{id}/entities/{entityId}/aspects — add entity aspect
//   DELETE /api/combat/{id}/entities/{entityId}/aspects/{aspectId}
//   PATCH  /api/combat/{id}/aspects/{aspectId}/tag     — use a free tag on an aspect
//   POST   /api/combat/{id}/aspects/{aspectId}/grant-tag — give an entity free tags on an aspect
//
// CombatController.Results.cs — ending a fight
//   POST   /api/combat/{id}/end                 — end the fight (results not committed)
//   GET    /api/combat/{id}/summary             — end-of-fight stats per combatant,
//                                                  flagged by whether you own the sheet
//   GET    /api/combat/{id}/log                 — download the combat log as a .txt file
//   POST   /api/combat/{id}/commit              — write a canonical fight's results to the sheets
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using System.Diagnostics.CodeAnalysis;
using FatedToDie.Combat;
using FatedToDie.Data;
using FatedToDie.Middleware;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/combat")]
[ServiceFilter(typeof(RequireAuthFilter))]
public sealed partial class CombatController : ControllerBase
{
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

    // ── Session CRUD ──────────────────────────────────────────────────────────────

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
}
