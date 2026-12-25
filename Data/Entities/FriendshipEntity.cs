// ---------------------------------------------------------------------------
// FriendshipEntity.cs
// Two players who are friends, or a request waiting for an answer (Social
// tab). There is one row per pair: UserAId is always the smaller id
// (ordinal), and a unique index on the pair means two requests that cross
// can't make two rows. RequestedById says who asked while Accepted is false.
// Declining, cancelling and unfriending all delete the row.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class FriendshipEntity
{
    public int Id { get; set; }
    public required string UserAId { get; set; }
    public required string UserBId { get; set; }
    public required string RequestedById { get; set; }
    public bool Accepted { get; set; }
    public DateTimeOffset CreatedAt { get; set; }

    // Navigation
    public UserEntity UserA { get; set; } = null!;
    public UserEntity UserB { get; set; } = null!;

    public UserEntity Other(string userId) => UserAId == userId ? UserB : UserA;

    /// <summary>The two ids in the order they're stored.</summary>
    public static (string A, string B) Pair(string x, string y) =>
        string.CompareOrdinal(x, y) < 0 ? (x, y) : (y, x);
}
