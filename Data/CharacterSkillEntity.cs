// ---------------------------------------------------------------------------
// CharacterSkillEntity.cs
// Join table between Characters and Skills. Each row records one skill a
// character has *purchased* (rank > 0). Skills with rank 0 are simply
// absent — see the schema design notes in FatedToDieDbContext.cs for why
// we use a sparse table (absence = rank 0) rather than always seeding a row
// per skill per character.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class CharacterSkillEntity
{
    public required string CharacterId { get; set; }
    public int SkillId { get; set; }
    public int Rank { get; set; }

    /// <summary>
    /// Only populated for skills where SkillEntity.RequiresSpecialization
    /// is true (e.g. "Craftsmanship"). Null for all other skills.
    /// </summary>
    public string? Specialization { get; set; }

    // Navigation properties
    public CharacterEntity Character { get; set; } = null!;
    public SkillEntity Skill { get; set; } = null!;
}
