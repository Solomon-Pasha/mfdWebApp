// ---------------------------------------------------------------------------
// Stunts.cs
// Shapes stored inside StuntEntity's JSON columns, the stunt entries on a
// character sheet, and the rules checks the stunt controller runs
// (rules: Stunts; Buff Stacking → combination stunts).
// Mirrored by my-ftd-app/src/lib/stunts.ts — change both together.
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.Json.Nodes;

namespace FatedToDie.Models;

/// <summary>
/// Stunt tag ids (TagsJson). Bloodlines are stunts carrying the bloodline
/// tag: a bloodline requirement is a stunt requirement on one of them, and
/// a character "has" a bloodline by holding that stunt. Mirrors shared/tags.ts.
/// </summary>
public static class StuntTags
{
    public const string Bloodline = "stunt:Bloodline";
    public const string Combination = "stunt:Combination";
    public const string MartialArt = "stunt:MartialArt";
    public const string NotPurchasable = "stunt:NotPurchasable";
    public const string Repeatable = "stunt:Repeatable";
    public const string Draft = "stunt:Draft";
    /// <summary>On a jutsu: a stunt's action (Kamui: Space Stretch). No XP of
    /// its own; its level follows features.levelSkill.</summary>
    public const string Action = "stunt:Action";
}

public static class StuntCategories
{
    public static readonly string[] All =
    {
        "General", "Combat", "Combination", "Ninjutsu", "Sealing", "Summoning",
        "Social", "Knowledge", "Physical", "Bloodline", "Other",
    };
}

/// <summary>
/// Minimum rank in a skill, or in any one of AnyOf ("Level 20 in one of
/// Taijutsu, Melee Weapons, Ranged Weapons" — General Combat Training).
/// With AnyOf set, Skill is just the display label.
/// </summary>
public sealed record SkillRequirement
{
    public string Skill { get; init; } = "";
    public int MinRank { get; init; }
    public List<string>? AnyOf { get; init; }
}

/// <summary>
/// A jutsu requirement: a specific jutsu (JutsuId; Name kept so the text
/// survives a deletion), or Count jutsu of an element at MinLevel+. Element
/// "Any" means "of one element, whichever you choose" (Elemental
/// Specializations: "3x techniques level 20 or above in your chosen
/// element"). MinLevel 0/null = just knowing it; Count null = 1.
/// </summary>
public sealed record JutsuRequirement
{
    public int? JutsuId { get; init; }
    public string? Name { get; init; }
    public string? Element { get; init; }
    public int? MinLevel { get; init; }
    public int? Count { get; init; }
}

public sealed record StuntRequirement
{
    public int StuntId { get; init; }
    public string? Name { get; init; }
}

public sealed record StuntPrerequisites
{
    public List<SkillRequirement> Skills { get; init; } = new();
    public List<JutsuRequirement> Jutsu { get; init; } = new();
    public List<StuntRequirement> Stunts { get; init; } = new();
    /// <summary>Requirements the app can't check (QM approval, a teacher…).</summary>
    public string? Other { get; init; }
}

/// <summary>One ability a combination stunt lets stack on a roll.</summary>
public sealed record CombinationPart
{
    /// <summary>"jutsu" (a specific technique), "element" (any jutsu of it), "other" (seal, style…).</summary>
    public string Kind { get; init; } = "other";
    public int? JutsuId { get; init; }
    public string? Element { get; init; }
    public string Label { get; init; } = "";
}

/// <summary>
/// The structured part of what a stunt does. Buffs use the jutsu BuffDef
/// shape (features/combat/lib/types.ts) and are kept as raw JSON so the two never drift.
/// </summary>
public sealed record StuntEffect
{
    public JsonArray? Buffs { get; init; }
    /// <summary>Combination stunt: the 2 or 3 abilities that may stack on one roll.</summary>
    public List<CombinationPart>? Combines { get; init; }
    /// <summary>Skills this stunt lets a character buy (Sealsmith → Sealing).</summary>
    public List<string>? UnlocksSkills { get; init; }
    /// <summary>Passive bonuses to skill levels (see <see cref="StuntBonusGroup"/>).</summary>
    public List<StuntBonusGroup>? Bonuses { get; init; }
}

