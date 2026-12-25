// ---------------------------------------------------------------------------
// CombatProfiles.cs
// Works out how a skill or jutsu behaves in combat from its tags (and, for
// jutsu, its spec sheet): how far it reaches, what kind of attack it makes,
// what it can defend against, and its weapon rating.
//
// Tag vocabulary (mirrors frontend shared/tags.ts):
//   atk:<Kind>    this ability attacks with <Kind>, which decides what the
//                 target may roll against it
//   def:<Kind>    this ability can be rolled to defend against <Kind>
//   range:<R>     Personal | Melee | Zone | <n> zones
//   weapon:<n>    Weapon:n — extra shifts of damage on a hit
//   trait:Counter    defending with it in melee counterattacks on a win
//   trait:NoCounter  attacks with it can't be counterattacked
//   role:Movement    (existing) used to move — keeps Athletics in combat lists
//
// Attack kinds and their defences (rules: Combat, Social Combat, Mental
// Combat, Genjutsu, Ambushes):
//   Melee     Athletics (dodge) or a melee combat skill — counterattack possible
//   Ranged    Athletics or a barrier; a target in the SAME zone may instead
//             defend with a melee skill, resolved as melee
//   Area      dodge only (Athletics) — e.g. zone-wide jutsu
//   Mental    Resolve — mental stress
//   Genjutsu  Alertness
//   Ambush    Stealth vs Alertness
//   Deceive / Assess / Threaten / TakeCharge / ChitChat — the social chart
//             (tagged for the social simulator; not used on the combat board)
//
// Jutsu without tags fall back to the spec sheet:
//   Range row    strain → zones (rangeStrain: (zones + 2) × 20)
//   Weapons row  extra Weapon rating on top of the cast Effect
//   AOE row      "zone"/"zones" → Area attack
//   Casting Speed "Supplemental" → costs a Supplemental action
//   Type         Attack/Maneuver attack (Melee if range ≤ -1, else Ranged);
//                Block defends against Ranged
//
// Cast effects (buffs, power-up aspects, armor, initiative) come from the
// "effects" block in FeaturesJson — see JutsuEffects.cs. A jutsu with
// effects and no atk:/def: tags is cast on units instead of rolled.
// Elements of an ability come from elem:* tags plus the jutsu's Element.
//
// Effect range (effectSpec): "ab_times" = min … round(multiplier × AB) + plus,
// capped; "fixed" = one Effect; the AB is the jutsu level's unless abSkill
// names a skill. Per-level lists (strain, range, weapons) start at the
// minimum Effect, so index 0 is Effect 0 for sheets that allow it.
// Rows that scale with Effect carry valuePerLevel (zones, weapon rating).
//
// Armor: Fire jutsu and trait:Energy attacks are energy (physical armor
// doesn't stop them); Lightning jutsu and trait:ArmorPiercing halve armor.
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.RegularExpressions;
using FatedToDie.Data;
using ItemRules = FatedToDie.Models.ItemRules;
using WeaponOption = FatedToDie.Models.WeaponOption;

namespace FatedToDie.Combat;

public enum AttackKind
{
    Melee, Ranged, Area, Mental, Genjutsu, Ambush,
    Deceive, Assess, Threaten, TakeCharge, ChitChat,
}

public enum StressTrackKind { Physical, Mental }

/// <summary>How one skill or jutsu works in combat.</summary>
public sealed record AbilityProfile
{
    /// <summary>"skill" or "jutsu".</summary>
    public required string Kind { get; init; }
    public required string Name { get; init; }
    public int? JutsuId { get; init; }

    /// <summary>What gets rolled: the skill rank, or the jutsu's level.</summary>
    public int Rank { get; init; }

    /// <summary>Range in zones at Effect 1: -2 self, -1 melee, 0 same zone,
    /// n = up to n zones away. 99 = anywhere on the board.</summary>
    public int Range { get; init; }

    /// <summary>Range per Effect level for jutsu whose range scales with
    /// Effect (index 0 = Effect 1). Null when the range is fixed.</summary>
    public int[]? RangeByEffect { get; init; }

    public List<AttackKind> AttackKinds { get; init; } = new();
    public List<AttackKind> DefendsAgainst { get; init; } = new();

