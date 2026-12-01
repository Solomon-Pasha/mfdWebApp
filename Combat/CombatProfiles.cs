// ---------------------------------------------------------------------------
// CombatProfiles.cs
// Works out how a skill or jutsu behaves in combat from its tags (and, for
// jutsu, its spec sheet): how far it reaches, what kind of attack it makes,
// what it can defend against, and its weapon rating.
//
// Tag vocabulary (mirrors frontend lib/tags.ts):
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
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.RegularExpressions;
using FatedToDie.Data;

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

    // ---- Jutsu only --------------------------------------------------------

    public JutsuType? JutsuType { get; init; }

    /// <summary>Highest Effect that can be cast: the jutsu's AB, capped by
    /// the number of costed levels.</summary>
    public int MaxEffect { get; init; }

    /// <summary>Chakra cost per Effect level (index 0 = Effect 1).</summary>
    public int[] CpPerEffect { get; init; } = Array.Empty<int>();

    public int RangeAt(int effect) =>
        RangeByEffect is { Length: > 0 } r ? r[Math.Clamp(effect, 1, r.Length) - 1] : Range;

    public int CpAt(int effect) =>
        CpPerEffect.Length == 0 ? 0 : CpPerEffect[Math.Clamp(effect, 1, CpPerEffect.Length) - 1];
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

    /// <summary>Aspect Bonus for a rank: +1 per 10 levels, starting at 1.</summary>
    public static int Ab(int rank) => 1 + Math.Max(0, rank) / 10;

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

    public static AbilityProfile ForJutsu(JutsuEntity j, int level)
    {
        var tags = ParseStrings(j.TagsJson);
        var rows = ParseRows(j.FeaturesJson);
        var cp = ParseInts(j.CpPerLevelJson);

        var rangeRow = rows.FirstOrDefault(r => Is(r, "Range"));
        int[]? rangeByEffect = null;
        int? tagRange = RangeFromTags(tags);
        int range;
        if (tagRange is not null) range = tagRange.Value;
        else if (rangeRow?.StrainPerLevel is { Length: > 0 } per)
        {
            rangeByEffect = per.Select(s => s / 20 - 2).ToArray();
            range = rangeByEffect[0];
        }
        else if (rangeRow?.Strain is int st) range = st / 20 - 2;
        else range = j.Type == FatedToDie.Common.JutsuType.Attack ? 0 : -2; // rules defaults

        bool area = rows.Any(r => Is(r, "AOE") &&
            Regex.IsMatch(r.Value ?? r.Label ?? "", @"\bzones?\b", RegexOptions.IgnoreCase));

        var atk = KindsFrom(tags, "atk:");
        if (atk.Count == 0 && j.Type is FatedToDie.Common.JutsuType.Attack or FatedToDie.Common.JutsuType.Maneuver)
            atk.Add(area ? AttackKind.Area : range <= -1 ? AttackKind.Melee : AttackKind.Ranged);

        var def = KindsFrom(tags, "def:");
        if (def.Count == 0 && j.Type == FatedToDie.Common.JutsuType.Block)
            def.Add(AttackKind.Ranged);

        var weapon = WeaponFromTags(tags)
            ?? rows.Where(r => Is(r, "Weapons") || Is(r, "Weapon"))
                   .Select(r => LeadingInt(r.Value)).FirstOrDefault(v => v is not null)
            ?? 0;

        bool noCounter = tags.Contains("trait:NoCounter")
            || j.Type == FatedToDie.Common.JutsuType.Maneuver   // maneuvers can't be counterattacked
            || rows.Any(r => (r.Label ?? r.Value ?? "").Contains("counterattack", StringComparison.OrdinalIgnoreCase))
            || (j.FeaturesJson?.Contains("counterattack", StringComparison.OrdinalIgnoreCase) ?? false);

        bool supplemental = rows.Any(r => Is(r, "Casting Speed") &&
            (r.Value ?? "").Contains("Supplemental", StringComparison.OrdinalIgnoreCase));

        var combatAtk = atk.Where(CombatKinds.Contains).ToList();
        int maxEffect = Ab(level);
        if (cp.Length > 0) maxEffect = Math.Min(maxEffect, cp.Length);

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
                     || atk.Concat(def).Any(CombatKinds.Contains),
            CanAttack = j.Type != FatedToDie.Common.JutsuType.Maneuver &&
                        combatAtk.Any(k => !ManeuverOnlyKinds.Contains(k)),
            CanManeuver = j.Type == FatedToDie.Common.JutsuType.Maneuver ||
                          combatAtk.Any(ManeuverOnlyKinds.Contains),
            Action = supplemental ? ActionKind.Supplemental : ActionKind.Standard,
            JutsuType = j.Type,
            MaxEffect = Math.Max(1, maxEffect),
            CpPerEffect = cp,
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
    }

    private sealed class Features
    {
        public List<FeatureRow>? Rows { get; set; }
    }

    private static readonly JsonSerializerOptions Lenient = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString,
    };

    private static bool Is(FeatureRow r, string key) =>
        string.Equals(r.Key, key, StringComparison.OrdinalIgnoreCase);

    private static List<FeatureRow> ParseRows(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return JsonSerializer.Deserialize<Features>(json, Lenient)?.Rows ?? new(); }
        catch (JsonException) { return new(); }
    }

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
