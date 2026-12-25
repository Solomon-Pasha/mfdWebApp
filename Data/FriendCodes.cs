// ---------------------------------------------------------------------------
// FriendCodes.cs
// The ten-digit code that finds a player for a friend request (Social tab).
// It isn't a secret and never logs anyone in. Kept as text, so leading zeros
// count. Drawn from the secure random generator, so one code says nothing
// about the next; Users.FriendCode is unique.
//
// Accounts older than the Social tab get theirs from BackfillAsync at
// startup: SQL in a migration has no secure random source.
// FriendCodeGuard stops a player trying codes until one hits.
// ---------------------------------------------------------------------------

using System.Collections.Concurrent;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;

namespace FatedToDie.Data;

public static class FriendCodes
{
    public const int Length = 10;

    /// <summary>A code no account has.</summary>
    public static async Task<string> NewAsync(FatedToDieDbContext db, CancellationToken ct = default)
    {
        while (true)
        {
            var code = RandomNumberGenerator.GetString("0123456789", Length);
            if (!await db.Users.AnyAsync(u => u.FriendCode == code, ct)) return code;
        }
    }

    /// <summary>Gives a code to every account without one.</summary>
    public static async Task BackfillAsync(FatedToDieDbContext db)
    {
        foreach (var user in await db.Users.Where(u => u.FriendCode == null).ToListAsync())
        {
            user.FriendCode = await NewAsync(db);
            await db.SaveChangesAsync(); // one at a time, so NewAsync sees the earlier ones
        }
    }

    /// <summary>The digits of a typed code (spaces and dashes ignored), or null if it isn't ten digits.</summary>
    public static string? Parse(string? typed)
    {
        var digits = new string((typed ?? "").Where(c => c != '-' && !char.IsWhiteSpace(c)).ToArray());
        return digits.Length == Length && digits.All(char.IsAsciiDigit) ? digits : null;
    }
}

/// <summary>Counts each player's wrong codes; in memory, so a restart clears it.</summary>
public sealed class FriendCodeGuard
{
    public const int MaxMisses = 20;
    private static readonly TimeSpan Window = TimeSpan.FromHours(1);
    private readonly ConcurrentDictionary<string, (DateTimeOffset Start, int Misses)> _misses = new();

    public bool IsBlocked(string userId) =>
        _misses.TryGetValue(userId, out var m) && m.Misses >= MaxMisses && DateTimeOffset.UtcNow - m.Start < Window;

    public void Miss(string userId)
    {
        var now = DateTimeOffset.UtcNow;
        _misses.AddOrUpdate(userId, (now, 1), (_, m) => now - m.Start < Window ? (m.Start, m.Misses + 1) : (now, 1));
    }
}
