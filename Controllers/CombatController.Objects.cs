// ---------------------------------------------------------------------------
// CombatController.Objects.cs
// Scene objects — doors, vases, crates — that the GM places in a zone and
// anyone can attack until they break (rules: Combat → Attacking Objects).
// An object is an ActiveConstruct with Kind "object": no caster, never
// expires, shields and traps nobody, so the barrier and trap lookups in
// CombatModels.cs ignore it. Its TN is its Durability, it rolls no defence,
// and its stress track is BoxCountForRank(Durability). Stress past the track
// destroys it; it takes no Consequences.
//
// Attacks on objects reuse Attack's helpers (weapon, range, advantages,
// chakra, invokes, consequences, action spending, the attack roll). Area
// attacks, push / barrier / persistent jutsu and maneuvers are refused for now.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;
using FatedToDie.Common;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    /// <summary>
    /// POST /api/combat/{id}/objects — the GM places a scene object in a zone.
    /// 400 for a blank name or a Durability outside 1..MaxDurability; 404 for an
    /// unknown zone.
    /// </summary>
    [HttpPost("{id}/objects")]
    public IActionResult AddObject(string id, [FromBody] AddObjectRequest req)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (string.IsNullOrWhiteSpace(req.Name))
            return BadRequest(new { message = "Name the object." });
        if (req.Durability < 1 || req.Durability > Amounts.MaxDurability)
            return BadRequest(new { message = $"Durability must be between 1 and {Amounts.MaxDurability}." });
        if (!FindZone(s, req.ZoneId, out var zone, out missing)) return missing;

        int boxes = FatedToDie.Models.StressTracks.BoxCountForRank(req.Durability);
        var obj = new ActiveConstruct
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = req.Name.Trim(),
            CasterId = null,
            ZoneId = zone.Id,
            Kind = "object",
            Durability = req.Durability,
            Boxes = new bool[boxes],
        };
        s.Constructs.Add(obj);
        s.AddLog($"{obj.Name} is placed in {zone.Label} (Durability {req.Durability}, TN {req.Durability}, " +
                 $"{boxes} stress box{(boxes == 1 ? "" : "es")}).");
        return Ok(s);
    }

    /// <summary>
    /// POST /api/combat/{id}/entities/{entityId}/attack-object
    ///
    /// The entity attacks a scene object in a zone. Checks, in order: the
    /// attacker can act; the ability can attack (not a maneuver, mental,
    /// genjutsu, ambush, area, barrier or movement jutsu); carried weapon;
    /// range from the attacker's zone to the object's; advantages; chakra;
    /// invokes and consequences; the action. Then one attack roll against
    /// TN = Durability. A hit deals shifts + Weapon stress to the object's
    /// track; stress past the track destroys it. Refusals return 409.
    /// </summary>
    [HttpPost("{id}/entities/{entityId}/attack-object")]
    public async Task<IActionResult> AttackObject(string id, string entityId, [FromBody] ObjectAttackRequest req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (!FindEntity(s, entityId, out var attacker, out missing)) return missing;
        var obj = s.Constructs.FirstOrDefault(c => c.Id == req.ConstructId && c.Kind == "object");
        if (obj is null) return NotFound(new { message = "No such object." });

        if (CheckCanAct(s, attacker, offTurnAllowed: true) is { } phaseRefusal) return phaseRefusal;

        var attackerSet = await LoadAbilities(attacker, ct);
        var ability = attackerSet.Find(req.Ability);
        if (ability is null)
            return NotFound(new { message = $"{attacker.Name} doesn't have that skill or jutsu." });
        if (!ability.Combat)
            return Conflict(new { reason = "ability", message = $"{ability.Name} isn't a combat ability." });
        if (!ability.CanAttack)
            return Conflict(new { reason = "ability", message = $"{ability.Name} can't be used to attack an object (it's a maneuver)." });
        if (ability.AttackKinds.Any(k => k is AttackKind.Genjutsu or AttackKind.Ambush or AttackKind.Area)
            || CombatProfiles.TrackFor(ability.AttackKinds) == StressTrackKind.Mental)
            return Conflict(new { reason = "ability", message = $"{ability.Name} can't damage an object (mental, genjutsu, ambush or area attacks don't)." });
        if (ability.Effects?.Construct is not null || ability.Effects?.Movement is not null)
            return Conflict(new { reason = "ability", message = $"{ability.Name} can't be used against an object yet." });

        var effect = ability.Kind == "jutsu" ? ability.ClampEffect(req.Effect) : 1;
        var fromZone = s.ZoneOf(attacker.Id);
        var objZone = s.Zones.FirstOrDefault(z => z.Id == obj.ZoneId);
        if (fromZone is null || objZone is null)
            return BadRequest(new { message = "Both the attacker and the object must be on the board." });

        // The shared helpers read the same fields as an Attack; no target to name
        var attackReq = new AttackRequest
        {
            Ability = req.Ability,
            TargetEntityId = string.Empty,
            Effect = req.Effect,
            AttackerModifier = req.AttackerModifier,
            ItemId = req.ItemId,
            Weapon = req.Weapon,
            Reflexive = req.Reflexive,
            Force = req.Force,
            ElementSource = req.ElementSource,
            Condition = req.Condition,
            AttackerInvokes = req.AttackerInvokes,
            AttackerConsequences = req.AttackerConsequences,
        };

        // Range
        int distance = s.Distance(fromZone, objZone);
        if (ChooseWeapon(attacker, ability, attackReq, distance, out var item) is { } weaponRefusal) return weaponRefusal;
        if (item is not null) ability = ability.With(item);
        int range = ability.RangeAt(effect);
        if (!CombatProfiles.InRange(range, distance, isSelf: false))
            return Conflict(new
            {
                reason = "range",
                message = $"{obj.Name} is {distance} zone{(distance == 1 ? "" : "s")} away — out of range for {ability.Name} ({RangeText(range)}).",
            });
        if (CheckAdvantages(s, attacker, ability, fromZone, new[] { objZone }, req.ElementSource, req.Force) is { } advRefusal)
            return advRefusal;
        if (CheckHandseals(attacker, ability, req.Force) is { } handsealRefusal) return handsealRefusal;

        // Chakra, invokes, consequences
        int attackCp = ability.Kind == "jutsu" ? ability.CpAt(effect, req.ElementSource) : 0;
        if (attackCp > attacker.ChakraCurrent)
            return Conflict(new
            {
                reason = "chakra",
                message = $"{ability.Name} at Effect {effect} costs {attackCp} CP; {attacker.Name} has {attacker.ChakraCurrent}.",
            });
        var attackerInvokes = PlanInvokes(s, attacker, req.AttackerInvokes, ability, out var aInvokeRefusal);
        if (aInvokeRefusal is not null) return aInvokeRefusal;
        if (ConsequencePenalty(attacker, req.AttackerConsequences, ability.Rank, out var aConseq) is { } acRefusal) return acRefusal;

        // Action (last check — spending it changes state)
        if (Spend(s, attacker, ability.Action, req.Reflexive || req.Force) is { } actionRefusal)
            return actionRefusal;
        UpdateHand(attacker, ability, item, false); // an object attack is never a maneuver

        attacker.ChakraCurrent -= attackCp;
        ApplyCasterBuffs(s, attacker, ability, effect);
        foreach (var inv in attackerInvokes) inv.Apply();

        // One roll against the object's TN
        var aRoll = RollAttack(attacker, ability, effect, req.Condition, attackerInvokes, aConseq, req.AttackerModifier);
        int tn = obj.Tn;
        int diff = aRoll.Total - tn;
        bool hit = diff >= 0;
        int shifts = CombatProfiles.Shifts(diff);
        int weapon = WeaponRating(ability, effect, maneuver: false, req.Weapon);
        int stress = hit ? shifts + weapon : 0;

        // Stress on the object's track; past the track it breaks
        int? box = stress <= 0 ? 0 : obj.TakeStress(stress);
        bool broken = box is null;
        string summary;
        if (!hit) summary = $"{obj.Name} holds.";
        else if (stress <= 0) summary = $"{obj.Name} takes no stress.";
        else if (broken)
        {
            s.Constructs.Remove(obj);
            summary = $"{stress} stress destroys {obj.Name}; it is removed from {objZone.Label}.";
        }
        else summary = $"{obj.Name} takes {stress} stress (box {box} of {obj.Boxes.Length}).";

        var line = $"{attacker.Name} attacks {obj.Name} in {objZone.Label} with {ability.Name}" +
                   (item is null ? "" : $" ({item.Name})") +
                   (ability.Kind == "jutsu" ? $" (Effect {effect}, {attackCp} CP)" : "") +
                   $": {aRoll.Total} vs TN {tn} → {(hit ? "hit" : "miss")}, {shifts} shift{(shifts == 1 ? "" : "s")}" +
                   (hit && weapon > 0 ? $" + {weapon} weapon" : "") + $". {summary}" +
                   $" {attacker.Name}: {aRoll.Text}.";
        if (attackerInvokes.Count > 0)
            line += $" {attacker.Name} invoked {string.Join(", ", attackerInvokes.Select(i => i.Describe()))}.";
        s.AddLog(line);

        return Ok(new { attacker, total = aRoll.Total, tn, hit, shifts, stress, broken, summary });
    }
}
