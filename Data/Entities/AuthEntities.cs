// ---------------------------------------------------------------------------
// AuthEntities.cs
// User accounts and server-side sessions.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

/// <summary>
/// PasswordScheme values. Legacy = BCrypt(plaintext), from before the browser
/// hashed passwords; upgraded to ClientHashV1 on the user's next login.
/// ClientHashV1 = BCrypt(client hash), where the client hash is PBKDF2-SHA256
/// computed in the browser (my-ftd-app/src/lib/passwordHash.ts).
/// </summary>
public static class PasswordSchemes
{
    public const int Legacy = 0;
    public const int ClientHashV1 = 1;
}

public sealed class UserEntity
{
    public required string Id { get; set; }         // string GUID
    public required string Username { get; set; }   // unique, case-insensitive
    public required string PasswordHash { get; set; }
    /// <summary>What PasswordHash is a BCrypt of — see PasswordSchemes.</summary>
    public int PasswordScheme { get; set; } = PasswordSchemes.Legacy;
    public bool IsAdmin { get; set; }
    public bool IsDisabled { get; set; }
    public required DateTimeOffset CreatedAt { get; set; }
    /// <summary>Ten digits that find this player for a friend request — see
    /// FriendCodes. Not a secret. Null only until the startup backfill.</summary>
    public string? FriendCode { get; set; }

    // Navigation
    public List<SessionEntity> Sessions { get; set; } = new();
}

/// <summary>
/// A server-side session. The cookie value is the session Id (a random
/// GUID — not the user Id). Validation checks:
///   1. Session exists
///   2. ExpiresAt > now
///   3. RevokedAt is null (not explicitly logged out)
///   4. User.IsDisabled is false
/// </summary>
public sealed class SessionEntity
{
    public required string Id { get; set; }         // the cookie token
    public required string UserId { get; set; }
    public required DateTimeOffset CreatedAt { get; set; }
    public required DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }  // null = still valid

    // Navigation
    public UserEntity User { get; set; } = null!;
}
