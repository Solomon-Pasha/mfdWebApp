// ---------------------------------------------------------------------------
// CombatController.Healing.cs
// Rapid Rejuvenation (.claude/docs/known-jutsu.md): a Standard action on the
// healer's own turn that lowers an ally's physical stress with a Medical
// Ninjutsu roll against TN 10 × the ally's current physical stress. Nobody
// defends. Shifts of success pay for the steps (Combat/Rejuvenation.cs).
//
// The ally must hold still: if its Standard is already spent this round the
// heal is refused before anything is spent. If its turn hasn't come yet, the
// heal takes its Standard for the round; if its turn has passed, nothing more
// is taken. Borrowed Energy is added when the fight ends (CombatController.Results.cs).
// Refusals are 409 { reason, message }.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/rejuvenate
    /// Checks, in order: the fight is live and it's the healer's turn; the
    /// jutsu is a Rejuvenate jutsu at its MinLevel; the healer has Medical
    /// Ninjutsu; the ally is another unit, not taken out, in the same zone
    /// (Melee range), with physical stress and a Standard left to hold still
    /// if its turn is still to come; the healer's consequence penalties and
    /// invokes. Then the healer's Standard is spent, the target's Standard is
    /// taken (if its turn is yet to come), one roll is made, and any shifts
    /// of success lower the ally's stress.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/rejuvenate")]
    public async Task<IActionResult> Rejuvenate(string id, string entityId, [FromBody] RejuvenateRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var healer, out missing)) return missing;
        if (!FindEntity(s, req.TargetEntityId, out var target, out missing)) return missing;
        if (s.Phase == CombatPhase.Ended)
            return Conflict(new { reason = "phase", message = "This combat has ended." });
        if (CheckCanAct(s, healer) is { } phaseRefusal) return phaseRefusal;

        var set = await LoadAbilities(healer, ct);
        var jutsu = set.Find(req.Ability);
        if (jutsu is null)
            return NotFound(new { message = $"{healer.Name} doesn't know that jutsu." });
        if (jutsu.Effects?.Rejuvenate is not { } rule)
            return Conflict(new { reason = "ability", message = $"{jutsu.Name} isn't a healing jutsu." });
        if (jutsu.Rank < rule.MinLevel)
            return Conflict(new { reason = "level", message = $"{jutsu.Name} needs level {rule.MinLevel}; {healer.Name} has it at {jutsu.Rank}." });
        var medical = set.Find(new AbilityRef { Kind = "skill", Name = "Medical Ninjutsu" });
        if (medical is null)
            return NotFound(new { message = $"{healer.Name} has no Medical Ninjutsu to roll." });
        if (CheckHandseals(healer, jutsu, false) is { } handsealRefusal) return handsealRefusal;

        // The ally
        if (target.Id == healer.Id)
            return Conflict(new { reason = "target", message = $"{jutsu.Name} heals an ally, not its user." });
        if (target.IsTakenOut)
            return Conflict(new { reason = "target", message = $"{target.Name} has been taken out." });
        var fromZone = s.ZoneOf(healer.Id);
        var toZone = s.ZoneOf(target.Id);
        if (fromZone is null || toZone is null)
            return BadRequest(new { message = "Both the healer and the ally must be on the board." });
        int distance = s.Distance(fromZone, toZone);
        if (!CombatProfiles.InRange(-1, distance, isSelf: false))
            return Conflict(new { reason = "range", message = $"{target.Name} must be in Melee range of {healer.Name} (the same zone)." });
        int stress = Rejuvenation.StressOf(target.PhysicalStress.Filled);
        if (stress == 0)
            return Conflict(new { reason = "target", message = $"{target.Name} has no physical stress to lower." });

        // Kamui backlash can't be healed by medical ninjutsu (refused before anything is spent)
        int floor = target.KamuiBacklash;
        if (stress <= floor)
            return Conflict(new
            {
                reason = "kamui-backlash",
                message = $"{target.Name}'s physical stress is all Kamui backlash ({floor}); {jutsu.Name} can't clear it.",
            });

        // Holding still: a unit whose Standard is spent this round can't be healed
        int targetIndex = s.InitiativeOrder.FindIndex(x => x.EntityId == target.Id);
        bool yetToAct = targetIndex >= 0 && targetIndex > s.CurrentInitiativeIndex;
        if (target.ActionsLeft.Standard <= 0)
            return Conflict(new
            {
                reason = "target-acted",
                message = $"{target.Name} has already used their Standard action this round, so they can't hold still for {jutsu.Name}.",
            });

        // The roll's own checks, before anything is spent
        if (ConsequencePenalty(healer, req.HealerConsequences, medical.Rank, out var hConseq) is { } cRefusal) return cRefusal;
        var invokes = PlanInvokes(s, healer, req.HealerInvokes, medical, out var invokeRefusal);
        if (invokeRefusal is not null) return invokeRefusal;

        // Spend: the healer's Standard, then the target's if its turn is still to come
        if (Spend(s, healer, ActionKind.Standard) is { } actionRefusal) return actionRefusal;
        if (yetToAct) _ = target.TrySpend(ActionKind.Standard); // Standard > 0 checked above
        foreach (var inv in invokes) inv.Apply();

        var roll = RollAttack(healer, medical, effect: 1, condition: false, invokes, hConseq, req.Modifier);
        int tn = Rejuvenation.TargetNumber(stress);
        int diff = roll.Total - tn;
        bool success = diff >= 0;
        int shifts = success ? CombatProfiles.Shifts(diff) : 0;
        var (filled, cleared, spent) = Rejuvenation.Apply(target.PhysicalStress.Filled, shifts, floor);
        if (cleared > 0)
        {
            target.PhysicalStress.Filled = filled;
            target.ReceivedRejuvenation = true;
        }
        int after = stress - cleared;

        string outcome = !success ? $"{target.Name} keeps {stress} stress."
            : cleared == 0 ? $"{shifts} shift{(shifts == 1 ? "" : "s")} can't pay for the first step; {target.Name} keeps {stress} stress."
            : $"{target.Name}'s stress goes from {stress} to {after} ({spent} shift{(spent == 1 ? "" : "s")} spent" +
              (shifts - spent > 0 ? $", {shifts - spent} unspent" : "") + ").";
        var line = $"{healer.Name} uses {jutsu.Name} on {target.Name}: Medical Ninjutsu {roll.Total} vs TN {tn} → " +
                   $"{(success ? "success" : "failure")}" + (success ? $", {shifts} shift{(shifts == 1 ? "" : "s")}" : "") +
                   $". {outcome}" + (yetToAct ? $" {target.Name} loses their Standard this round." : "") +
                   $" {healer.Name}: {roll.Text}.";
        if (invokes.Count > 0)
            line += $" {healer.Name} invoked {string.Join(", ", invokes.Select(i => i.Describe()))}.";
        s.AddLog(line);

        return Ok(new
        {
            total = roll.Total,
            tn,
            success,
            shifts,
            cleared,
            spent,
            stress = after,
            targetLostStandard = yetToAct,
            healer,
            target,
        });
    }
}
