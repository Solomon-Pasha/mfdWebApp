// ---------------------------------------------------------------------------
// AccessEntities.cs
// Access control join tables for Characters and Jutsu.
//
// Design: access is tracked as a simple (ResourceId, PlayerId) pair.
// "Access" here means "can view and edit" — there's no finer-grained
// permission model yet. The creator is automatically granted access when
// a resource is created; additional players can be granted access manually.
//
// Characters: access controls who can view/edit a character sheet.
//   Default: only the OwnerId. GMs can be granted access to NPC sheets.
//
// Jutsu: access controls which players can assign a custom/researched
//   jutsu to their characters. Canonical jutsu (IsCanonical=true) bypass
//   this table entirely — they're visible to everyone.
//   Default: only the creator. Sharing a researched jutsu is done by
//   adding an access row, matching the in-fiction rule that New Ninjutsu
//   can be shared with others (Tweaks cannot — enforced by the frontend).
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

/// <summary>
/// A player who has access to a character sheet.
/// </summary>
public sealed class CharacterAccessEntity
{
    public required string CharacterId { get; set; }

    /// <summary>The player ID granted access.</summary>
    public required string PlayerId { get; set; }

    public DateTimeOffset GrantedAt { get; set; }

    // Navigation
    public CharacterEntity Character { get; set; } = null!;
}

/// <summary>
/// A player who has access to a custom or researched jutsu.
/// Only applies to non-canonical jutsu (IsCanonical=false).
/// </summary>
public sealed class JutsuAccessEntity
{
    public int JutsuId { get; set; }

    /// <summary>The player ID granted access.</summary>
    public required string PlayerId { get; set; }

    public DateTimeOffset GrantedAt { get; set; }

    // Navigation
    public JutsuEntity Jutsu { get; set; } = null!;
}