/// <summary>
/// A passive stunt bonus (owner's formula, Dec 2026):
///   (Highest | Lowest) of a list of {
///     (+/−) N × (skill level | AB) to (Skill), capped by n × (skill level)
///   }
/// Each term gives a value for each of its target skills; for one target
/// the group keeps the highest (or lowest) of its terms. Groups add up, also
/// across stunts. Example — Chūnin Combat Training: highest of +¼ Taijutsu
/// level to Melee / Ranged, +¼ Melee to Taijutsu / Ranged, +¼ Ranged to
/// Taijutsu / Melee, each capped so the total stays ≤ 1 × the source level.
/// A group with a Condition ("while in water") is shown but never applied
/// automatically. Groups sharing a Stack name don't add up: only the largest
/// counts (Chūnin Combat Training replaces Genin's, it doesn't add to it).
/// </summary>
public sealed record StuntBonusGroup
{
    /// <summary>"highest" (default) or "lowest".</summary>
    public string Pick { get; init; } = "highest";
    public string? Condition { get; init; }
    public string? Stack { get; init; }
    public List<StuntBonusTerm> Terms { get; init; } = new();
}

public sealed record StuntBonusTerm
{
    public bool Negative { get; init; }
    /// <summary>N: the multiplier (or the flat amount for basis "flat").</summary>
    public double K { get; init; }
    /// <summary>"level" (N × source level), "ab" (N × source AB) or "flat" (N).</summary>
    public string Basis { get; init; } = "level";
    /// <summary>Skill whose level / AB is used; empty = the target itself.</summary>
    public string? Source { get; init; }
    /// <summary>What gets the bonus. Each entry is a skill name,
    /// "category:&lt;skill category&gt;" (category:combat, category:physical…),
    /// or "tag:&lt;tag id&gt;" — every skill or jutsu carrying that tag
    /// (tag:role:Combat, tag:elem:Fire; an elem: tag also matches jutsu of
    /// that element). See <see cref="StuntBonusCalc.TargetMatches"/>.</summary>
    public List<string> Targets { get; init; } = new();
    /// <summary>"down" (default), "up" or "nearest".</summary>
    public string Round { get; init; } = "down";
    public StuntBonusCap? Cap { get; init; }
}

/// <summary>Cap of n × a skill's level (empty skill = the term's source).
/// "total": target level + bonus ≤ cap (never below +0); "bonus": the bonus
/// itself ≤ cap.</summary>
public sealed record StuntBonusCap
{
    public double K { get; init; } = 1;
    public string? Skill { get; init; }
    public string Applies { get; init; } = "total";
}

/// <summary>A skill or jutsu a bonus might apply to. Rank is its base
/// rank (skill) or level (jutsu). Category is the skill's category
/// (combat, physical…); Element the jutsu's element.</summary>
public sealed record BonusSubject(string Name, string Kind, int Rank, string? Category,
    IReadOnlyCollection<string> Tags, string? Element = null)
{
    public static BonusSubject Skill(string name, int rank, string? category, IReadOnlyCollection<string> tags) =>
        new(name, "skill", rank, category, tags);
    public static BonusSubject Jutsu(string name, int level, string element, IReadOnlyCollection<string> tags) =>
        new(name, "jutsu", level, null, tags, element == "None" ? null : element);
}

/// <summary>One stunt's contribution to one skill or jutsu.</summary>
public sealed record StuntBonusPart(string Stunt, int Value, string Detail);

/// <summary>What the bonus calculation needs to know about a sheet.</summary>
public sealed record StuntSheetFacts
{
    /// <summary>Base skill ranks (case-insensitive names), without stunt bonuses.</summary>
    public required Func<string, int> RankOf { get; init; }
    public List<(int JutsuId, string Element, int Level)> Jutsu { get; init; } = new();
    public HashSet<int> StuntIds { get; init; } = new();
}

public static class StuntBonusCalc
{
    public static int Ab(int rank) => Skills.AspectBonusForRank(rank);

