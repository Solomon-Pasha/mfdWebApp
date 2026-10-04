// ---------------------------------------------------------------------------
// Skills.cs
// Skill registry for Fated to Die.
//
// Skills are represented as plain strings (SkillName = string, via a using
// alias) rather than an enum, so homebrew/custom skills (specializations
// like "Craftsmanship (Calligraphy)", new jutsu-as-skills, etc.) can be
// added without touching this file or any type elsewhere. The canonical
// skill list from the rules doc is provided below as a readonly array +
// HashSet for validation/autocomplete, but nothing downstream requires a
// skill name to be a member of it.
// ---------------------------------------------------------------------------

// Project-wide usings (System, System.Collections.Generic,
// System.Collections.Immutable, and the SkillName=string alias) come from
// GlobalUsings.cs and are available here without local using directives.

namespace FatedToDie.Models;

public static class Skills
{
    /// <summary>
    /// The canonical skill list from the rules document. Useful for
    /// autocomplete in character builder UI and for an "is this a known
    /// skill" check, but characters are free to have skills outside this
    /// list (specializations, homebrew, individual jutsu/genjutsu treated
    /// as skills).
    /// </summary>
    public static readonly ImmutableArray<string> Canonical = ImmutableArray.Create(
        "Alertness",
        "Athletics",
        "Chakra Reserves",      // double cost
        "Cracking",
        "Cryptography",
        "Craftsmanship",        // requires a specialization, e.g. "Craftsmanship (Calligraphy)"
        "Deceit",
        "Empathy",
        "Examination",
        "Intimidation",
        "Medical Knowledge",
        "Medical Ninjutsu",
        "Melee Weapons",
        "Performance",
        "Physique",
        "Presence",
        "Rapport",
        "Ranged Weapons",
        "Resolve",
        "Sealing",              // double cost
        "Stealth",
        "Survival",
        "Taijutsu",
        "Technique Hacking"     // double cost
    );

    public static readonly IReadOnlySet<string> CanonicalSet =
        new HashSet<string>(Canonical, StringComparer.Ordinal);

    /// <summary>
    /// Cost multiplier per skill, applied once to the whole triangular XP
    /// total (not per-rank — see <see cref="CumulativeCost"/>). Skills not
    /// present here default to a multiplier of 1 (normal cost). Values
    /// other than whole-number multiples are valid — e.g. 0.5 for a
    /// half-cost skill — and are rounded once at the end of the
    /// calculation rather than per rank, to avoid compounding rounding
    /// error across many ranks.
    /// </summary>
    public static readonly IReadOnlyDictionary<string, double> CostMultipliers =
        new Dictionary<string, double>(StringComparer.Ordinal)
        {
            ["Chakra Reserves"] = 2,
            ["Sealing"] = 2,
            ["Technique Hacking"] = 2,
        };

    /// <summary>Cost multiplier for a given skill; 1 (normal cost) if not listed in <see cref="CostMultipliers"/>.</summary>
    public static double CostMultiplierFor(string skillName) =>
        CostMultipliers.TryGetValue(skillName, out var multiplier) ? multiplier : 1.0;

    /// <summary>
    /// Total cumulative XP cost to reach <paramref name="rank"/> in a
    /// skill: the base triangular total rank*(rank+1)/2, multiplied once
    /// by that skill's cost multiplier and rounded once at the end.
    /// Mirrors the frontend's cumulativeCost in skillData.ts — keep both
    /// in sync if either changes.
    /// </summary>
    public static int CumulativeCost(string skillName, int rank)
    {
        var baseCost = rank * (rank + 1) / 2.0;
        var multiplier = CostMultiplierFor(skillName);
        return (int)Math.Round(baseCost * multiplier, MidpointRounding.AwayFromZero);
    }

    /// <summary>
    /// Computes the Aspect Bonus for a given unmodified skill rank.
    /// AB = floor(rank / 10) + 1.
    /// </summary>
    public static int AspectBonusForRank(int rank) =>
        (int)Math.Floor(Math.Max(rank, 0) / 10.0) + 1;

    /// <summary>Flat bonus (used when no relevant Aspect is available) = floor(AB / 2).</summary>
    public static int FlatBonusForRank(int rank) =>
        (int)Math.Floor(AspectBonusForRank(rank) / 2.0);
}

/// <summary>
/// A single tier of the Aspect Bonus / Flat Bonus table from "What You Can
/// Do With Them" (Fate Points section). Provided for display/reference;
/// <see cref="Skills.AspectBonusForRank"/> is the source of truth and
/// extends cleanly past rank 49 without needing more tiers added by hand.
/// </summary>
public sealed record BonusTier(int MinRank, int MaxRank, int AspectBonus, int FlatBonus);

public static class AspectBonusTable
{
    public static readonly ImmutableArray<BonusTier> Tiers = ImmutableArray.Create(
        new BonusTier(MinRank: 0, MaxRank: 9, AspectBonus: 1, FlatBonus: 0),
        new BonusTier(MinRank: 10, MaxRank: 19, AspectBonus: 2, FlatBonus: 1),
        new BonusTier(MinRank: 20, MaxRank: 29, AspectBonus: 3, FlatBonus: 1),
        new BonusTier(MinRank: 30, MaxRank: 39, AspectBonus: 4, FlatBonus: 2),
        new BonusTier(MinRank: 40, MaxRank: 49, AspectBonus: 5, FlatBonus: 2)
        // Pattern continues — use Skills.AspectBonusForRank for ranks beyond this.
    );
}

/// <summary>
/// A character's raw rank in a skill. Rank is the purchased skill level
/// (e.g. 32 for "Taijutsu 32"); everything else (Aspect Bonus, stress
/// track size, etc.) is *derived* from rank, not stored redundantly.
/// </summary>
public sealed record SkillEntry
{
    public required string Skill { get; init; }
    public required int Rank { get; init; }

    /// <summary>
    /// Free-form specialization for skills that require one, e.g.
    /// Craftsmanship("Calligraphy"). Null for skills that don't need it.
    /// </summary>
    public string? Specialization { get; init; }
}
