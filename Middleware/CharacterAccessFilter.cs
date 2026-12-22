// ---------------------------------------------------------------------------
// CharacterAccessFilter.cs
// Who may open a character sheet: its owner, players it's shared with
// (CharacterAccess rows) and admins. Put on every controller under
// /api/characters, after RequireAuthFilter; the version history endpoints
// ask CharacterAccessRules directly.
//
// Only the owner or an admin may change who it's shared with
// ([OwnerOnly] actions). Routes without a character id (the list, creating
// one) and unknown ids pass through: the action answers those.
// The combat endpoints aren't covered: whoever runs a fight needs every
// combatant's abilities.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;

namespace FatedToDie.Middleware;

/// <summary>The action is for the sheet's owner (or an admin), not for
/// players it's shared with.</summary>
[AttributeUsage(AttributeTargets.Method)]
public sealed class OwnerOnlyAttribute : Attribute { }

public static class CharacterAccessRules
{
    public static async Task<bool> CanOpen(FatedToDieDbContext db, UserEntity user, string characterId, string ownerId, CancellationToken ct) =>
        user.IsAdmin || ownerId == user.Id
        || await db.CharacterAccess.AnyAsync(a => a.CharacterId == characterId && a.PlayerId == user.Id, ct);

    public static IActionResult Refusal(string message = "You don't have access to this character.") =>
        new ObjectResult(new { message }) { StatusCode = StatusCodes.Status403Forbidden };
}

public sealed class CharacterAccessFilter(FatedToDieDbContext db) : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var ct = context.HttpContext.RequestAborted;
        var user = SessionMiddleware.GetUser(context.HttpContext)!; // RequireAuthFilter ran first
        var id = (context.RouteData.Values["characterId"] ?? context.RouteData.Values["id"]) as string;
        var ownerId = id is null ? null
            : await db.Characters.Where(c => c.Id == id).Select(c => c.OwnerId).FirstOrDefaultAsync(ct);

        if (ownerId is not null)
        {
            if (!await CharacterAccessRules.CanOpen(db, user, id!, ownerId, ct))
            {
                context.Result = CharacterAccessRules.Refusal();
                return;
            }
            if (context.ActionDescriptor.EndpointMetadata.OfType<OwnerOnlyAttribute>().Any() && !user.IsAdmin && ownerId != user.Id)
            {
                context.Result = CharacterAccessRules.Refusal("Only the character's owner can change who it's shared with.");
                return;
            }
        }
        await next();
    }
}
