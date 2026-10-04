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
//   DELETE /api/combat/{id}/zones/{zoneId}      — remove zone
//
//   POST   /api/combat/{id}/entities            — add entity (character) to session
//   DELETE /api/combat/{id}/entities/{entityId} — remove entity
//   POST   /api/combat/{id}/entities/{entityId}/move — move entity to a zone
//
//   POST   /api/combat/{id}/start               — lock initiative order, begin
//   POST   /api/combat/{id}/next-turn           — advance to next entity's turn
//   POST   /api/combat/{id}/end-round           — end current round (clear fragile aspects, reset melee)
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

        // Each stress track length is set by the Physique/Resolve rank at
        // combat start. The request supplies these directly; the frontend
        // reads them from the character sheet.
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

        s.Entities[entity.Id] = entity;

        // Optionally place directly into a zone
        if (!string.IsNullOrWhiteSpace(req.ZoneId))
        {
            var zone = s.Zones.FirstOrDefault(z => z.Id == req.ZoneId);
            if (zone is not null)
                zone.EntityIds.Add(entity.Id);
        }

        return Ok(entity);
    }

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

        return NoContent();
    }

    [HttpPost("{id}/entities/{entityId}/move")]
    public IActionResult MoveEntity(string id, string entityId, [FromBody] MoveEntityRequest req)
    {
        var s = _store.Get(id);
        if (s is null) return NotFound();
        if (!s.Entities.ContainsKey(entityId))
            return NotFound(new { message = $"No entity '{entityId}'." });

        var target = s.Zones.FirstOrDefault(z => z.Id == req.ZoneId);
        if (target is null)
            return NotFound(new { message = $"No zone '{req.ZoneId}'." });

        // Remove from current zone
        foreach (var zone in s.Zones)
            zone.EntityIds.Remove(entityId);

        // Moving out of a zone breaks melee pairs — moving away resets melee
        s.MeleePairs.RemoveAll(p => p.EntityIdA == entityId || p.EntityIdB == entityId);

        target.EntityIds.Add(entityId);
        return Ok(new { entityId, zoneId = req.ZoneId });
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

        s.InitiativeOrder = s.Entities.Values
            .OrderByDescending(e => e.InitiativeScore)
            .ThenByDescending(e => e.InitiativeScore) // Athletics not tracked separately yet
            .Select(e => new InitiativeEntry
            {
                EntityId = e.Id,
                Name     = e.Name,
                Score    = e.InitiativeScore,
            })
            .ToList();

        s.Phase = CombatPhase.Active;
        s.CurrentInitiativeIndex = 0;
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

        // If everyone has acted, end the round automatically
        if (s.CurrentInitiativeIndex >= s.InitiativeOrder.Count)
        {
            s.EndRound();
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
        s.Phase = CombatPhase.Ended;
        return Ok(new
        {
            s.Id, s.Phase, s.Round, s.IsCanonical, s.ResultsCommitted,
            message = s.IsCanonical
                ? "Combat ended. Call POST /commit to apply results to character sheets."
                : "Combat ended. This was a theoretical session — results will not be applied.",
        });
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

public sealed record MoveEntityRequest
{
    public required string ZoneId { get; init; }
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
