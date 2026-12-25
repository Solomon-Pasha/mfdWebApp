// ---------------------------------------------------------------------------
// Character.cs
// Character sheet types for Fated to Die.
// ---------------------------------------------------------------------------

namespace FatedToDie.Models;

// ---------------------------------------------------------------------------
// Stress tracks & Consequences
// ---------------------------------------------------------------------------

public enum StressTrackType
{
    Physical,
    Mental
}

/// <summary>
/// A single stress track. Box count is derived from the key skill's rank
/// (Physique for physical, Resolve for mental) — see
/// <see cref="StressTracks.BoxCountForRank"/>. Recalculate box count when
/// the key skill changes rather than storing it redundantly; if the
/// recalculated count differs from <c>Boxes.Count</c>, the engine should
/// grow or shrink the list, preserving existing marks.
/// </summary>
public sealed class StressTrack
{
    public required StressTrackType Type { get; init; }
    public required string KeySkill { get; init; } // "Physique" for physical, "Resolve" for mental
    public List<bool> Boxes { get; init; } = new();
}

public static class StressTracks
{
    /// <summary>
    /// Stress track box count from key skill rank (rules: Stress Tracks
    /// table). 2 boxes at rank 1-19, 3 at 20-39, 4 at 40-59; from 60 the
    /// track is 1 + rank / 20 (60-79 → 4, 80-99 → 5, 100-119 → 6). The
    /// 60+ bands also get extra Mild Consequence slots — see
    /// <see cref="Consequences.ExtraMildSlots"/>.
    /// </summary>
    public static int BoxCountForRank(int keySkillRank) =>
        keySkillRank < 1 ? 2
        : keySkillRank < 60 ? 2 + keySkillRank / 20
        : 1 + keySkillRank / 20;
}

public enum ConsequenceSeverity
{
    Mild,
    Moderate,
    Severe
}

public static class Consequences
{
    public static readonly IReadOnlyDictionary<ConsequenceSeverity, int> StressReduction =
        new Dictionary<ConsequenceSeverity, int>
        {
            [ConsequenceSeverity.Mild] = 2,
            [ConsequenceSeverity.Moderate] = 3,
            [ConsequenceSeverity.Severe] = 4,
        };

    /// <summary>Multiplier applied to (unmodified) Aspect Bonus to get the skill penalty from a Consequence.</summary>
    public static readonly IReadOnlyDictionary<ConsequenceSeverity, double> PenaltyMultiplier =
        new Dictionary<ConsequenceSeverity, double>
        {
            [ConsequenceSeverity.Mild] = -0.5,
            [ConsequenceSeverity.Moderate] = -1,
            [ConsequenceSeverity.Severe] = -2,
        };

    /// <summary>Approximate shifts of natural healing required to clear a Consequence.</summary>
    public static readonly IReadOnlyDictionary<ConsequenceSeverity, int> HealShifts =
        new Dictionary<ConsequenceSeverity, int>
        {
            [ConsequenceSeverity.Mild] = 400,
            [ConsequenceSeverity.Moderate] = 2800,
            [ConsequenceSeverity.Severe] = 44800,
        };

    /// <summary>Extra Mild Consequence slots granted at high key-skill ranks (60+, every 20 thereafter).</summary>
    public static int ExtraMildSlots(int keySkillRank) =>
        keySkillRank < 60 ? 0 : 1 + (keySkillRank - 60) / 20;
}

/// <summary>
/// A Consequence is itself an Aspect (see Aspects.cs) — store the Aspect
/// separately and reference it here, rather than duplicating name/tags.
/// <see cref="AffectedSkills"/> records which skills the QM has ruled this
/// Consequence penalizes; the penalty itself is computed from severity +
/// that skill's own Aspect Bonus, not stored as a flat number.
/// </summary>
public sealed record Consequence
{
    public required string Id { get; init; }
    public required ConsequenceSeverity Severity { get; init; }
    public required StressTrackType TrackType { get; init; }
    public required string AspectId { get; init; } // the corresponding Aspect (e.g. "Broken Arm")
    /// <summary>What it says, for one taken in combat: it isn't listed among
    /// the sheet's own Aspects, which cost FP and work once per scene.</summary>
    public string? Text { get; init; }
    public required IReadOnlyList<string> AffectedSkills { get; init; }
    public bool IsHealed { get; init; }
    public int ShiftsHealed { get; init; } // progress toward Consequences.HealShifts[Severity]
    public required DateTimeOffset AppliedAt { get; init; }
}

/// <summary>
/// Tracks consequence slot usage per stress track. Base slots are always
/// one each of mild/moderate/severe; ExtraMildSlots comes from
/// <see cref="Consequences.ExtraMildSlots"/>.
/// </summary>
public sealed class ConsequenceSlots
{
    public required StressTrackType TrackType { get; init; }
    public int MildUsed { get; set; } // 0 or 1, plus however many extra mild slots exist
    public int ExtraMildSlots { get; set; }
    public bool ModerateUsed { get; set; }
    public bool SevereUsed { get; set; }
    public List<Consequence> Active { get; init; } = new(); // currently unhealed, occupying slots

