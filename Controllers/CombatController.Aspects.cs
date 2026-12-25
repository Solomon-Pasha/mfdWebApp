// ---------------------------------------------------------------------------
// CombatController.Aspects.cs
// Aspects on the scene, zones and units, their free tags, and invoking them
// on a roll (rules: Aspects; Fate Points; Using Aspects in Combat).
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    // ── Adding and removing ───────────────────────────────────────────────────────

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

    // ── Tags ──────────────────────────────────────────────────────────────────────

    /// <summary>
    /// PATCH /api/combat/{id}/aspects/{aspectId}/tag
    /// Spends one free tag from a specific character's pool on this aspect.
    /// Returns 409 if that character has no free tags (must spend a FP).
    /// Returns 404 if the character isn't in this session.
    /// </summary>
    /// <summary>Takes an aspect off wherever it sits: scene, a zone or a unit.</summary>
    private static void RemoveAspectEverywhere(CombatSession s, string aspectId)
    {
        s.SceneAspects.RemoveAll(a => a.Id == aspectId);
        foreach (var z in s.Zones) z.ZoneAspects.RemoveAll(a => a.Id == aspectId);
        foreach (var e in s.Entities.Values) e.TemporaryAspects.RemoveAll(a => a.Id == aspectId);
    }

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
        if (aspect.SingleUseTag) RemoveAspectEverywhere(s, aspect.Id);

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

    // ── Invokes ───────────────────────────────────────────────────────────────────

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
            bool singleUse = FindAspectAnywhere(s, r.AspectId!)?.SingleUseTag == true;
            bool stress = target.StressAtMax && used == target.MaxPerRoll && target.MaxPerRoll >= 4;
            plans.Add(new PlannedInvoke(target.Text, bonus, free, () =>
            {
                if (free)
                {
                    var left = tags.GetValueOrDefault(roller.Id) - 1;
                    if (left > 0) tags[roller.Id] = left; else tags.Remove(roller.Id);
                    if (singleUse) RemoveAspectEverywhere(s, r.AspectId!);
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
}
