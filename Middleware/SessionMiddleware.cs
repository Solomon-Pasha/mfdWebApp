// ---------------------------------------------------------------------------
// SessionMiddleware.cs
// Reads the session cookie on every request, validates it against the
// Sessions table, and attaches the UserEntity to HttpContext.Items["User"]
// if valid. Controllers that need the current user read it from there.
//
// This middleware does NOT enforce authentication — it only resolves who
// the caller is. Enforcement is done per-endpoint by RequireAuthFilter.
// ---------------------------------------------------------------------------

using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;

namespace FatedToDie.Middleware;

public sealed class SessionMiddleware
{
    private const string CookieName = "mfd_session";
    private const string UserContextKey = "User";

    private readonly RequestDelegate _next;

    public SessionMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context, FatedToDieDbContext db)
    {
        if (context.Request.Cookies.TryGetValue(CookieName, out var token)
            && !string.IsNullOrWhiteSpace(token))
        {
            // EF Core's SQLite provider cannot translate DateTimeOffset
            // comparisons or nullable DateTimeOffset checks to SQL. Fetch
            // by Id only (a primary key lookup — one row, no scan) and
            // apply all other checks in C# after materialisation.
            var session = await db.Sessions
                .Include(s => s.User)
                .FirstOrDefaultAsync(s => s.Id == token);

            var now = DateTimeOffset.UtcNow;
            if (session is not null
                && session.ExpiresAt > now
                && session.RevokedAt == null
                && !session.User.IsDisabled)
            {
                context.Items[UserContextKey] = session.User;
            }
        }

        await _next(context);
    }

    /// <summary>
    /// Helper for controllers: get the authenticated user from context, or
    /// null if not logged in. Cast once per action rather than every line.
    /// </summary>
    public static UserEntity? GetUser(HttpContext context)
    {
        return context.Items[UserContextKey] as UserEntity;
    }

    /// <summary>
    /// Sets the session cookie on the response. HttpOnly + SameSite=Strict
    /// so it can't be read by JS and isn't sent on cross-site requests.
    /// </summary>
    public static void SetSessionCookie(HttpContext context, string token, DateTimeOffset expiresAt)
    {
        context.Response.Cookies.Append(CookieName, token, new CookieOptions
        {
            HttpOnly = true,
            // HTTPS-only outside Development. In dev the browser talks to
            // Vite on http://localhost:5173, and not every browser keeps
            // Secure cookies over plain-HTTP localhost.
            Secure = !context.RequestServices.GetRequiredService<IWebHostEnvironment>().IsDevelopment(),
            SameSite = SameSiteMode.Strict,
            Expires = expiresAt,
        });
    }

    /// <summary>
    /// Clears the session cookie on the response (used by logout).
    /// </summary>
    public static void ClearSessionCookie(HttpContext context)
    {
        context.Response.Cookies.Delete(CookieName);
    }
}

/// <summary>
/// Action filter applied to any endpoint that requires authentication.
/// Returns 401 if no valid session is attached to the request context.
/// Usage: decorate a controller or action with [ServiceFilter(typeof(RequireAuthFilter))],
/// or add it globally via AddControllersWithViews options.
/// </summary>
public sealed class RequireAuthFilter : Microsoft.AspNetCore.Mvc.Filters.IActionFilter
{
    public void OnActionExecuting(Microsoft.AspNetCore.Mvc.Filters.ActionExecutingContext context)
    {
        var user = SessionMiddleware.GetUser(context.HttpContext);
        if (user is null)
        {
            context.Result = new Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult(
                new { message = "You must be logged in to access this resource." });
        }
    }

    public void OnActionExecuted(Microsoft.AspNetCore.Mvc.Filters.ActionExecutedContext context) { }
}

/// <summary>
/// Like RequireAuthFilter (401) but also checks IsAdmin (403).
/// </summary>
public sealed class RequireAdminFilter : Microsoft.AspNetCore.Mvc.Filters.IActionFilter
{
    public void OnActionExecuting(Microsoft.AspNetCore.Mvc.Filters.ActionExecutingContext context)
    {
        var user = SessionMiddleware.GetUser(context.HttpContext);
        // Not ForbidResult: that needs an ASP.NET authentication scheme, and
        // this app uses its own session middleware.
        if (user is null)
        {
            context.Result = new Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult(
                new { message = "You must be logged in to access this resource." });
        }
        else if (!user.IsAdmin)
        {
            context.Result = new Microsoft.AspNetCore.Mvc.ObjectResult(new { message = "Admins only." })
            {
                StatusCode = StatusCodes.Status403Forbidden,
            };
        }
    }

    public void OnActionExecuted(Microsoft.AspNetCore.Mvc.Filters.ActionExecutedContext context) { }
}