    /// <summary>Weapon rating added on a hit (for jutsu, on top of Effect).</summary>
    public int Weapon { get; init; }

    /// <summary>Melee / Ranged Weapons: attacking takes a carried weapon
    /// (<see cref="Weapons"/>), whose rating and range then replace
    /// <see cref="Weapon"/> and <see cref="Range"/>.</summary>
    public bool NeedsWeapon { get; init; }
    public List<WeaponOption> Weapons { get; init; } = new();

    /// <summary>This skill used with one carried weapon.</summary>
    public AbilityProfile With(WeaponOption w) => this with { Weapon = w.Rating, Range = w.Range };

    /// <summary>Lists the carried weapons on a weapon skill; until one is
    /// picked it shows the best rating and the longest range.</summary>
    public AbilityProfile WithWeapons(IEnumerable<ItemEntity> carried)
    {
        if (!ItemRules.NeedsWeapon(Name)) return this;
        var weapons = ItemRules.WeaponsFor(Name, carried);
        return this with
        {
            NeedsWeapon = true,
            Weapons = weapons,
            Weapon = weapons.Count == 0 ? Weapon : weapons.Max(w => w.Rating),
            Range = weapons.Count == 0 ? Range : weapons.Max(w => w.Range),
        };
    }

    /// <summary>Jutsu that need handseals (rules: Weapons and Ninja Hands): every
    /// jutsu except handsealless ones and stunt actions. A unit holding a melee
    /// weapon can't use them.</summary>
    public bool NeedsHandseals { get; init; }

    /// <summary>Stunt-action jutsu: the skill whose rank is its level
    /// (features.levelSkill). Armour's mobility cost follows it.</summary>
    public string? LevelSkill { get; init; }

    /// <summary>Defending with this in melee counterattacks a losing attacker.</summary>
    public bool Counters { get; init; }

    /// <summary>Attacks with this can't be counterattacked.</summary>
    public bool NoCounter { get; init; }

    /// <summary>Usable on the combat board (physical / mental combat).</summary>
    public bool Combat { get; init; }

    public bool CanAttack { get; init; }
    public bool CanManeuver { get; init; }

    /// <summary>Action spent to use it.</summary>
    public ActionKind Action { get; init; } = ActionKind.Standard;

    /// <summary>Passive stunt bonus to rolls of this skill or jutsu
    /// (StuntBonusCalc in Models/Stunts.cs); added as its own roll line, AB
    /// unchanged.</summary>
    public int StuntBonus { get; init; }
    /// <summary>Log label for it, e.g. "Chūnin Combat Training".</summary>
    public string? StuntLabel { get; init; }

    // ---- Jutsu only --------------------------------------------------------

    public JutsuType? JutsuType { get; init; }

    /// <summary>Highest Effect that can be cast (effect range, capped by the
    /// number of costed levels).</summary>
    public int MaxEffect { get; init; }

    /// <summary>Lowest Effect (0 for sheets like "0 to AB"; usually 1).</summary>
    public int MinEffect { get; init; } = 1;

    /// <summary>Weapons rating per Effect (index 0 = MinEffect); null if fixed.</summary>
    public int[]? WeaponByEffect { get; init; }

    // Durability (rules: Jutsu Design → Durability; Attacking Objects), from
    // the jutsu's Durability row: a formula, else a per-Effect table, else a
    // fixed number of boxes. Anything that makes an object is at least 1.
    public EffectFormula? DurabilityFormula { get; init; }
    public int[]? DurabilityByEffect { get; init; }
    public int Durability { get; init; }

    /// <summary>Energy attack — physical armor doesn't stop it.</summary>
    public bool Energy { get; init; }

    /// <summary>Halves the target's armor (Lightning, armor-piercing).</summary>
    public bool ArmorPiercing { get; init; }

    /// <summary>Chakra cost per Effect level (index 0 = Effect 1).</summary>
    public int[] CpPerEffect { get; init; } = Array.Empty<int>();

    /// <summary>Strain per Effect level (index 0 = MinEffect), for time-of-use
    /// discounts; empty on older sheets.</summary>
    public int[] StrainPerEffect { get; init; } = Array.Empty<int>();

    /// <summary>What its Advantage / Disadvantage rows do (JutsuAdvantages.cs).</summary>
    public JutsuAdvantages? Adv { get; init; }

