// ---------------------------------------------------------------------------
// CombatController.Rolls.cs
// What /attack and /area-attack share, so a rule is written once (rules:
// Skill Checks; Attack; Maneuver; Armor; Weapons and Ninja Hands):
//   RollAttack / RollDefence   one side's 4dF roll with every modifier
//   WeaponRating               what the Weapon rating of an attack is
//   ConsequencePenalty         what a roller's consequences cost it
//   DealStress / ApplyArmor    armor, pulled punches, then the stress track
//   ManeuverAspect / HitAspect the aspects a success leaves on its target
// The endpoints decide who is hit, what is refused and how the log reads.
// Tests: mfdWeb.Tests/AttackTests.cs runs each case through both.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    // ── Rolls ────────────────────────────────────────────────────────────────

    private static int[] RollFudge() =>
        Enumerable.Range(0, 4).Select(_ => (Random.Shared.Next(3) - 1) * 3).ToArray();

    /// <summary>One side's finished roll: the total, its itemised text for the
    /// log, and what the dialogs show.</summary>
    private sealed record SideRoll(int Total, string Text, RollDetail Detail);

    /// <summary>The attacker's roll. <paramref name="condition"/>: the GM says
    /// a conditional attack bonus / penalty applies.</summary>
    private static SideRoll RollAttack(CombatEntity attacker, AbilityProfile ability, int effect, bool condition,
        List<PlannedInvoke> invokes, RollTerm? consequences, int modifier) =>
        Roll(attacker, ability, AdvRollMods(ability.Adv?.AttackMods, effect, ability.Rank, condition),
            fullDefense: 0, invokes, consequences, modifier);

    /// <summary>A target's defence roll; Full Defense adds the defending
    /// skill's AB. Defence jutsu are used at their lowest Effect.</summary>
    private static SideRoll RollDefence(CombatEntity target, AbilityProfile defence,
        List<PlannedInvoke> invokes, RollTerm? consequences, int modifier) =>
        Roll(target, defence, AdvRollMods(defence.Adv?.DefenceMods, defence.MinEffect, defence.Rank, false),
            fullDefense: target.IsFullDefense ? CombatProfiles.Ab(defence.Rank) : 0, invokes, consequences, modifier);

    private static SideRoll Roll(CombatEntity roller, AbilityProfile ability, List<RollTerm> advantages, int fullDefense,
        List<PlannedInvoke> invokes, RollTerm? consequences, int modifier)
    {
        var dice = RollFudge();
        // The buffs the roller's combination stunts allow (BuffStacking), and every debuff (rules: Buff Stacking)
        var bonuses = roller.BuffTerms(ability).Concat(advantages).ToList();
        // Worn armour's mobility cost (rules: Armor) — its own line, not a buff
        var armour = roller.ArmourPenalty(ability);
        var roll = new RollBreakdown().Base(ability.Name, ability.Rank).Dice(dice)
            .Add(ability.StuntLabel ?? "Stunts", ability.StuntBonus)
            .AddRange(bonuses)
            .AddRange(armour is null ? new List<RollTerm>() : new List<RollTerm> { armour })
            .Add("Full Defense", fullDefense, 1)
            .Add("Invokes", invokes.Sum(i => i.Bonus), invokes.Count)
            .Add("Consequences", consequences?.Value ?? 0, consequences?.AbK)
            .Add("Modifier", modifier);
        var text = roll.Format();
        return new SideRoll(roll.Total, text, new RollDetail
        {
            Name = ability.Name, Rank = ability.Rank, Dice = dice,
            Modifier = roll.ModifierTotal, Total = roll.Total,
            Invokes = invokes.Select(i => i.Describe()).ToList(),
            Buff = bonuses.Count > 0 ? string.Join(", ", bonuses.Select(t => $"{t.Label} {t.Value:+0;-0}")) : null,
            Breakdown = text,
        });
    }

    /// <summary>Roll bonuses from adv rows (Attack Bonus / Penalty, Block
    /// Bonus — JutsuAdvantages); conditional ones only when the GM says the
    /// condition holds.</summary>
    private static List<RollTerm> AdvRollMods(List<RollMod>? mods, int effect, int level, bool condition) =>
        (mods ?? new()).Where(m => condition || !m.Conditional)
            .Select(m => new RollTerm(m.Label, m.Eval(effect, level), m.Formula.AbK(m.Negative)))
            .ToList();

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

    // ── Outcomes ─────────────────────────────────────────────────────────────

    /// <summary>A jutsu's Effect counts as a Weapon rating when it attacks,
    /// plus any Weapons row. The GM can override it.</summary>
    private static int WeaponRating(AbilityProfile ability, int effect, bool maneuver, int? gmOverride) =>
        gmOverride ?? ability.WeaponAt(effect) + (ability.Kind == "jutsu" && !maneuver ? effect : 0);

    /// <summary>What a hit did. Box is null when there was no stress, or when
    /// it overflowed the track.</summary>
    private sealed record StressDealt(int Stress, int? Box, int Blocked, string? ArmorName)
    {
        public bool Overflow => Box is null && Stress > 0;
    }

    /// <summary>Stress from a hit or a counterattack: armor first (physical
    /// only), then the cap for pulled punches, then the track.</summary>
    private static StressDealt DealStress(CombatSession s, CombatEntity target, StressTrackKind track, int stress,
        string fromEntityId, bool energy = false, bool piercing = false, int? cap = null)
    {
        var (blocked, armor) = track == StressTrackKind.Physical ? ApplyArmor(s, target, stress, energy, piercing) : (0, null);
        stress -= blocked;
        if (cap is >= 0) stress = Math.Min(stress, cap.Value);
        var box = stress <= 0 ? null : target.TakeStress(track, stress, fromEntityId);
        return new StressDealt(stress, box, blocked, armor);
    }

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

    /// <summary>The stress an attack that hit deals to its target.</summary>
    private static StressDealt DealAttackStress(CombatSession s, CombatEntity attacker, CombatEntity target,
        AbilityProfile ability, int shifts, int weapon, int? cap) =>
        DealStress(s, target, CombatProfiles.TrackFor(ability.AttackKinds),
            ability.Adv?.NoStress == true ? 0 : shifts + weapon,
            attacker.Id, ability.Energy, ability.ArmorPiercing, cap);

    /// <summary>The aspect a successful maneuver places: 1 free tag, or Effect
    /// tags for a jutsu. Ambushes leave a fragile "Flat-Footed".</summary>
    private static CombatAspect ManeuverAspect(CombatSession s, CombatEntity attacker, AbilityProfile ability, int effect, string? text, bool fragile)
    {
        bool ambush = ability.AttackKinds.Contains(AttackKind.Ambush);
        var aspect = AttackAspect(s, attacker, ability, text, ambush ? "Flat-Footed" : ability.Name, fragile || ambush,
            tags: ability.Kind == "jutsu" ? Math.Max(1, effect) : 1);
        // The flag, not the text, decides when it goes: players can rename it.
        aspect.ClearsOnOwnTurn = ambush;
        return aspect;
    }

    /// <summary>The aspect a "Creates Aspect" attack puts on a target it hits
    /// (1 free tag for the attacker).</summary>
    private static CombatAspect HitAspect(CombatSession s, CombatEntity attacker, AbilityProfile ability, string? text, bool fragile) =>
        AttackAspect(s, attacker, ability, text, ability.Name, fragile, tags: 1);

    private static CombatAspect AttackAspect(CombatSession s, CombatEntity attacker, AbilityProfile ability,
        string? text, string defaultText, bool fragile, int tags) => new()
    {
        Id = Guid.NewGuid().ToString("N"),
        Text = string.IsNullOrWhiteSpace(text) ? defaultText : text.Trim(),
        IsFragile = fragile,
        Tags = new Dictionary<string, int> { [attacker.Id] = tags },
        CreatedByCharacterId = attacker.CharacterId,
        CreatedOnRound = s.Round,
        MultiTaggable = ability.Adv?.MultiTag ?? 1,
        StressAtMax = ability.Adv?.StressAtMax == true,
    };
}
