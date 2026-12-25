// ---------------------------------------------------------------------------
// AccessEntities.cs
// Who a character, skill or jutsu is shared with (stunts: StuntEntity.cs).
//
// One (resource, player, grantor) row per share, given to friends in the Social
// tab (SocialController). The creator gets a row too when something is made,
// granted by themselves.
//
// Characters: the player can open and edit the sheet, and has the custom
//   skills and jutsu on it for as long as they're on it (worked out from the
//   sheet, not stored here).
// Skills, jutsu: the player can use it; only the creator (or an admin)
//   edits it. Canonical ones are everyone's and have no rows.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

/// <summary>
/// One player's access to one thing, and who gave it. The grantor is in the key
/// so a player can hold the same thing from two people, and losing one of them
/// leaves the other. A grant only counts while its grantor still has access
/// themselves: <see cref="Sharing.EndOrphans"/> removes the rest.
/// </summary>
public interface IAccessGrant
{
    string PlayerId { get; }
    string GrantedById { get; }
}

/// <summary>
/// A player who has access to a character sheet.
/// </summary>
public sealed class CharacterAccessEntity : IAccessGrant
{
    public required string CharacterId { get; set; }

    /// <summary>The player ID granted access.</summary>
    public required string PlayerId { get; set; }

    /// <summary>Who gave it. Part of the key: see <see cref="IAccessGrant"/>.</summary>
    public required string GrantedById { get; set; }

    public DateTimeOffset GrantedAt { get; set; }

    // Navigation
    public CharacterEntity Character { get; set; } = null!;
}

/// <summary>
/// A player who has access to a custom or researched jutsu.
/// Only applies to non-canonical jutsu (IsCanonical=false).
/// </summary>
public sealed class JutsuAccessEntity : IAccessGrant
{
    public int JutsuId { get; set; }

    /// <summary>The player ID granted access.</summary>
    public required string PlayerId { get; set; }

    /// <summary>Who gave it. Part of the key: see <see cref="IAccessGrant"/>.</summary>
    public required string GrantedById { get; set; }

    public DateTimeOffset GrantedAt { get; set; }

    // Navigation
    public JutsuEntity Jutsu { get; set; } = null!;
}

/// <summary>A player a custom skill is shared with.</summary>
public sealed class SkillAccessEntity : IAccessGrant
{
    public int SkillId { get; set; }

    /// <summary>The player ID granted access.</summary>
    public required string PlayerId { get; set; }

    /// <summary>Who gave it. Part of the key: see <see cref="IAccessGrant"/>.</summary>
    public required string GrantedById { get; set; }

    public DateTimeOffset GrantedAt { get; set; }

    // Navigation
    public SkillEntity Skill { get; set; } = null!;
}