    /// <summary>Elements this ability belongs to (elem:* tags, jutsu element).
    /// Element buffs apply to rolls of matching abilities.</summary>
    public List<string> Elements { get; init; } = new();

    /// <summary>What casting it does to units; null if it's only rolled.</summary>
    public CombatEffectsSpec? Effects { get; init; }

    /// <summary>Who an area attack hits (AOE row); null = one target.</summary>
    public AreaSpec? Area { get; init; }

    /// <summary>Turns the jutsu's Duration row lasts (1 turn = 3 s); null if unknown.</summary>
    public double? DurationTurns { get; init; }

    private int Index(int effect, int length) => Math.Clamp(effect - MinEffect, 0, length - 1);

    public int RangeAt(int effect) =>
        RangeByEffect is { Length: > 0 } r ? r[Index(effect, r.Length)] : Range;

    public int CpAt(int effect) =>
        CpPerEffect.Length == 0 ? 0 : CpPerEffect[Index(effect, CpPerEffect.Length)];

    /// <summary>Whether a nearby source of its element makes it cheaper
    /// (rules: At Time of Use → Available Elemental Source, −10 strain; not
    /// for jutsu that already took Elemental Requirement).</summary>
    public bool SourceDiscount => Kind == "jutsu" && Elements.Count > 0 && Adv?.ElementalRequirement != true;

    /// <summary>CP at an Effect, with the −10 strain elemental source discount
    /// when <paramref name="source"/> applies. Strain is floored at 5 (1 CP).</summary>
    public int CpAt(int effect, bool source)
    {
        int cp = CpAt(effect);
        if (!source || !SourceDiscount || cp == 0) return cp;
        if (StrainPerEffect.Length > 0)
        {
            int strain = StrainPerEffect[Index(effect, StrainPerEffect.Length)];
            return (int)Math.Ceiling(Math.Max(5, strain - 10) / 5.0);
        }
        return Math.Max(1, cp - 2);   // no strain list: 10 strain = 2 CP
    }

    public int WeaponAt(int effect) =>
        WeaponByEffect is { Length: > 0 } w ? w[Index(effect, w.Length)] : Weapon;

    /// <summary>Durability of the object the jutsu makes at this Effect
    /// (stress boxes; TN 10 per point). Formulas use the caster's jutsu
    /// level (<see cref="Rank"/>) for level / AB.</summary>
    public int DurabilityAt(int effect) => Math.Clamp(
        DurabilityFormula is { } f ? f.Eval(effect, Rank)
        : DurabilityByEffect is { Length: > 0 } d ? d[Index(effect, d.Length)]
        : Durability, 1, Amounts.MaxDurability);

    /// <summary>The Effect actually cast: within MinEffect … MaxEffect, and
    /// always the highest for Static Effect jutsu.</summary>
    public int ClampEffect(int effect) => Adv?.StaticEffect == true
        ? Math.Max(MinEffect, MaxEffect)
        : Math.Clamp(effect, MinEffect, Math.Max(MinEffect, MaxEffect));
}

/// <summary>
/// Who an area attack / maneuver hits (rules: Jutsu Design → AOE).
///   "zone"    everyone in one zone in range (friendly fire — the GM unticks)
///   "zones"   up to Effect contiguous zones, picked by the user (the first in
///             range, the rest next to one already picked); may catch nobody.
///             Its zone block (ZoneEffectDef.OnAttack) then marks them
///   "melee"   a target plus everyone in melee with it
///   "targets" up to MaxTargets units in range
/// One attack roll; each target defends on its own.
/// </summary>
public sealed record AreaSpec
{
    public string Mode { get; init; } = "zone";
    public int? MaxTargets { get; init; }
    /// <summary>Max targets per Effect (index 0 = MinEffect) for scaling rows.</summary>
    public int[]? MaxTargetsByEffect { get; init; }
    /// <summary>"Excludes user + melee": the caster's melee partners aren't caught.</summary>
    public bool ExcludeMelee { get; init; }
    /// <summary>"Selective": units in the area may be left out.</summary>
    public bool Selective { get; init; }
}

public static class CombatProfiles
{
    public const int AnyRange = 99;

