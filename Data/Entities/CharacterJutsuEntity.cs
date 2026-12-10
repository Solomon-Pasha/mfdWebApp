// ---------------------------------------------------------------------------
// CharacterJutsuEntity.cs
// Join table between Characters and Jutsu. Each row records one jutsu a
// character knows, at what level they can cast it. Mirrors the
// CharacterSkills sparse-table design — only jutsu the character actually
// knows appear here.
//
// Level matters for the Technique Hacking element bonus: the innate bonus
// is the AB of the character's *highest-level* jutsu in the relevant
// element. The engine reads this table to compute that bonus at research
// time.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class CharacterJutsuEntity
{
    public required string CharacterId { get; set; }
    public int JutsuId { get; set; }

    /// <summary>
    /// The level at which this character can cast this jutsu.
    /// Corresponds to "Effect level" in the rules — higher means the
    /// technique is more powerful and has higher strain cost.
    /// </summary>
    public int Level { get; set; }

    // Navigation properties
    public CharacterEntity Character { get; set; } = null!;
    public JutsuEntity Jutsu { get; set; } = null!;
}
