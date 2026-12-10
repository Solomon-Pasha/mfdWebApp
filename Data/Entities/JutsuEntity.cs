// ---------------------------------------------------------------------------
// JutsuEntity.cs
// Jutsu/technique definitions.
//
// JutsuType and JutsuElement are defined in FatedToDie.Common/SharedEnums.cs
// and available via GlobalUsings.cs.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class JutsuEntity
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public string? Description { get; set; }

    public JutsuType Type { get; set; }
    public JutsuElement Element { get; set; }

    /// <summary>
    /// Strain per Effect level, serialized as a JSON int array.
    /// Index 0 = Effect 1, index 1 = Effect 2, etc. May be empty for
    /// jutsu not yet fully specced.
    /// e.g. [-40, 10, 70, 140, 220] for Furrowed Brow of the Earth Mother.
    /// </summary>
    public string StrainPerLevelJson { get; set; } = "[]";

    /// <summary>
    /// CP (chakra cost) per Effect level, serialized as a JSON int array.
    /// Parallel to StrainPerLevelJson.
    /// </summary>
    public string CpPerLevelJson { get; set; } = "[]";

    /// <summary>
    /// Structured spec-sheet features as JSON. Stores all stat-block rows
    /// (Duration, Range, AOE, Advantages, Disadvantages etc.) including
    /// per-effect scaling. Null for jutsu created before this field was
    /// added (those use StrainPerLevelJson/CpPerLevelJson directly).
    /// </summary>
    public string? FeaturesJson { get; set; }

    /// <summary>
    /// Whether this jutsu was created via Technique Hacking (true)
    /// or is a canonical/learned technique (false). Affects whether it
    /// can be shared.
    /// </summary>
    public bool IsResearched { get; set; }

    /// <summary>
    /// True for jutsu entered as canonical (part of the shared fiction).
    /// Canonical jutsu cannot be deleted.
    /// </summary>
    public bool IsCanonical { get; set; }

    /// <summary>
    /// PlayerId of the player who created this jutsu entry. Null for
    /// canonical jutsu. For researched jutsu (IsResearched=true) this is
    /// the researching character's owner. Access control is enforced via
    /// the JutsuAccess join table.
    /// </summary>
    public string? CreatorId { get; set; }

    /// <summary>
    /// If this jutsu is a Tweak (a stunt-type modification of a base
    /// jutsu), this references the base jutsu's Id. Null for original
    /// jutsu.
    /// </summary>
    public int? BasedOnJutsuId { get; set; }

    public JutsuEntity? BasedOnJutsu { get; set; }

    /// <summary>
    /// Predefined tag ids stored as a JSON string array, e.g. ["combat","earth","defensive"].
    /// Tags are descriptive/organisational and designed for future mechanical filtering.
    /// </summary>
    public string TagsJson { get; set; } = "[]";

    /// <summary>
    /// Requirements to learn the jutsu, in the stunt requirements shape
    /// (StuntPrerequisites). Stunt actions (Kamui's Space Stretch…) are jutsu
    /// requiring their stunt, tagged src:StuntAction. "{}" = none; warns only.
    /// </summary>
    public string PrerequisitesJson { get; set; } = "{}";

    // Navigation
    public List<CharacterJutsuEntity> CharacterJutsu { get; set; } = new();
    public List<JutsuAccessEntity> Access { get; set; } = new();
}