    /// <summary>Attack kinds that belong on the combat board.</summary>
    public static readonly HashSet<AttackKind> CombatKinds = new()
    {
        AttackKind.Melee, AttackKind.Ranged, AttackKind.Area,
        AttackKind.Mental, AttackKind.Genjutsu, AttackKind.Ambush,
    };

    /// <summary>Kinds that only ever place an aspect (no stress).</summary>
    private static readonly HashSet<AttackKind> ManeuverOnlyKinds = new()
    {
        AttackKind.Genjutsu, AttackKind.Ambush,
    };

    /// <summary>Aspect Bonus for a rank: +1 per 10 levels, starting at 1 (Models/Skills.cs).</summary>
    public static int Ab(int rank) => FatedToDie.Models.Skills.AspectBonusForRank(rank);

    /// <summary>Rules: 3 points of difference = 1 shift, rounding up, and a
    /// difference of 0–3 is still 1 shift.</summary>
    public static int Shifts(int difference) => Math.Max(1, (Math.Abs(difference) + 2) / 3);

    /// <summary>Zones between two zones, stepping N/E/S/W (ignores borders).</summary>
    public static int ZoneDistance(CombatZone a, CombatZone b) =>
        Math.Abs(a.Position.X - b.Position.X) + Math.Abs(a.Position.Y - b.Position.Y);

    /// <summary>Whether a target at <paramref name="distance"/> zones is in
    /// range. Self-targeting is only allowed for Personal range.</summary>
    public static bool InRange(int range, int distance, bool isSelf)
    {
        if (isSelf) return range <= -2;
        if (range <= -2) return false;
        return distance <= Math.Max(0, range);
    }

    public static StressTrackKind TrackFor(IEnumerable<AttackKind> kinds) =>
        kinds.Any(k => k is AttackKind.Mental or AttackKind.Deceive or AttackKind.Assess
                         or AttackKind.Threaten or AttackKind.TakeCharge or AttackKind.ChitChat)
            ? StressTrackKind.Mental
            : StressTrackKind.Physical;

    /// <summary>
    /// Can <paramref name="defence"/> be rolled against <paramref name="attack"/>?
    /// <paramref name="meleeExchange"/> is true when the exchange resolves as
    /// melee (so a winning melee defence can counterattack).
    /// </summary>
    public static bool CanDefend(AbilityProfile defence, AbilityProfile attack, bool sameZone, out bool meleeExchange)
    {
        meleeExchange = false;
        foreach (var k in attack.AttackKinds)
        {
            if (defence.DefendsAgainst.Contains(k))
            {
                meleeExchange = k == AttackKind.Melee && defence.Counters;
                return true;
            }
        }
        // Ranged attack on a target in the same zone: may defend as melee
        if (sameZone && attack.AttackKinds.Contains(AttackKind.Ranged) &&
            defence.DefendsAgainst.Contains(AttackKind.Melee))
        {
            meleeExchange = defence.Counters;
            return true;
        }
        return false;
    }

    // ── Skills ──────────────────────────────────────────────────────────────

    public static AbilityProfile ForSkill(string name, int rank, IReadOnlyCollection<string> tags)
    {
        var atk = KindsFrom(tags, "atk:");
        var def = KindsFrom(tags, "def:");
        var range = RangeFromTags(tags) ?? DefaultRange(atk);
        bool combat = atk.Concat(def).Any(CombatKinds.Contains) || tags.Contains("role:Movement");
        var combatAtk = atk.Where(CombatKinds.Contains).ToList();

        return new AbilityProfile
        {
            Kind = "skill",
            Name = name,
            Rank = rank,
            Elements = ElementsFromTags(tags),
            Range = range,
            AttackKinds = atk,
            DefendsAgainst = def,
            Weapon = WeaponFromTags(tags) ?? 0,
            Counters = tags.Contains("trait:Counter"),
            NoCounter = tags.Contains("trait:NoCounter"),
            Combat = combat,
            CanAttack = combatAtk.Any(k => !ManeuverOnlyKinds.Contains(k)),
            CanManeuver = combatAtk.Count > 0,
            Action = ActionKind.Standard,
        };
    }

    // ── Jutsu ───────────────────────────────────────────────────────────────

