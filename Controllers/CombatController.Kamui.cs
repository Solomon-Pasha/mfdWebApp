// ---------------------------------------------------------------------------
// CombatController.Kamui.cs
// Kamui "Bend Space" (.claude/docs/known-stunts.md → Kamui; the stunt action
// is Data/Seeders/StuntActionSeeder.cs, effects.bendSpace).
//   open   — free action (on the user's turn, or reflexive off-turn): 25 CP and
//            1 physical stress for 3 uses, until the start of the user's next
//            turn. Stress that doesn't fit on the track is ignored (no
//            Consequence, no pending stress) and counted for the GM.
//   bend   — one use: ±1 on one edge between two adjacent zones, where one of
//            the two is the user's zone or next to it (distance ≤ 1). Applies
//            to everyone and stays for the fight. Effective border can't go
//            below −1; a wall (base −1) can't be changed.
//   cancel — free: removes the changes on one edge (the user's own, or any
//            with Force for the GM). No CP, stress or use.
// The change is stored as KamuiEdge entries on the session and mirrored onto
// both zones' Adjust sides (CombatSession.RefreshKamui); effective border =
// max(−1, base + adjustment), applied after zone effects. Walls and merges
// stay different answers everywhere (see CombatModels.EdgeState / EdgeCost).
// Refusals are 409 { reason, message }; nothing is spent on a refusal.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    /// <summary>POST /api/combat/{id}/entities/{entityId}/kamui/open</summary>
    [HttpPost("{id}/entities/{entityId}/kamui/open")]
    public async Task<IActionResult> KamuiOpen(string id, string entityId, [FromBody] KamuiOpenRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var user, out missing)) return missing;
        if (s.Phase == CombatPhase.Ended)
            return Conflict(new { reason = "phase", message = "This combat has ended." });
        // Free action: on the user's turn, or off-turn when reflexive (GM Force allows it too)
        if (CheckCanAct(s, user, offTurnAllowed: req.Reflexive || req.Force) is { } turnRefusal) return turnRefusal;

        var set = await LoadAbilities(user, ct);
        var jutsu = set.Find(req.Ability);
        if (jutsu is null)
            return NotFound(new { message = $"{user.Name} doesn't know that stunt action." });
        if (jutsu.Effects?.BendSpace is not { } rule)
            return Conflict(new { reason = "ability", message = $"{jutsu.Name} isn't a Kamui bend-space action." });
        if (user.KamuiUses > 0)
            return Conflict(new { reason = "open", message = $"{user.Name}'s Kamui is already open ({user.KamuiUses} use{(user.KamuiUses == 1 ? "" : "s")} left)." });

        int cp = jutsu.CpAt(1);
        if (cp > user.ChakraCurrent)
            return Conflict(new { reason = "chakra", message = $"{jutsu.Name} costs {cp} CP; {user.Name} has {user.ChakraCurrent}." });

        // The opening's 1 stress: it goes on the track if it fits, else it is ignored
        // (no Consequence, no pending stress), and the GM applies the −1 later.
        user.ChakraCurrent -= cp;
        bool fits = user.PhysicalStress.TryAbsorb(1) is not null;
        if (fits) user.KamuiBacklash++;
        else user.KamuiIgnored++;
        user.KamuiUses = rule.Uses;

        s.AddLog(fits
            ? $"{user.Name} opens Kamui: {cp} CP and 1 physical stress (backlash), {rule.Uses} uses until the start of their next turn."
            : $"{user.Name} opens Kamui: {cp} CP; the 1 backlash stress doesn't fit on the track and is ignored (GM: permanent −1 after recovery). {rule.Uses} uses until the start of their next turn.");
        return Ok(new { user, uses = user.KamuiUses, cp, backlash = user.KamuiBacklash, ignored = user.KamuiIgnored });
    }

    /// <summary>POST /api/combat/{id}/entities/{entityId}/kamui/bend — one use on an edge.</summary>
    [HttpPost("{id}/entities/{entityId}/kamui/bend")]
    public IActionResult KamuiBend(string id, string entityId, [FromBody] KamuiBendRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var user, out missing)) return missing;
        if (s.Phase != CombatPhase.Active)
            return Conflict(new { reason = "phase", message = "Start the combat before bending space." });
        if (user.IsTakenOut)
            return Conflict(new { reason = "out", message = $"{user.Name} has been taken out." });
        if (user.KamuiUses <= 0)
            return Conflict(new { reason = "kamui-closed", message = $"{user.Name}'s Kamui isn't open." });
        if (req.Delta is not (1 or -1))
            return BadRequest(new { message = "Delta must be +1 (stretch) or -1 (compress)." });
        if (!FindZone(s, req.ZoneAId, out var a, out missing)) return missing;
        if (!FindZone(s, req.ZoneBId, out var b, out missing)) return missing;
        if (a.Id == b.Id)
            return BadRequest(new { message = "Pick two different zones." });

        var userZone = s.ZoneOf(user.Id);
        if (userZone is null)
            return BadRequest(new { message = $"{user.Name} must be on the board." });
        var edge = CombatSession.EdgeState(a, b);
        if (!edge.Adjacent)
            return Conflict(new { reason = "edge", message = $"{a.Label} and {b.Label} aren't next to each other." });
        if (Math.Min(s.Distance(userZone, a), s.Distance(userZone, b)) > 1)
            return Conflict(new { reason = "edge", message = $"Neither {a.Label} nor {b.Label} is {user.Name}'s zone or next to it." });
        if (edge.Wall)
            return Conflict(new { reason = "wall", message = $"The border between {a.Label} and {b.Label} is a wall; Kamui can't change it." });
        // Compress: refused when the effective border is already −1 (raw + adj ≤ −1)
        if (req.Delta < 0 && edge.Raw + edge.Adj <= -1)
            return Conflict(new { reason = "border-min", message = $"The border between {a.Label} and {b.Label} is already −1 (one zone); it can't go lower." });

        s.KamuiEdges.Add(new KamuiEdge
        {
            Id = Guid.NewGuid().ToString("N"),
            CasterId = user.Id,
            ZoneAId = a.Id,
            ZoneBId = b.Id,
            Delta = req.Delta,
        });
        s.RefreshKamui();
        s.DropStaleMelee();
        user.KamuiUses--;

        int after = Math.Max(-1, edge.Raw + edge.Adj + req.Delta);
        s.AddLog(req.Delta > 0
            ? $"{user.Name}'s Kamui stretches the border between {a.Label} and {b.Label} (effective {after}; {user.KamuiUses} use{(user.KamuiUses == 1 ? "" : "s")} left)."
            : $"{user.Name}'s Kamui compresses the border between {a.Label} and {b.Label} (effective {after}{(after == -1 ? ": one zone now" : "")}; {user.KamuiUses} use{(user.KamuiUses == 1 ? "" : "s")} left).");
        return Ok(new { a, b, delta = req.Delta, effective = after, uses = user.KamuiUses });
    }

    /// <summary>POST /api/combat/{id}/entities/{entityId}/kamui/cancel — free: undo the changes on one edge.</summary>
    [HttpPost("{id}/entities/{entityId}/kamui/cancel")]
    public IActionResult KamuiCancel(string id, string entityId, [FromBody] KamuiCancelRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var user, out missing)) return missing;
        if (!FindZone(s, req.ZoneAId, out var a, out missing)) return missing;
        if (!FindZone(s, req.ZoneBId, out var b, out missing)) return missing;
        if (!CombatSession.EdgeState(a, b).Adjacent)
            return Conflict(new { reason = "edge", message = $"{a.Label} and {b.Label} aren't next to each other." });

        bool OnEdge(KamuiEdge e) =>
            (e.ZoneAId == a.Id && e.ZoneBId == b.Id) || (e.ZoneAId == b.Id && e.ZoneBId == a.Id);
        int removed = s.KamuiEdges.RemoveAll(e => OnEdge(e) && (req.Force || e.CasterId == user.Id));
        if (removed == 0)
            return Conflict(new { reason = "no-change", message = $"No Kamui change by {user.Name} on that border to cancel." });

        s.RefreshKamui();
        s.DropStaleMelee();
        s.AddLog($"{user.Name}'s Kamui on the border between {a.Label} and {b.Label} is cancelled ({removed} change{(removed == 1 ? "" : "s")}).");
        return Ok(new { a, b, removed });
    }
}