    static int Round(double v, string mode) => mode switch
    {
        "up" => Amounts.Clamp(Math.Ceiling(v - 1e-9)),
        "nearest" => Amounts.Clamp(Math.Round(v, MidpointRounding.AwayFromZero)),
        _ => Amounts.Clamp(Math.Floor(v + 1e-9)),
    };

    static bool Same(string? a, string? b) => string.Equals(a?.Trim(), b?.Trim(), StringComparison.OrdinalIgnoreCase);

    /// <summary>A target token's prefix for a skill category.</summary>
    public const string CategoryPrefix = "category:";
    /// <summary>A target token's prefix for a tag id (TagsJson).</summary>
    public const string TagPrefix = "tag:";

    /// <summary>Does a target token pick out this skill or jutsu? Skill names
    /// match skills only (a jutsu named like a skill doesn't count).</summary>
    public static bool TargetMatches(string token, BonusSubject s)
    {
        var t = token.Trim();
        if (t.StartsWith(CategoryPrefix, StringComparison.OrdinalIgnoreCase))
            return s.Kind == "skill" && Same(t[CategoryPrefix.Length..], s.Category);
        if (t.StartsWith(TagPrefix, StringComparison.OrdinalIgnoreCase))
        {
            var tag = t[TagPrefix.Length..].Trim();
            if (s.Tags.Any(x => Same(x, tag))) return true;
            // elem:Fire also covers a Fire jutsu that isn't tagged
            return tag.StartsWith("elem:", StringComparison.OrdinalIgnoreCase) && Same(tag[5..], s.Element);
        }
        return s.Kind == "skill" && Same(t, s.Name);
    }

    /// <summary>A term's value for one target, from base ranks (other stunt
    /// bonuses never feed into it, so bonuses can't chain). An empty source
    /// or cap skill means the target itself (a jutsu: its level).</summary>
    public static int TermValue(StuntBonusTerm t, BonusSubject target, Func<string, int> rankOf)
    {
        int RankOf(string? skill) => string.IsNullOrWhiteSpace(skill) ? target.Rank : rankOf(skill!);
        int src = RankOf(t.Source);
        double raw = t.Basis switch
        {
            "flat" => t.K,
            "ab" => t.K * Ab(src),
            _ => t.K * src,
        };
        int v = Math.Max(0, Round(raw, t.Round ?? "down"));
        if (t.Cap is { } cap)
        {
            int capRank = string.IsNullOrWhiteSpace(cap.Skill) ? src : rankOf(cap.Skill!);
            int limit = Amounts.Clamp(Math.Floor(cap.K * capRank + 1e-9));
            v = cap.Applies == "bonus" ? Math.Min(v, limit) : Math.Min(v, Math.Max(0, limit - target.Rank));
        }
        return t.Negative ? -v : v;
    }

    /// <summary>A group's value for a target; null if no term targets it.</summary>
    public static int? GroupValue(StuntBonusGroup g, BonusSubject target, Func<string, int> rankOf)
    {
        var values = g.Terms.Where(t => t.Targets.Any(x => TargetMatches(x, target)))
            .Select(t => TermValue(t, target, rankOf)).ToList();
        if (values.Count == 0) return null;
        return g.Pick == "lowest" ? values.Min() : values.Max();
    }