    /// <summary>Skill a stunt-action jutsu's level follows (features.levelSkill),
    /// or null for an ordinary jutsu with its own level.</summary>
    public static string? LevelSkillOf(JutsuEntity j) =>
        ParseFeatures(j.FeaturesJson)?.LevelSkill is { Length: > 0 } s ? s.Trim() : null;

    /// <param name="rankOf">The caster's rank in a skill, for sheets whose
    /// Effect range uses another skill's AB (e.g. Medical Ninjutsu).</param>
    public static AbilityProfile ForJutsu(JutsuEntity j, int level, Func<string, int>? rankOf = null)
    {
        var tags = ParseStrings(j.TagsJson);
        var features = ParseFeatures(j.FeaturesJson);
        var rows = features?.Rows ?? new();
        var cp = ParseInts(j.CpPerLevelJson);

        var rangeRow = rows.FirstOrDefault(r => Is(r, "Range"));
        int[]? rangeByEffect = null;
        int? tagRange = RangeFromTags(tags);
        int range;
        if (tagRange is not null) range = tagRange.Value;
        else if (IntsPerLevel(rangeRow) is { Length: > 0 } zones)
        {
            rangeByEffect = zones;
            range = zones[0];
        }
        else if (rangeRow?.StrainPerLevel is { Length: > 0 } per)
        {
            // Older sheets: per-level strain only, at (zones + 2) × 20
            rangeByEffect = per.Select(s => s / 20 - 2).ToArray();
            range = rangeByEffect[0];
        }
        else if (rangeRow?.Strain is int st) range = st / 20 - 2;
        else range = j.Type == FatedToDie.Common.JutsuType.Attack ? 0 : -2; // rules defaults

        var aoeRow = rows.FirstOrDefault(r => Is(r, "AOE"));
        // Cast-on-units jutsu (buffs, power-ups, armor) don't attack or block
        // unless their tags say so
        var adv = JutsuAdvantages.From(rows);
        var sheetEffects = CombatEffectsSpec.FromFeatures(j.FeaturesJson);
        // A zone block that fires with the attack picks its own zones
        // (Bleeding River): the AOE row only says "Effect Zones"
        var areaSpec = sheetEffects?.Zone is { OnAttack: true } ? new AreaSpec { Mode = "zones" } : AreaFrom(aoeRow, tags);
        bool area = areaSpec?.Mode is "zone" or "zones";
        // Skill Bonus rows on a jutsu that otherwise only attacks are a cast
        // effect too, but only make it cast-only when nothing says it rolls
        bool rolls = tags.Any(t => t.StartsWith("atk:") || t.StartsWith("def:"))
                     || j.Type is FatedToDie.Common.JutsuType.Attack or FatedToDie.Common.JutsuType.Maneuver or FatedToDie.Common.JutsuType.Block;
        var effects = sheetEffects is not null || !rolls ? adv.Apply(sheetEffects) : sheetEffects;
        // Push-on-hit and persistent attacks (Water Whip) still roll
        bool castOnly = sheetEffects?.Cast == true || (effects is not null && !rolls && effects.Cast);

        var atk = KindsFrom(tags, "atk:");
        if (atk.Count == 0 && !castOnly && j.Type is FatedToDie.Common.JutsuType.Attack or FatedToDie.Common.JutsuType.Maneuver)
            atk.Add(area ? AttackKind.Area : range <= -1 ? AttackKind.Melee : AttackKind.Ranged);

        var def = KindsFrom(tags, "def:");
        if (def.Count == 0 && !castOnly && j.Type == FatedToDie.Common.JutsuType.Block)
            def.Add(AttackKind.Ranged);

        // Durability row; a sheet from before the merge may still carry its
        // formula on the construct effect instead
        var durRow = rows.FirstOrDefault(r => Is(r, "Durability"));
        var durByEffect = durRow?.Formula is null ? IntsPerLevel(durRow) : null;
        var durFixed = LeadingInt(durRow?.Value) ?? 0;
        var durFormula = durRow?.Formula
            ?? (durByEffect is null && durFixed <= 0 ? sheetEffects?.Construct?.Durability : null);

        var weaponsRow = rows.FirstOrDefault(r => Is(r, "Weapons") || Is(r, "Weapon"));
        var weaponByEffect = IntsPerLevel(weaponsRow);
        var weapon = WeaponFromTags(tags)
            ?? weaponByEffect?.FirstOrDefault()
            ?? LeadingInt(weaponsRow?.Value)
            ?? 0;

        // "Disallows counterattack" etc. come through adv; a plain text match
        // used to catch "Allows same-zone counterattack" too
        bool noCounter = tags.Contains("trait:NoCounter") || adv.NoCounter
            || j.Type == FatedToDie.Common.JutsuType.Maneuver;  // maneuvers can't be counterattacked

        bool supplemental = rows.Any(r => Is(r, "Casting Speed") &&
            (r.Value ?? "").Contains("Supplemental", StringComparison.OrdinalIgnoreCase));

        var elements = ElementsFromTags(tags);
        if (j.Element != FatedToDie.Common.JutsuElement.None && !elements.Contains(j.Element.ToString()))
            elements.Add(j.Element.ToString());

        var durationRow = rows.FirstOrDefault(r => Is(r, "Duration"));

        var combatAtk = atk.Where(CombatKinds.Contains).ToList();
        var (minEffect, maxEffect) = EffectRange(features?.EffectSpec, level, rankOf);
        if (cp.Length > 0) maxEffect = Math.Min(maxEffect, minEffect + cp.Length - 1);

        return new AbilityProfile
        {
            Kind = "jutsu",
            Name = j.Name,
            JutsuId = j.Id,
            Rank = level,
            Range = range,
            RangeByEffect = rangeByEffect,
            AttackKinds = atk,
            DefendsAgainst = def,
            Weapon = weapon,
            Counters = tags.Contains("trait:Counter"),
            NoCounter = noCounter,
            Combat = j.Type != FatedToDie.Common.JutsuType.Utility
                     || castOnly
                     // Used from their own buttons, so the panel must list them
                     || sheetEffects is { Rejuvenate: not null } or { BendSpace: not null }
                     || atk.Concat(def).Any(CombatKinds.Contains),
            CanAttack = j.Type != FatedToDie.Common.JutsuType.Maneuver &&
                        combatAtk.Any(k => !ManeuverOnlyKinds.Contains(k)),
            // A Maneuver-type jutsu that only has cast effects (Strength of the
            // Storm) is cast, not rolled against its target
            CanManeuver = (j.Type == FatedToDie.Common.JutsuType.Maneuver && (!castOnly || combatAtk.Count > 0)) ||
                          combatAtk.Any(ManeuverOnlyKinds.Contains),
            Action = supplemental ? ActionKind.Supplemental : ActionKind.Standard,
            JutsuType = j.Type,
            MaxEffect = Math.Max(minEffect, maxEffect),
            MinEffect = minEffect,
            WeaponByEffect = WeaponFromTags(tags) is null ? weaponByEffect : null,
            DurabilityFormula = durFormula,
            DurabilityByEffect = durByEffect,
            Durability = durFixed,
            CpPerEffect = cp,
            Elements = elements,
            Energy = tags.Contains("trait:Energy") || elements.Contains("Fire"),
            ArmorPiercing = tags.Contains("trait:ArmorPiercing") || elements.Contains("Lightning") || adv.ArmorPiercing,
            Effects = effects,
            Area = castOnly || (combatAtk.Count == 0) || areaSpec is null ? null
                 : areaSpec with { ExcludeMelee = adv.ExcludeMelee, Selective = adv.Selective },
            StrainPerEffect = ParseInts(j.StrainPerLevelJson),
            Adv = adv,
            NeedsHandseals = !adv.Handsealless && !tags.Any(t => string.Equals(t, "stunt:Action", StringComparison.OrdinalIgnoreCase)),
            DurationTurns = DurationTurns(durationRow?.Value),
        };
    }

