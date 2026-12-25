// ---------------------------------------------------------------------------
// CombatController.Attacks.cs
// Attacks and maneuvers on one unit or an area, and the consequences taken
// for stress that overflows (rules: Attack; Maneuver; Range; Weapons and Ninja
// Hands; Consequences and Injury). These check who can be hit and what is
// refused; the dice and the damage are in CombatController.Rolls.cs.
//
// Attack, area-attack and cast all apply the jutsu's Advantage /
// Disadvantage rows (Combat/JutsuAdvantages.cs, CheckAdvantages):
// off-turn use needs Reflexive Casting, Elemental Requirement needs
// `elementSource`, Clear (Straight) Path checks walls, Attack/Block Bonus rows
// add to rolls (`condition` switches conditional ones on), Static Effect,
// Does Not Deal Stress, Creates Aspect, Selective / Excludes user + melee,
// Multi-Taggable, Breaks Painfully, Skill Bonus / Penalty on the user, and
// the −10 strain elemental-source discount at casting.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;
using WeaponOption = FatedToDie.Models.WeaponOption;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    // ── One target ────────────────────────────────────────────────────────────────

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/attack
    ///
    /// Rolls an Attack or Maneuver with one of the entity's combat skills or
    /// jutsu against another entity (rules: Attack, Maneuver, Shifts and
    /// Stress). Checks, in order:
    ///   • the ability is a combat ability that can attack / maneuver
    ///   • Melee / Ranged Weapons attacks have a carried weapon (ChooseWeapon)
    ///   • the target is within the ability's (or weapon's) range (zones, N/E/S/W)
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
        if (ability.Area?.Mode == "zones")
            return Conflict(new { reason = "ability", message = $"{ability.Name} hits zones: use the area attack." });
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
        int distance = s.Distance(fromZone, toZone);
        if (ChooseWeapon(attacker, ability, req, distance, out var item) is { } weaponRefusal) return weaponRefusal;
        if (item is not null) ability = ability.With(item);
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
        // …and nothing is cast then, so no handseals either
        if (!alreadyUp && CheckHandseals(attacker, ability, req.Force) is { } handsealRefusal) return handsealRefusal;

        // Defence (tag check)
        bool sameZone = s.Distance(fromZone, toZone) == 0;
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

        // A defence jutsu needs handseals too (rules: Weapons and Ninja Hands)
        if (defence is not null && CheckHandseals(target, defence, req.Force) is { } defHandseal) return defHandseal;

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
        UpdateHand(attacker, ability, item, req.Maneuver);

        attacker.ChakraCurrent -= attackCp;
        target.ChakraCurrent   -= defenceCp;
        ApplyCasterBuffs(s, attacker, ability, effect);
        if (persistent && !alreadyUp) MakePersistent(s, attacker, ability, effect, fromZone);
        foreach (var inv in attackerInvokes) inv.Apply();
        foreach (var inv in defenderInvokes) inv.Apply();

        // Rolls (CombatController.Rolls.cs). Undefended: TN 0; a barrier: its TN
        var aRoll = RollAttack(attacker, ability, effect, req.Condition, attackerInvokes, aConseq, req.AttackerModifier);
        var dRoll = defence is null ? null : RollDefence(target, defence, defenderInvokes, dConseq, req.DefenderModifier);
        int dTotal = dRoll?.Total ?? barrier?.Tn ?? 0;

        int diff   = aRoll.Total - dTotal;
        bool hit   = diff >= 0;
        int shifts = CombatProfiles.Shifts(diff);
        var track  = CombatProfiles.TrackFor(ability.AttackKinds);

        int weapon = WeaponRating(ability, effect, req.Maneuver, req.Weapon);

        var result = new AttackResult
        {
            AttackerId = attacker.Id,
            TargetId = target.Id,
            AbilityName = ability.Name,
            WeaponName = item?.Name,
            Maneuver = req.Maneuver,
            Effect = ability.Kind == "jutsu" ? effect : null,
            Distance = distance,
            Attacker = aRoll.Detail,
            Defender = dRoll?.Detail,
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
                var aspect = ManeuverAspect(s, attacker, ability, effect, req.AspectText, req.AspectFragile);
                int tags = aspect.Tags[attacker.Id];
                target.TemporaryAspects.Add(aspect);
                result = result with { Aspect = aspect };
                summary = $"{target.Name} gains “{aspect.Text}” ({tags} tag{(tags == 1 ? "" : "s")} for {attacker.Name}).";
            }
            else summary = $"{target.Name} resists.";
        }
        else if (hit)
        {
            var dealt = DealAttackStress(s, attacker, target, ability, shifts, weapon, req.StressCap);
            result = result with
            {
                StressToTarget = dealt.Stress, TargetBox = dealt.Box, TargetOverflow = dealt.Overflow,
                ArmorBlocked = dealt.Blocked, ArmorName = dealt.ArmorName,
            };
            var amount = $"{dealt.Stress} {track.ToString().ToLower()} stress";
            summary = (dealt.Blocked > 0 ? $"{dealt.ArmorName} absorbs {dealt.Blocked}. " : "") + (
                dealt.Stress <= 0 ? $"{target.Name} takes no stress."
                : dealt.Overflow ? $"{target.Name} takes {amount} — more than the track holds; consequences needed."
                : $"{target.Name} takes {amount} (box {dealt.Box}).");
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
            var dealt = DealStress(s, attacker, StressTrackKind.Physical, shifts, target.Id);
            result = result with
            {
                StressToAttacker = dealt.Stress, AttackerBox = dealt.Box, AttackerOverflow = dealt.Overflow,
                ArmorBlocked = dealt.Blocked, ArmorName = dealt.ArmorName,
            };
            summary = "Countered — " + (dealt.Blocked > 0 ? $"{dealt.ArmorName} absorbs {dealt.Blocked}; " : "") + (
                dealt.Stress <= 0 ? $"{attacker.Name} takes no stress."
                : $"{attacker.Name} takes {dealt.Stress} physical stress" +
                  (dealt.Overflow ? ", more than the track holds; consequences needed." : $" (box {dealt.Box})."));
        }
        else summary = $"{target.Name} avoids it.";

        // Melee-range attacks (and melee exchanges) engage the pair in melee
        if (!isSelf && !pushed && barrier is null && (range == -1 || meleeExchange) && !s.AreInMelee(attacker.Id, target.Id))
            s.MeleePairs.Add(new MeleePair { EntityIdA = attacker.Id, EntityIdB = target.Id, DeclaredOnRound = s.Round });

        var verb = req.Maneuver ? "maneuvers against" : "attacks";
        var defText = defence is null ? "undefended (TN 0)" : $"{defence.Name} {dTotal}";
        var line = $"{attacker.Name} {verb} {target.Name} with {ability.Name}" + (item is null ? "" : $" ({item.Name})") +
                   (result.Effect is int ef ? $" (Effect {ef}, {attackCp} CP{(alreadyUp ? ", already up" : "")})" : "") +
                   $": {aRoll.Total} vs {defText} → {(hit ? "hit" : "miss")}, {shifts} shift{(shifts == 1 ? "" : "s")}. {summary}" +
                   $" {attacker.Name}: {aRoll.Text}." +
                   (dRoll is not null ? $" {target.Name}: {dRoll.Text}." : "");
        if (attackerInvokes.Count > 0)
            line += $" {attacker.Name} invoked {string.Join(", ", attackerInvokes.Select(i => i.Describe()))}.";
        if (defenderInvokes.Count > 0)
            line += $" {target.Name} invoked {string.Join(", ", defenderInvokes.Select(i => i.Describe()))}.";
        s.AddLog(line);
        result = result with { Summary = line };

        return Ok(new { result, attacker, target });
    }

    /// <summary>
    /// Attacking with Melee or Ranged Weapons takes a weapon from the
    /// character's inventory (owner's rule; ratings: Weapons and Ninja
    /// Hands). Picks the requested one, or the best that reaches the target.
    /// Maneuvers and defences don't need one; GM Force skips the check.
    /// </summary>
    private IActionResult? ChooseWeapon(CombatEntity attacker, AbilityProfile ability, AttackRequest req, int distance, out WeaponOption? weapon)
    {
        weapon = null;
        if (!ability.NeedsWeapon || req.Maneuver) return null;
        if (req.ItemId is int id)
        {
            weapon = ability.Weapons.FirstOrDefault(w => w.ItemId == id);
            return weapon is not null ? null : Conflict(new
            {
                reason = "weapon",
                message = $"{attacker.Name} isn't carrying that weapon, or it can't be used with {ability.Name}.",
            });
        }
        weapon = ability.Weapons.FirstOrDefault(w => CombatProfiles.InRange(w.Range, distance, false)) ?? ability.Weapons.FirstOrDefault();
        return weapon is not null || req.Force ? null : Conflict(new
        {
            reason = "weapon",
            message = $"{attacker.Name} has no weapon for {ability.Name}. Add one to the character's inventory.",
        });
    }

    // ── Area attacks ──────────────────────────────────────────────────────────────

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/area-attack
    ///
    /// An Attack or Maneuver with an AOE jutsu (rules: Jutsu Design → AOE;
    /// Attack; Maneuver). The attacker rolls once; each target rolls its own
    /// defence against that total. Who may be hit depends on the AOE row
    /// (<see cref="AreaSpec"/>):
    ///   zone     units in one zone within range (the caster can't hit
    ///            itself; allies may be — the GM picks who is caught)
    ///   zones    everyone in up to Effect contiguous zones picked in
    ///            ZoneIds (the first in range); may catch nobody. The zone
    ///            block then marks the zones (Bleeding River, PlaceAttackZones)
    ///   melee    the first target plus units in melee with it
    ///   targets  up to N units, each within range
    /// Rulings: an area attack can't be counterattacked; CP and the action
    /// are paid once; every target that is hit takes shifts + Weapon,
    /// reduced by its own armor. Refusals are 409s, and every check runs
    /// before anything is spent.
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

        // ── Zones (Bleeding River): picked before anything else, so the
        // advantage checks see them; nothing is spent until every check passes
        bool zonesMode = area.Mode == "zones";
        var zoneDef = zonesMode ? ability.Effects?.Zone : null;
        var pickedZones = new List<CombatZone>();
        if (zonesMode)
        {
            if (zoneDef is not { OnAttack: true })
                return Conflict(new { reason = "ability", message = $"{ability.Name} has no zone block to fire." });
            if (req.ZoneIds is not { Count: > 0 })
                return Conflict(new { reason = "zones", message = "Pick the zones to hit." });
            int maxZones = Math.Max(1, zoneDef.Zones.Eval(effect, ability.Rank));
            if (PickZones(s, ability, effect, range, fromZone, req.ZoneIds, maxZones, out pickedZones) is { } zoneRefusal)
                return zoneRefusal;
        }

        // ── Who is caught ──
        var ids = (req.Targets ?? new()).Select(t => t.EntityId).Distinct().ToList();
        if (ids.Count == 0 && !zonesMode)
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

        IEnumerable<CombatZone> advZones = zonesMode
            ? pickedZones
            : targets.Select(t => s.ZoneOf(t.Id)).OfType<CombatZone>().Distinct();
        if (CheckAdvantages(s, attacker, ability, fromZone, advZones, req.ElementSource, req.Force) is { } advRefusal)
            return advRefusal;
        if (CheckHandseals(attacker, ability, req.Force) is { } areaHandseal) return areaHandseal;
        if (area.ExcludeMelee && targets.FirstOrDefault(t => s.AreInMelee(attacker.Id, t.Id)) is { } partner)
            return Conflict(new { reason = "target", message = $"{ability.Name} excludes its user's melee partners — {partner.Name} can't be caught." });

        CombatZone? areaZone = null;
        switch (area.Mode)
        {
            case "zone":
                areaZone = s.Zones.FirstOrDefault(z => z.Id == req.ZoneId) ?? s.ZoneOf(targets[0].Id);
                if (areaZone is null) return BadRequest(new { message = "No target zone." });
                if (!CombatProfiles.InRange(range, s.Distance(fromZone, areaZone), false))
                    return Conflict(new { reason = "range", message = $"{areaZone.Label} is out of range for {ability.Name} ({RangeText(range)})." });
                if (targets.FirstOrDefault(t => !s.MergeGroup(areaZone).Any(z => z.EntityIds.Contains(t.Id))) is { } outside)
                    return Conflict(new { reason = "target", message = $"{outside.Name} isn't in {areaZone.Label}." });
                // Without "Selective" the whole zone is caught (rules: AOE)
                if (!area.Selective && !req.Force)
                {
                    var missed = s.MergeGroup(areaZone).SelectMany(z => z.EntityIds)
                        .Where(x => x != attacker.Id && !ids.Contains(x)
                                    && s.Entities.TryGetValue(x, out var u) && !u.IsTakenOut
                                    && !(area.ExcludeMelee && s.AreInMelee(attacker.Id, x)))
                        .Select(x => s.Entities[x].Name).ToList();
                    if (missed.Count > 0)
                        return Conflict(new { reason = "target", message = $"{ability.Name} isn't Selective — it catches everyone in {areaZone.Label}, including {string.Join(", ", missed)} (GM can force)." });
                }
                break;
            case "zones":
                // Everyone in the picked zones is caught, except the user and
                // (Excludes user + melee) the user's melee partners
                foreach (var tt in targets)
                    if (!pickedZones.Any(z => s.MergeGroup(z).Any(g => g.EntityIds.Contains(tt.Id))))
                        return Conflict(new { reason = "target", message = $"{tt.Name} isn't in the zones picked." });
                if (!area.Selective && !req.Force)
                {
                    var missed = pickedZones.SelectMany(z => s.MergeGroup(z)).SelectMany(z => z.EntityIds).Distinct()
                        .Where(x => x != attacker.Id && !ids.Contains(x)
                                    && s.Entities.TryGetValue(x, out var u) && !u.IsTakenOut
                                    && !(area.ExcludeMelee && s.AreInMelee(attacker.Id, x)))
                        .Select(x => s.Entities[x].Name).ToList();
                    if (missed.Count > 0)
                        return Conflict(new { reason = "target", message = $"{ability.Name} isn't Selective — it catches everyone in the zones, including {string.Join(", ", missed)} (GM can force)." });
                }
                break;
            case "melee":
                var primary = targets[0];
                var pz = s.ZoneOf(primary.Id);
                if (pz is null || !CombatProfiles.InRange(range, s.Distance(fromZone, pz), false))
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
                    if (tz is null || !CombatProfiles.InRange(range, s.Distance(fromZone, tz), false))
                        return Conflict(new { reason = "range", message = $"{t.Name} is out of range for {ability.Name} ({RangeText(range)})." });
                }
                break;
        }

        // ── Each target's defence ──
        var plans = new List<(CombatEntity Target, AbilityProfile? Defence, int Cp, AreaTarget Req)>();
        foreach (var t in targets)
        {
            var tr = req.Targets!.First(x => x.EntityId == t.Id);
            var tz = s.ZoneOf(t.Id);
            bool sameZone = tz is not null && s.Distance(tz, fromZone) == 0;
            AbilityProfile? defence = null;
            if (tr.Defence is not null)
            {
                var tset = await LoadAbilities(t, ct);
                defence = tset.Find(tr.Defence);
                if (defence is null) return NotFound(new { message = $"{t.Name} doesn't have that defence." });
                if (!CombatProfiles.CanDefend(defence, ability, sameZone, out _))
                    return Conflict(new { reason = "defence", message = $"{t.Name} can't roll {defence.Name} against a {KindList(ability.AttackKinds)} attack." });
            }
            if (defence is not null && CheckHandseals(t, defence, req.Force) is { } tHandseal) return tHandseal;
            int dcp = defence?.Kind == "jutsu" ? defence.CpAt(defence.MinEffect) : 0;
            if (dcp > t.ChakraCurrent)
                return Conflict(new { reason = "chakra", message = $"{defence!.Name} costs {dcp} CP; {t.Name} has {t.ChakraCurrent}." });
            plans.Add((t, defence, dcp, tr));
        }

        int attackCp = ability.Kind == "jutsu" ? ability.CpAt(effect, req.ElementSource) : 0;
        if (attackCp > attacker.ChakraCurrent)
            return Conflict(new { reason = "chakra", message = $"{ability.Name} at Effect {effect} costs {attackCp} CP; {attacker.Name} has {attacker.ChakraCurrent}." });
        var attackerInvokes = PlanInvokes(s, attacker, req.AttackerInvokes, ability, out var invRefusal);
        if (invRefusal is not null) return invRefusal;
        if (ConsequencePenalty(attacker, req.AttackerConsequences, ability.Rank, out var aConseq) is { } acRefusal) return acRefusal;
        foreach (var (t, defence, _, tr) in plans)
            if (tr.Consequences is { Count: > 0 } && defence is null)
                return Conflict(new { reason = "consequence", message = $"{t.Name} isn't rolling, so has no roll to penalise." });
            else if (ConsequencePenalty(t, tr.Consequences, defence?.Rank ?? 0, out _) is { } tcRefusal) return tcRefusal;

        if (Spend(s, attacker, ability.Action, req.Reflexive || req.Force) is { } actionRefusal)
            return actionRefusal;
        attacker.ChakraCurrent -= attackCp;
        foreach (var inv in attackerInvokes) inv.Apply();
        ApplyCasterBuffs(s, attacker, ability, effect);

        // ── One attack roll ──
        var aRoll = RollAttack(attacker, ability, effect, req.Condition, attackerInvokes, aConseq, req.AttackerModifier);
        var track = CombatProfiles.TrackFor(ability.AttackKinds);
        int weapon = WeaponRating(ability, effect, req.Maneuver, req.Weapon);

        var results = new List<AreaTargetResult>();
        var barriersHit = new HashSet<string>();
        foreach (var (t, defence, dcp, tr) in plans)
        {
            // Behind a barrier (I1): the attack meets the barrier instead,
            // once per barrier
            if (s.BarrierFor(t, attacker) is { } bar)
            {
                string bnote = barriersHit.Add(bar.Id)
                    ? BarrierHit(s, bar, aRoll.Total >= bar.Tn, req.Maneuver ? 0 : CombatProfiles.Shifts(aRoll.Total - bar.Tn) + weapon)
                    : "already struck";
                results.Add(new AreaTargetResult
                {
                    TargetId = t.Id, Hit = false, Shifts = 0,
                    Summary = $"behind {bar.Name} (TN {bar.Tn}): {bnote}.",
                });
                continue;
            }
            t.ChakraCurrent -= dcp;
            SideRoll? dRoll = null;
            if (defence is not null)
            {
                ConsequencePenalty(t, tr.Consequences, defence.Rank, out var dConseq); // ids checked above
                dRoll = RollDefence(t, defence, new(), dConseq, tr.Modifier);
            }
            int diff = aRoll.Total - (dRoll?.Total ?? 0);
            bool hit = diff >= 0;
            int shifts = CombatProfiles.Shifts(diff);
            var r = new AreaTargetResult { TargetId = t.Id, Defender = dRoll?.Detail, Hit = hit, Shifts = shifts };
            string outcome;
            if (!hit) outcome = $"{t.Name} avoids it";
            else if (req.Maneuver)
            {
                var aspect = ManeuverAspect(s, attacker, ability, effect, req.AspectText, req.AspectFragile);
                t.TemporaryAspects.Add(aspect);
                r = r with { Aspect = aspect };
                outcome = $"{t.Name} gains “{aspect.Text}”";
            }
            else
            {
                var dealt = DealAttackStress(s, attacker, t, ability, shifts, weapon, req.StressCap);
                r = r with
                {
                    StressToTarget = dealt.Stress, TargetBox = dealt.Box, TargetOverflow = dealt.Overflow,
                    ArmorBlocked = dealt.Blocked, ArmorName = dealt.ArmorName,
                };
                var amount = $"{dealt.Stress} {track.ToString().ToLower()} stress";
                var armorNote = dealt.Blocked > 0 ? $" ({dealt.ArmorName} absorbs {dealt.Blocked})" : "";
                outcome = dealt.Stress <= 0 ? $"{t.Name} takes no stress{armorNote}"
                    : dealt.Overflow ? $"{t.Name} takes {amount}{armorNote} — consequences needed"
                    : $"{t.Name} takes {amount}{armorNote} (box {dealt.Box})";
                // A zones attack's "Creates Aspect" is the zone aspect, not one per hit
                if (ability.Adv?.CreatesAspect == true && !zonesMode)
                {
                    var aspect = HitAspect(s, attacker, ability, req.AspectText, req.AspectFragile);
                    t.TemporaryAspects.Add(aspect);
                    r = r with { Aspect = aspect };
                    outcome += $" and gains “{aspect.Text}”";
                }
            }
            var defText = dRoll is null ? "undefended" : dRoll.Text;
            r = r with { Summary = $"{defText} → {(hit ? "hit" : "miss")}, {shifts} shift{(shifts == 1 ? "" : "s")}: {outcome}." };
            results.Add(r);
        }

        // Zones attack: the picked zones take the aspect and border after the
        // attack resolves, whoever (if anyone) was caught
        string zoneNote = zonesMode ? PlaceAttackZones(s, attacker, ability, zoneDef!, effect, pickedZones) : "";
        var where = area.Mode == "zone" ? $" on {areaZone!.Label}"
            : zonesMode ? $" on {string.Join(", ", pickedZones.Select(z => z.Label))}" : "";
        var line = $"{attacker.Name} {(req.Maneuver ? "maneuvers" : "attacks")} with {ability.Name}{where}" +
                   (ability.Kind == "jutsu" ? $" (Effect {effect}, {attackCp} CP)" : "") +
                   $", rolling {aRoll.Text}: " +
                   (results.Count == 0 ? "no one in the zones." : string.Join(" ", results.Select(x => $"{s.Entities[x.TargetId].Name}: {x.Summary}")));
        if (attackerInvokes.Count > 0) line += $" Invoked {string.Join(", ", attackerInvokes.Select(i => i.Describe()))}.";
        if (zoneNote.Length > 0) line += $" {zoneNote}.";
        s.AddLog(line);

        var result = new AreaAttackResult
        {
            AttackerId = attacker.Id,
            AbilityName = ability.Name,
            Maneuver = req.Maneuver,
            Effect = ability.Kind == "jutsu" ? effect : null,
            ZoneId = areaZone?.Id,
            ZoneIds = zonesMode ? pickedZones.Select(z => z.Id).ToList() : null,
            ZoneNote = zoneNote.Length > 0 ? zoneNote : null,
            Attacker = aRoll.Detail,
            Weapon = weapon,
            Track = track,
            ChakraSpent = attackCp,
            Targets = results,
            Summary = line,
        };
        return Ok(new { result, attacker });
    }

    // ── Consequences for overflowing stress ───────────────────────────────────────

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/absorb
    /// Resolves pending stress that overflowed a track: take Consequences
    /// (Mild −2, Moderate −3, Severe −4) so the rest fits, or choose to be
    /// Taken Out. Mild can be taken up to the track's Mild slots (rules:
    /// Stress Tracks table: 1, or 2 at key skill 60+ …); Moderate and Severe
    /// are one each per track. The entity that caused the stress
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
        // Moderate and Severe: one each per request. Mild may repeat; the
        // slot check below counts it.
        if (chosen.Where(c => c.Severity != ConsequenceSeverity.Mild)
                  .GroupBy(c => c.Severity).Any(g => g.Count() > 1))
            return BadRequest(new { message = "Take at most one Moderate and one Severe per track." });
        foreach (var c in chosen)
        {
            if (string.IsNullOrWhiteSpace(c.Text))
                return BadRequest(new { message = $"Name the {c.Severity} consequence." });
        }

        var track = pending.Track.ToString().ToLower();
        int mildTaken = e.Consequences.Count(x => x.Track == pending.Track && x.Severity == ConsequenceSeverity.Mild);
        int mildChosen = chosen.Count(c => c.Severity == ConsequenceSeverity.Mild);
        // Only a request that adds Mild needs a free slot; extra Milds already
        // on the entity (sheet after Physique dropped) don't block other choices.
        if (mildChosen > 0 && mildTaken + mildChosen > e.MildSlotsOn(pending.Track))
            return Conflict(new
            {
                reason = "slot",
                message = $"{e.Name} has no Mild slot left on the {track} track.",
            });
        foreach (var c in chosen.Where(c => c.Severity != ConsequenceSeverity.Mild))
        {
            if (e.Consequences.Any(x => x.Track == pending.Track && x.Severity == c.Severity))
                return Conflict(new
                {
                    reason = "slot",
                    message = $"{e.Name} already has a {c.Severity} {track} consequence.",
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

    // ── Refusals shared with casting ──────────────────────────────────────────────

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

    private static string KindList(IEnumerable<AttackKind> kinds) => string.Join("/", kinds);

    private static string RangeText(int range) => range switch
    {
        <= -2 => "self only",
        -1    => "melee, same zone",
        0     => "same zone",
        >= CombatProfiles.AnyRange => "any distance",
        _     => $"up to {range} zone{(range == 1 ? "" : "s")}",
    };
}