    /// <summary>Every unconditional bonus to <paramref name="target"/> from
    /// these stunts (whose requirements the caller has already checked).</summary>
    public static List<StuntBonusPart> For(BonusSubject target, IEnumerable<(string Name, StuntEffect Effect)> stunts,
        Func<string, int> rankOf)
    {
        var parts = new List<StuntBonusPart>();
        var stacked = new Dictionary<string, StuntBonusPart>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, effect) in stunts)
            foreach (var g in effect.Bonuses ?? new())
            {
                if (!string.IsNullOrWhiteSpace(g.Condition)) continue;
                if (GroupValue(g, target, rankOf) is not int v || v == 0) continue;
                var part = new StuntBonusPart(name, v, g.Terms.Count > 1 ? g.Pick : "");
                if (string.IsNullOrWhiteSpace(g.Stack)) parts.Add(part);
                else if (!stacked.TryGetValue(g.Stack!, out var best) || Math.Abs(v) >= Math.Abs(best.Value))
                    stacked[g.Stack!] = part;
            }
        parts.AddRange(stacked.Values);
        return parts;
    }

    /// <summary>
    /// Whether the checkable requirements are met (mirrors checkRequirements
    /// in features/stunts/lib/stunts.ts). "Other" text can't be checked and doesn't count.
    /// A stunt whose requirements aren't met gives no bonus.
    /// </summary>
    public static bool RequirementsMet(StuntPrerequisites pre, StuntSheetFacts sheet)
    {
        foreach (var r in pre.Skills)
        {
            var names = r.AnyOf is { Count: > 0 } a ? a : new List<string> { r.Skill };
            if (!names.Any(n => sheet.RankOf(n) >= r.MinRank)) return false;
        }
        foreach (var r in pre.Jutsu)
        {
            int min = r.MinLevel ?? 0;
            if (r.JutsuId is int id)
            {
                if (!sheet.Jutsu.Any(j => j.JutsuId == id && j.Level >= min)) return false;
                continue;
            }
            int need = r.Count ?? 1;
            var ok = sheet.Jutsu.Where(j => j.Level >= min && j.Element != "None");
            bool met = r.Element == "Any"
                ? ok.GroupBy(j => j.Element).Any(g => g.Count() >= need)
                : ok.Count(j => Same(j.Element, r.Element)) >= need;
            if (!met) return false;
        }
        return pre.Stunts.All(r => sheet.StuntIds.Contains(r.StuntId));
    }
}

/// <summary>A stunt a character has bought, as stored in the sheet (DataJson).</summary>
public sealed record CharacterStunt
{
    public int StuntId { get; init; }
    /// <summary>Copied from the registry at save time so snapshots stay readable.</summary>
    public string Name { get; init; } = "";
    public int XpCost { get; init; }
    public string? Note { get; init; }
}

public static class StuntRules
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>Combination stunt cost (Buff Stacking, point 6): 2 buffs 100 XP, 3 buffs 200 XP.</summary>
    public static int CombinationCost(int parts) => parts <= 2 ? 100 : 200;

    public static StuntPrerequisites ParsePrerequisites(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return JsonSerializer.Deserialize<StuntPrerequisites>(json, Json) ?? new(); }
        catch (JsonException) { return new(); }
    }

    public static List<string> ParseTags(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return JsonSerializer.Deserialize<List<string>>(json, Json) ?? new(); }
        catch (JsonException) { return new(); }
    }

    public static StuntEffect ParseEffect(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return JsonNulls.Strip(JsonNode.Parse(json)).Deserialize<StuntEffect>(Json) ?? new(); }
        catch (Exception e) when (e is JsonException or ArgumentException) { return new(); } // ArgumentException: repeated key
    }

    /// <summary>
    /// Rule problems with a combination stunt (Buff Stacking, point 5):
    /// 2 or 3 abilities, never two jutsu of the same element. Returns
    /// (reason, message) or null.
    /// </summary>
    public static (string Reason, string Message)? CheckCombination(StuntEffect effect, int xpCost,
        Func<int, string?> elementOfJutsu)
    {
        var parts = effect.Combines;
        if (parts is null || parts.Count == 0) return null;
        if (parts.Count < 2)
            return ("combination-too-small", "A combination stunt combines at least two abilities.");
        if (parts.Count > 3)
            return ("combination-too-large",
                "A single roll may not benefit from more than three abilities (Buff Stacking 5.3).");

        var elements = parts
            .Select(p => p.Kind == "element" ? p.Element
                : p.Kind == "jutsu" && p.JutsuId is int id ? elementOfJutsu(id) : null)
            .Where(e => !string.IsNullOrEmpty(e) && e != "None")
            .ToList();
        var dup = elements.GroupBy(e => e).FirstOrDefault(g => g.Count() > 1);
        if (dup is not null)
            return ("combination-same-element",
                $"A roll can't benefit from two {dup.Key} jutsu (Buff Stacking 5.4).");

        var expected = CombinationCost(parts.Count);
        if (xpCost != expected)
            return ("combination-cost",
                $"A stunt combining {parts.Count} buffs costs {expected} XP (Buff Stacking 6).");
        return null;
    }
}