    // ── Tag helpers ─────────────────────────────────────────────────────────

    private static List<AttackKind> KindsFrom(IEnumerable<string> tags, string prefix) =>
        tags.Where(t => t.StartsWith(prefix, StringComparison.Ordinal))
            .Select(t => Enum.TryParse<AttackKind>(t[prefix.Length..], out var k) ? k : (AttackKind?)null)
            .Where(k => k is not null).Select(k => k!.Value)
            .Distinct().ToList();

    private static int? RangeFromTags(IEnumerable<string> tags)
    {
        foreach (var t in tags)
        {
            if (!t.StartsWith("range:", StringComparison.Ordinal)) continue;
            var v = t["range:".Length..];
            switch (v)
            {
                case "Personal": return -2;
                case "Melee":    return -1;
                case "Zone":     return 0;
                case "Any":      return AnyRange;
            }
            if (int.TryParse(v, out var n)) return n;
        }
        return null;
    }

    /// <summary>
    /// Lowest and highest castable Effect from the sheet's effect range
    /// (rules: Jutsu Design — "1 to AB" by default; sheets also use ½AB,
    /// 1.5AB, 2AB, AB+4, a fixed Effect, "0 to AB" and caps like "max 3").
    /// </summary>
    public static (int Min, int Max) EffectRange(EffectSpecJson? spec, int level, Func<string, int>? rankOf)
    {
        if (spec is null) return (1, Ab(level));
        int min = spec.Min is 0 ? 0 : 1;
        if (string.Equals(spec.RangeType, "fixed", StringComparison.OrdinalIgnoreCase))
        {
            int f = Math.Max(0, spec.Fixed ?? 1);
            return (f, f);
        }
        int sourceRank = !string.IsNullOrWhiteSpace(spec.AbSkill) && rankOf is not null ? rankOf(spec.AbSkill!) : level;
        int max = Ab(sourceRank);
        if (string.Equals(spec.RangeType, "ab_times", StringComparison.OrdinalIgnoreCase))
        {
            double m = spec.Multiplier is > 0 ? spec.Multiplier.Value : 1;
            double raw = m * Ab(sourceRank);
            max = string.Equals(spec.Rounding, "up", StringComparison.OrdinalIgnoreCase)
                ? (int)Math.Ceiling(raw - 1e-9) : (int)Math.Floor(raw + 1e-9);
            max += spec.Plus ?? 0;
        }
        if (spec.Cap is int cap && cap > 0) max = Math.Min(max, cap);
        return (min, Math.Max(min, max));
    }

