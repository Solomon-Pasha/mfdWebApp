// ---------------------------------------------------------------------------
// AdminController.cs
// Admin-only user management endpoints.
//   GET  /api/admin/users              — list all users
//   POST /api/admin/users/{id}/disable — disable an account
//   POST /api/admin/users/{id}/enable  — re-enable an account
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/admin")]
[ServiceFilter(typeof(RequireAdminFilter))]
public sealed class AdminController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public AdminController(FatedToDieDbContext db)
    {
        _db = db;
    }

    /// <summary>
    /// GET /api/admin/users
    /// Returns all user accounts. Admin only.
    /// </summary>
    [HttpGet("users")]
    public async Task<IActionResult> ListUsers(CancellationToken ct)
    {
        var users = await _db.Users
            .AsNoTracking()
            .Select(u => new AdminUserResponse
            {
                Id = u.Id,
                Username = u.Username,
                IsAdmin = u.IsAdmin,
                IsDisabled = u.IsDisabled,
                CreatedAt = u.CreatedAt,
            })
            .ToListAsync(ct);

        return Ok(users.OrderBy(u => u.CreatedAt)); // SQLite can't sort by DateTimeOffset
    }

    /// <summary>
    /// POST /api/admin/users/{id}/disable
    /// Disables an account. Also revokes all active sessions so the user
    /// is immediately logged out everywhere. Cannot disable yourself.
    /// </summary>
    [HttpPost("users/{id}/disable")]
    public async Task<IActionResult> DisableUser(string id, CancellationToken ct)
    {
        var currentUser = SessionMiddleware.GetUser(HttpContext)!;
        if (currentUser.Id == id)
            return BadRequest(new { message = "You cannot disable your own account." });

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct);
        if (user is null)
            return NotFound(new { message = $"No user found with id '{id}'." });

        user.IsDisabled = true;

        // Fetch all sessions for this user and filter to unrevoked ones
        // in C# — SQLite cannot translate nullable DateTimeOffset comparisons.
        var allSessions = await _db.Sessions
            .Where(s => s.UserId == id)
            .ToListAsync(ct);

        var now = DateTimeOffset.UtcNow;
        foreach (var session in allSessions.Where(s => s.RevokedAt == null))
            session.RevokedAt = now;

        await _db.SaveChangesAsync(ct);
        return Ok(new { message = $"Account '{user.Username}' disabled." });
    }

    /// <summary>
    /// POST /api/admin/users/{id}/enable
    /// Re-enables a previously disabled account.
    /// </summary>
    [HttpPost("users/{id}/enable")]
    public async Task<IActionResult> EnableUser(string id, CancellationToken ct)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct);
        if (user is null)
            return NotFound(new { message = $"No user found with id '{id}'." });

        user.IsDisabled = false;
        await _db.SaveChangesAsync(ct);
        return Ok(new { message = $"Account '{user.Username}' enabled." });
    }
}

public sealed record AdminUserResponse
{
    public required string Id { get; init; }
    public required string Username { get; init; }
    public bool IsAdmin { get; init; }
    public bool IsDisabled { get; init; }
    public required DateTimeOffset CreatedAt { get; init; }
}
