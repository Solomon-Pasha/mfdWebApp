// ---------------------------------------------------------------------------
// SkillEntity.cs
// EF Core entity for the Skills reference table. Stores canonical skill
// definitions — the rows here are the authoritative list of skills the
// system knows about, seeded from the canonical list in Models/Skills.cs.
//
// Id is an int auto-increment rather than a string Guid — this is a small,
// stable reference table (24 canonical skills) that gets joined frequently.
// Integer PKs are faster to join and index than string GUIDs at any scale,
// and there's no requirement for globally unique skill IDs since skills
// don't leave this system. If custom/homebrew skills are added later, the
// auto-increment continues cleanly from wherever the canonical seed left off.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class SkillEntity
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public required string Category { get; set; }
    public double CostMultiplier { get; set; } = 1.0;
    public bool RequiresSpecialization { get; set; }
    public required string Description { get; set; }

    /// <summary>
    /// True for skills seeded from the canonical rules document.
    /// Canonical skills cannot be deleted and are always visible to all players.
    /// </summary>
    public bool IsCanonical { get; set; }

    /// <summary>
    /// PlayerId of the player who created this skill. Null for canonical skills.
    /// </summary>
    public string? CreatorId { get; set; }

    /// <summary>
    /// Predefined tag ids stored as a JSON string array, e.g. ["combat","sealing"].
    /// Tags are descriptive/organisational and designed for future mechanical filtering.
    /// </summary>
    public string TagsJson { get; set; } = "[]";

    /// <summary>
    /// Requirements to learn the skill, in the stunt requirements shape
    /// (Models/Stunts.cs StuntPrerequisites): skill levels, jutsu, stunts
    /// or bloodlines. "{}" = none. Only custom skills set it; on sheets an
    /// unmet requirement warns, it never blocks.
    /// </summary>
    public string PrerequisitesJson { get; set; } = "{}";
}
