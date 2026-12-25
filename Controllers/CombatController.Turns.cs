// ---------------------------------------------------------------------------
// CombatController.Turns.cs
// How a fight moves along (rules: Initiative; Actions in Combat; Movement;
// Sprint; Full Defense): turn order and rounds, spending actions, moving
// between zones, and who is in melee with whom.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    // ── Rounds and turns ──────────────────────────────────────────────────────────

    /// <summary>
    /// Locks initiative order and starts the combat.
    /// Entities are sorted by InitiativeScore descending, then Athletics
    /// tiebreak descending. Initiative is fixed for the session.
    /// </summary>
    [HttpPost("{id}/start")]
    public async Task<IActionResult> Start(string id, [FromBody] StartFightRequest? req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (s.Phase != CombatPhase.Setup)
            return BadRequest(new { message = "Session has already started." });
        if (!s.Entities.Any())
            return BadRequest(new { message = "Cannot start with no entities." });

        // An ambush (optional body) is decided before anything changes, so a
        // refusal leaves the fight in Setup (CombatController.Ambush.cs).
        if (req is not null && await ResolveAmbush(s, req, ct) is { } refusal)
            return refusal;

        // Rules: highest Alertness first, ties broken by Athletics. Any
        // remaining tie keeps insertion order (QM's call). Jutsu cast before
        // the start with "Affects Initiative" add their bonus (the highest).
        s.InitiativeOrder = NormalOrder(s)
            .Select(e => new InitiativeEntry
            {
                EntityId          = e.Id,
                Name              = e.Name,
                Score             = e.InitiativeScore + e.InitiativeBonusTotal,
                AthleticsTiebreak = e.AthleticsTiebreak,
            })
            .ToList();

        // A holding ambush: the highest ambusher opens; everyone else keeps
        // normal order (rules: Ambushes).
        if (s.AmbushLeadId is { } lead && s.InitiativeOrder.FindIndex(x => x.EntityId == lead) is > 0 and var at)
        {
            var entry = s.InitiativeOrder[at];
            s.InitiativeOrder.RemoveAt(at);
            s.InitiativeOrder.Insert(0, entry);
        }

        // Nobody holds anything when a fight starts (rules: Weapons and Ninja Hands)
        foreach (var ent in s.Entities.Values) { ent.ResetForRound(); ent.Held = null; }
        s.Phase = CombatPhase.Active;
        s.CurrentInitiativeIndex = 0;
        s.SettleTurnPointer();
        s.BeginTurnOf();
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

        s.SettleTurnPointer();
        s.BeginTurnOf(); // Kamui opened earlier lapses when this unit's turn starts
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
        if (s.CurrentInitiativeIndex >= s.InitiativeOrder.Count)
            s.CurrentInitiativeIndex = 0;
        s.SettleTurnPointer();
        s.BeginTurnOf();
        return Ok(new { s.Round, message = "Round ended. Fragile aspects cleared, melee pairs reset." });
    }

    // ── Actions ───────────────────────────────────────────────────────────────────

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
    // ── Handseals (rules: Weapons and Ninja Hands) ──────────────────────────

    /// <summary>
    /// The one handseal check every path uses (attacks, area attacks, maneuvers,
    /// casts, jutsu used to defend, object attacks, Rapid Rejuvenation). A unit
    /// holding a melee weapon can't use a jutsu that needs handseals until it
    /// drops the weapon. Handsealless jutsu and stunt actions aren't refused.
    /// Refused before anything is spent; GM Force skips it.
    /// </summary>
    private IActionResult? CheckHandseals(CombatEntity user, AbilityProfile ability, bool force)
    {
        if (force || !ability.NeedsHandseals || user.Held is not { } held) return null;
        return Conflict(new
        {
            reason = "handseals",
            message = $"{user.Name} is holding {held.Name}, so can't use {ability.Name}, which needs handseals. Drop it first (a free action).",
        });
    }

    /// <summary>
    /// Holding follows the weapon's use: a Melee Weapons attack on a unit or
    /// object puts the weapon used in the hand; a Ranged Weapons attack with the
    /// held item throws it and empties the hand. Taijutsu doesn't fill a hand,
    /// and maneuvers and defences don't change it.
    /// </summary>
    private static void UpdateHand(CombatEntity attacker, AbilityProfile ability, FatedToDie.Models.WeaponOption? item, bool maneuver)
    {
        if (maneuver || ability.Kind != "skill" || item is null) return;
        if (ability.Name == FatedToDie.Models.ItemRules.MeleeSkill)
            attacker.Held = new HeldWeapon(item.ItemId, item.Name);
        else if (ability.Name == FatedToDie.Models.ItemRules.RangedSkill && attacker.Held?.ItemId == item.ItemId)
            attacker.Held = null;
    }

    /// <summary>Drop: a free action, allowed off-turn. Empties the hand and logs
    /// it. The item stays in the inventory; attacking with it draws it again.</summary>
    [HttpPost("{id}/entities/{entityId}/drop")]
    public IActionResult DropWeapon(string id, string entityId)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var e, out missing)) return missing;
        if (s.Phase == CombatPhase.Ended)
            return Conflict(new { reason = "phase", message = "This combat has ended." });
        if (e.Held is not { } held)
            return Conflict(new { reason = "not-holding", message = $"{e.Name} isn't holding anything." });
        e.Held = null;
        s.AddLog($"{e.Name} drops {held.Name}.");
        return Ok(e);
    }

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

    // ── Movement ──────────────────────────────────────────────────────────────────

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
            .AddRange(e.ArmourPenalty(new AbilityProfile { Kind = "skill", Name = "Athletics" }) is { } armour ? new List<RollTerm> { armour } : new List<RollTerm>())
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
        // A border-checked move (Substitution) pays no route cost for its Border: the check is the cost
        int ignore = mv.BorderCheck ? 1_000 : Math.Max(0, mv.IgnoreBorder?.Eval(effect, ability.Rank) ?? 0);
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

    /// <summary>
    /// Puts a unit in another zone (checks are the caller's): moving away
    /// breaks its melee pairs, loses zone-bound aspects (Defend the Log), and
    /// zone effects are re-applied (zone buffs gained / lost).
    /// </summary>
    private static void Relocate(CombatSession s, CombatEntity entity, CombatZone target)
    {
        foreach (var zone in s.Zones) zone.EntityIds.Remove(entity.Id);
        // Melee breaks when the unit leaves the merged group it is in (Kamui)
        var group = s.MergeGroup(target).Select(z => z.Id).ToHashSet();
        s.MeleePairs.RemoveAll(p =>
        {
            if (p.EntityIdA != entity.Id && p.EntityIdB != entity.Id) return false;
            var other = s.ZoneOf(p.EntityIdA == entity.Id ? p.EntityIdB : p.EntityIdA);
            return other is null || !group.Contains(other.Id);
        });
        target.EntityIds.Add(entity.Id);
        var lost = entity.TemporaryAspects.Where(a => a.BoundZoneId is { } z && z != target.Id).ToList();
        foreach (var a in lost)
        {
            entity.TemporaryAspects.Remove(a);
            s.AddLog($"{entity.Name} leaves the area of “{a.Text}” and loses it.");
        }
        s.RefreshZoneEffects();
    }

    // ── Melee ─────────────────────────────────────────────────────────────────────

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
        if (zoneA is null || zoneB is null || s.Distance(zoneA, zoneB) != 0)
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
}