    /// <summary>
    /// Reads the AOE row: "entire zone" / "zones" → zone; "target + melee" →
    /// melee; "N specific targets" → targets. A row that scales with Effect
    /// uses its description, or its numeric values as target counts. An
    /// atk:Area tag with no AOE row means the whole zone.
    /// </summary>
    private static AreaSpec? AreaFrom(FeatureRow? row, IReadOnlyCollection<string> tags)
    {
        var text = $"{row?.Value} {row?.Label}";
        if (row?.ValuePerLevel is { Count: > 0 } vals)
            text += " " + string.Join(" ", vals.Select(v => v.ToString()));
        if (row is not null)
        {
            if (Regex.IsMatch(text, @"\bzones?\b", RegexOptions.IgnoreCase)) return new AreaSpec { Mode = "zone" };
            if (Regex.IsMatch(text, @"\+\s*melee|in melee", RegexOptions.IgnoreCase)) return new AreaSpec { Mode = "melee" };
            var m = Regex.Match(text, @"(\d+)\s+(specific\s+)?targets", RegexOptions.IgnoreCase);
            if (m.Success) return new AreaSpec { Mode = "targets", MaxTargets = int.Parse(m.Groups[1].Value) };
            if (row.StrainPerLevel is { Length: > 0 } && IntsPerLevel(row) is { Length: > 0 } counts)
                return new AreaSpec { Mode = "targets", MaxTargets = counts[0], MaxTargetsByEffect = counts };
            if (row.StrainPerLevel is { Length: > 0 }) return new AreaSpec { Mode = "zone" };
        }
        return tags.Contains("atk:Area") ? new AreaSpec { Mode = "zone" } : null;
    }

