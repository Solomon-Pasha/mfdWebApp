// ---------------------------------------------------------------------------
// CharacterEntity.cs
//
// Why the split between relational columns and DataJson still exists:
// Skills are now fully normalized into the Skills + CharacterSkills tables,
// so DataJson no longer contains skill data. Everything else (Aspects,
// stress tracks, consequences, chakra, weapons, armor) remains in DataJson
// because those fields are still too fluid/rules-heavy to normalize without
// a migration every time the ruleset is tweaked. This is a deliberate
// half-normalization: structured, query-worthy data (skills, eventually
// jutsu) lives in real tables; combat-state rules-heavy data stays in JSON.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class CharacterEntity
{
    public required string Id { get; set; }
    public required string OwnerId { get; set; }
    public required string Name { get; set; }
    public bool IsNpc { get; set; }

    /// <summary>
    /// The FatedToDie.Models.Character payload, serialized as JSON —
    /// minus Skills, which now live in the CharacterSkills join table.
    /// See file header for what's still in here and why.
    /// </summary>
    public required string DataJson { get; set; }

    public required DateTimeOffset CreatedAt { get; set; }
    public required DateTimeOffset UpdatedAt { get; set; }

    /// <summary>
    /// The branch this live row is the head of (version history, see
    /// CharacterVersionEntities.cs). Not part of DataJson / the Character
    /// model, so code that rebuilds the entity with CharacterMapper.ToEntity
    /// must carry it over.
    /// </summary>
    public string ActiveBranch { get; set; } = "main";

    // Navigation properties — EF Core populates these when the query
    // uses .Include().
    public List<CharacterSkillEntity> CharacterSkills { get; set; } = new();
    public List<CharacterJutsuEntity> CharacterJutsu { get; set; } = new();
    public List<CharacterAccessEntity> Access { get; set; } = new();
}
