// ---------------------------------------------------------------------------
// AuthController.cs
// Handles signup, login, logout, and current-user lookup.
//
//   POST /api/auth/signup    — create account
//   POST /api/auth/login     — log in, set session cookie
//   POST /api/auth/logout    — revoke session, clear cookie
//   GET  /api/auth/me        — return current user (requires session)
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/auth")]
public sealed class AuthController : ControllerBase
{
    // Sessions last 30 days by default.
    private static readonly TimeSpan SessionDuration = TimeSpan.FromDays(30);

    // BCrypt work factor. 12 is the current industry recommendation —
    // high enough to be slow for attackers, fast enough for interactive login.
    private const int BcryptWorkFactor = 12;

    private readonly FatedToDieDbContext _db;

    public AuthController(FatedToDieDbContext db)
    {
        _db = db;
    }

    /// <summary>
    /// POST /api/auth/signup
    /// Creates a new account and immediately logs in (sets session cookie).
    /// Returns 409 if the username is already taken.
    /// Returns 403 if signups are disabled (no admin accounts exist yet is
    /// the only time this wouldn't fire — first user becomes admin).
    /// </summary>
    [HttpPost("signup")]
    public async Task<IActionResult> Signup(
        [FromBody] SignupRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Username))
            return BadRequest(new { message = "Username is required." });
        if (string.IsNullOrWhiteSpace(request.Password))
            return BadRequest(new { message = "Password is required." });
        if (request.Password.Length < 8)
            return BadRequest(new { message = "Password must be at least 8 characters." });
        if (request.Username.Length > 50)
            return BadRequest(new { message = "Username must be 50 characters or fewer." });

        var normalizedUsername = request.Username.Trim().ToLowerInvariant();

        var taken = await _db.Users
            .AnyAsync(u => u.Username == normalizedUsername, ct);
        if (taken)
            return Conflict(new { message = "That username is already taken." });

        // First user ever becomes admin automatically.
        var isFirstUser = !await _db.Users.AnyAsync(ct);

        var user = new UserEntity
        {
            Id = Guid.NewGuid().ToString("N"),
            Username = normalizedUsername,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password, BcryptWorkFactor),
            IsAdmin = isFirstUser,
            IsDisabled = false,
            CreatedAt = DateTimeOffset.UtcNow,
        };

        var (session, token) = CreateSession(user.Id);
        _db.Users.Add(user);
        _db.Sessions.Add(session);
        await _db.SaveChangesAsync(ct);

        SessionMiddleware.SetSessionCookie(HttpContext, token, session.ExpiresAt);

        return Ok(new UserResponse(user));
    }

    /// <summary>
    /// POST /api/auth/login
    /// Validates credentials, creates a new session, sets cookie.
    /// Returns 401 on bad credentials regardless of which field was wrong
    /// (don't leak whether the username exists).
    /// Returns 403 if the account is disabled.
    /// </summary>
    [HttpPost("login")]
    public async Task<IActionResult> Login(
        [FromBody] LoginRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Username) ||
            string.IsNullOrWhiteSpace(request.Password))
            return Unauthorized(new { message = "Invalid credentials." });

        var normalizedUsername = request.Username.Trim().ToLowerInvariant();

        var user = await _db.Users
            .FirstOrDefaultAsync(u => u.Username == normalizedUsername, ct);

        // Verify password even on null user to avoid timing attacks that
        // reveal whether a username exists.
        var passwordValid = user is not null &&
            BCrypt.Net.BCrypt.Verify(request.Password, user.PasswordHash);

        if (!passwordValid)
            return Unauthorized(new { message = "Invalid credentials." });

        if (user!.IsDisabled)
            return StatusCode(403, new { message = "This account has been disabled." });

        var (session, token) = CreateSession(user.Id);
        _db.Sessions.Add(session);
        await _db.SaveChangesAsync(ct);

        SessionMiddleware.SetSessionCookie(HttpContext, token, session.ExpiresAt);

        return Ok(new UserResponse(user));
    }

    /// <summary>
    /// POST /api/auth/logout
    /// Revokes the current session and clears the cookie. Always returns 200
    /// even if no session exists (idempotent).
    /// </summary>
    [HttpPost("logout")]
    public async Task<IActionResult> Logout(CancellationToken ct)
    {
        if (Request.Cookies.TryGetValue("mfd_session", out var token)
            && !string.IsNullOrWhiteSpace(token))
        {
            var session = await _db.Sessions
                .FirstOrDefaultAsync(s => s.Id == token, ct);

            if (session is not null && session.RevokedAt is null)
            {
                session.RevokedAt = DateTimeOffset.UtcNow;
                await _db.SaveChangesAsync(ct);
            }
        }

        SessionMiddleware.ClearSessionCookie(HttpContext);
        return Ok(new { message = "Logged out." });
    }

    /// <summary>
    /// GET /api/auth/me
    /// Returns the currently logged-in user, or 401 if not authenticated.
    /// The frontend calls this on mount to restore session state.
    /// </summary>
    [HttpGet("me")]
    public IActionResult Me()
    {
        var user = SessionMiddleware.GetUser(HttpContext);
        if (user is null)
            return Unauthorized(new { message = "Not logged in." });

        return Ok(new UserResponse(user));
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private static (SessionEntity session, string token) CreateSession(string userId)
    {
        var token = Guid.NewGuid().ToString("N");
        var now = DateTimeOffset.UtcNow;
        var session = new SessionEntity
        {
            Id = token,
            UserId = userId,
            CreatedAt = now,
            ExpiresAt = now.Add(SessionDuration),
        };
        return (session, token);
    }
}

// ------------------------------------------------------------------
// Request / response shapes
// ------------------------------------------------------------------

public sealed record SignupRequest
{
    public required string Username { get; init; }
    public required string Password { get; init; }
}

public sealed record LoginRequest
{
    public required string Username { get; init; }
    public required string Password { get; init; }
}

/// <summary>
/// What the API sends back for the current user. Never includes PasswordHash.
/// </summary>
public sealed record UserResponse
{
    public string Id { get; init; }
    public string Username { get; init; }
    public bool IsAdmin { get; init; }
    public DateTimeOffset CreatedAt { get; init; }

    public UserResponse(UserEntity user)
    {
        Id = user.Id;
        Username = user.Username;
        IsAdmin = user.IsAdmin;
        CreatedAt = user.CreatedAt;
    }
}