    /// <summary>Integer values per Effect level on a row (valuePerLevel), if any.</summary>
    private static int[]? IntsPerLevel(FeatureRow? row)
    {
        if (row?.ValuePerLevel is not { Count: > 0 } vals) return null;
        var ints = new List<int>();
        foreach (var v in vals)
        {
            if (v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n)) ints.Add(n);
            else if (v.ValueKind == JsonValueKind.String && LeadingInt(v.GetString()) is int m) ints.Add(m);
            else return null;
        }
        return ints.ToArray();
    }

    private static List<string> ElementsFromTags(IEnumerable<string> tags) =>
        tags.Where(t => t.StartsWith("elem:", StringComparison.Ordinal))
            .Select(t => t["elem:".Length..]).Distinct().ToList();

    /// <summary>
    /// Duration row label → combat turns, mirroring TIME_LADDER in the
    /// frontend's jutsuCalc.ts (1 turn = 3 s). Only the rungs that matter in
    /// a fight are listed; anything longer is null, the whole fight. (Never
    /// infinity: JSON can't carry it, and the whole abilities answer failed.)
    /// </summary>
    private static double? DurationTurns(string? label)
    {
        if (string.IsNullOrWhiteSpace(label)) return null;
        var l = label.ToLowerInvariant();
        if (l.StartsWith("an instant")) return 0.033;
        if (l.StartsWith("seconds"))    return 1;
        if (l.StartsWith("half a minute")) return 10;
        if (l.StartsWith("a minute"))   return 20;
        if (l.StartsWith("several minutes")) return 63;
        if (l.StartsWith("10 minutes")) return 200;
        return null;
    }

    private static int? WeaponFromTags(IEnumerable<string> tags)
    {
        foreach (var t in tags)
            if (t.StartsWith("weapon:", StringComparison.Ordinal) && int.TryParse(t["weapon:".Length..], out var n))
                return n;
        return null;
    }

    /// <summary>Range when no range tag is set, from the attack kind.</summary>
    private static int DefaultRange(List<AttackKind> atk)
    {
        if (atk.Contains(AttackKind.Ambush)) return AnyRange;
        if (atk.Contains(AttackKind.Ranged)) return 2;  // rules: thrown up to 2 zones
        if (atk.Contains(AttackKind.Melee))  return -1;
        return 0;
    }

    // ── JSON helpers ────────────────────────────────────────────────────────

    public sealed class FeatureRow
    {
        public string? Key { get; set; }
        public string? Label { get; set; }
        public string? Value { get; set; }
        public int? Strain { get; set; }
        public int[]? StrainPerLevel { get; set; }
        /// <summary>Value per Effect level (zones, boxes, weapon rating, text).</summary>
        public List<JsonElement>? ValuePerLevel { get; set; }
        /// <summary>Advantage / disadvantage preset id (JutsuAdvantages.cs).</summary>
        public string? Preset { get; set; }
        /// <summary>Preset params (skills, amount, who) for Skill Bonus / Penalty.</summary>
        public JsonElement? Params { get; set; }
        /// <summary>Durability row in formula mode (k×Effect, level÷k, k×AB, flat).</summary>
        public EffectFormula? Formula { get; set; }
    }

    /// <summary>effectSpec in FeaturesJson (features/jutsu/lib/jutsuCalc.ts → EffectSpec).</summary>
    public sealed class EffectSpecJson
    {
        public string? RangeType { get; set; }
        public double? Multiplier { get; set; }
        public string? Rounding { get; set; }
        public int? Plus { get; set; }
        public int? Min { get; set; }
        public int? Cap { get; set; }
        public int? Fixed { get; set; }
        public string? AbSkill { get; set; }
    }

    private sealed class Features
    {
        /// <summary>Stunt-action jutsu: the skill whose rank is the jutsu's
        /// level (Kamui's actions use Resolve, Vampiric Dew's its own skill).</summary>
        public string? LevelSkill { get; set; }
        public List<FeatureRow>? Rows { get; set; }
        public EffectSpecJson? EffectSpec { get; set; }
    }

    private static Features? ParseFeatures(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<Features>(json, Lenient); }
        catch (JsonException) { return null; }
    }

    private static readonly JsonSerializerOptions Lenient = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString,
    };

    private static bool Is(FeatureRow r, string key) =>
        string.Equals(r.Key, key, StringComparison.OrdinalIgnoreCase);

    public static List<string> ParseStrings(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return JsonSerializer.Deserialize<List<string>>(json) ?? new(); }
        catch (JsonException) { return new(); }
    }

    private static int[] ParseInts(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return Array.Empty<int>();
        try { return JsonSerializer.Deserialize<int[]>(json, Lenient) ?? Array.Empty<int>(); }
        catch (JsonException) { return Array.Empty<int>(); }
    }

    private static int? LeadingInt(string? s)
    {
        if (s is null) return null;
        var m = Regex.Match(s, @"-?\d+");
        return m.Success ? int.Parse(m.Value) : null;
    }
}
