// ---------------------------------------------------------------------------
// AuthEntities.cs
// User accounts and server-side sessions.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class UserEntity
{
    public required string Id { get; set; }         // string GUID
    public required string Username { get; set; }   // unique, case-insensitive
    public required string PasswordHash { get; set; }
    public bool IsAdmin { get; set; }
    public bool IsDisabled { get; set; }
    public required DateTimeOffset CreatedAt { get; set; }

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