    /// <summary>Works out which slots are taken; call after changing <see cref="Active"/>.</summary>
    public void Recount()
    {
        MildUsed = Active.Count(c => c.Severity == ConsequenceSeverity.Mild);
        ModerateUsed = Active.Any(c => c.Severity == ConsequenceSeverity.Moderate);
        SevereUsed = Active.Any(c => c.Severity == ConsequenceSeverity.Severe);
    }
}

// ---------------------------------------------------------------------------
// Chakra
// ---------------------------------------------------------------------------

/// <summary>
/// Chakra pool. Max is derived (10 * Chakra Reserves rank) but stored here
/// too since it changes only when the skill is repurchased, not every
/// turn. <see cref="CurrentChakra"/> can go negative (chakra exhaustion,
/// risk of death) — the engine should NOT clamp this at zero.
/// </summary>
public sealed class ChakraPool
{
    public required int MaxChakra { get; set; } // 10 * (Chakra Reserves rank)
    public required int CurrentChakra { get; set; }
    public bool IsUnconscious { get; set; } // true once CurrentChakra hits exactly 0 and stays there

    public static int MaxChakraForRank(int chakraReservesRank) =>
        10 * Math.Max(chakraReservesRank, 0);
}

// ---------------------------------------------------------------------------
// Equipment (Weapon / Armor ratings, not full item systems yet)
// ---------------------------------------------------------------------------

public enum ArmorDamageCategory
{
    Physical,
    Energy
}

/// <summary>
/// Weapon and Armor ratings don't stack (rules: "use the highest rating
/// involved"); the engine should compute the *effective* rating at attack
/// time by taking the max across all qualifying equipped/active items,
/// rather than this type trying to pre-resolve it.
/// </summary>
public sealed record WeaponRating
{
    public required string Id { get; init; }
    public required string Name { get; init; } // e.g. "kunai", "Samehada"
    public required int Rating { get; init; } // Weapon:N
    public bool UsesNinjaHands { get; init; } // barehanded Taijutsu defaults to Weapon:1 via Ninja Hands
    public bool CanBeDisarmed { get; init; }
    public bool BlocksHandseals { get; init; } // melee weapons other than kunai/taijutsu block handseal casting
}

public sealed record ArmorRating
{
    public required string Id { get; init; }
    public required string Name { get; init; }
    public required int Rating { get; init; } // Armor:N
    public required ArmorDamageCategory Category { get; init; }
    public bool IsAblative { get; init; } // loses 1 point per shift blocked, if true
    // Each point of armor reduces gross physical skills by 3 — applied by the engine, not stored here.
}

// ---------------------------------------------------------------------------
// The Character
// ---------------------------------------------------------------------------

public sealed class Character
{
    public required string Id { get; init; }
    public required string OwnerId { get; set; } // which player account controls this sheet
    public required string Name { get; set; }
    public bool IsNpc { get; set; }  // NPC: combat results are never written back; may repeat in one combat
    public bool IsCivilian { get; set; } // civilians cannot buy chakra-related abilities

    /// <summary>Skills keyed by skill name for O(1) lookup.</summary>
    public Dictionary<string, SkillEntry> Skills { get; set; } = new();

    public int TotalXp { get; set; }
    public int FatePoints { get; set; } // current balance

    public List<Aspect> Aspects { get; init; } = new(); // this character's own Aspects (high concept, trouble, etc.)

    /// <summary>
    /// Stunts bought (rules: Stunts). Kept in the sheet JSON rather than a
    /// join table so version snapshots, restore and checkout carry them with
    /// no extra sync; each entry copies the stunt's name and XP cost so old
    /// versions stay readable if the registry changes.
    /// </summary>
    /// Null (not empty) when there are none: snapshots skip nulls, so sheets
    /// without stunts hash the same as versions saved before stunts existed
    /// and don't produce spurious "changed" versions.
    public List<CharacterStunt>? Stunts { get; set; }

    /// <summary>Items carried (Models/Items.cs). In the sheet JSON, and null
    /// when empty, for the same reasons as <see cref="Stunts"/>.</summary>
    public List<CharacterItem>? Inventory { get; set; }


    public required StressTrack PhysicalStress { get; init; }
    public required StressTrack MentalStress { get; init; }
    public required ConsequenceSlots PhysicalConsequences { get; init; }
    public required ConsequenceSlots MentalConsequences { get; init; }

    public ChakraPool? Chakra { get; set; } // null for civilians/non-chakra-users

    public List<WeaponRating> Weapons { get; init; } = new();
    public List<ArmorRating> Armor { get; init; } = new();

    public string? PortraitUrl { get; set; }
    public string? Notes { get; set; }

    public required DateTimeOffset CreatedAt { get; init; }
    public required DateTimeOffset UpdatedAt { get; set; }
}
