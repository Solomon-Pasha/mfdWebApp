// ---------------------------------------------------------------------------
// CharacterAccessController.cs
// Manages access to character sheets.
//   GET    /api/characters/{id}/access              — list players with access
//   POST   /api/characters/{id}/access              — grant access to a player
//   DELETE /api/characters/{id}/access/{playerId}   — revoke access
// Only friends of the owner can be granted access (409 not-friends). The app
// itself shares through the Social tab (SocialController).
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/characters/{characterId}/access")]
[ServiceFilter(typeof(RequireAuthFilter))]
[ServiceFilter(typeof(CharacterAccessFilter), Order = 1)] // after the login check
public sealed class CharacterAccessController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public CharacterAccessController(FatedToDieDbContext db)
    {
        _db = db;
    }

    /// <summary>
    /// GET /api/characters/{characterId}/access
    /// Returns the list of player IDs who have access to this character.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAll(string characterId, CancellationToken ct)
    {
        var characterExists = await _db.Characters.AnyAsync(c => c.Id == characterId, ct);
        if (!characterExists)
            return NotFound(new { message = $"No character found with id '{characterId}'." });

        var access = await _db.CharacterAccess
            .AsNoTracking()
            .Where(a => a.CharacterId == characterId)
            .Select(a => new { a.PlayerId, a.GrantedById, a.GrantedAt })
            .ToListAsync(ct);

        return Ok(access.OrderBy(a => a.GrantedAt)); // SQLite can't sort by DateTimeOffset
    }

    /// <summary>
    /// POST /api/characters/{characterId}/access
    /// Grants a player access to this character sheet.
    /// </summary>
    [HttpPost, OwnerOnly]
    public async Task<IActionResult> Grant(
        string characterId,
        [FromBody] AccessGrantRequest request,
        CancellationToken ct)
    {
        var ownerId = await _db.Characters.Where(c => c.Id == characterId).Select(c => c.OwnerId).FirstOrDefaultAsync(ct);
        if (ownerId is null)
            return NotFound(new { message = $"No character found with id '{characterId}'." });

        var alreadyGranted = await _db.CharacterAccess
            .AnyAsync(a => a.CharacterId == characterId && a.PlayerId == request.PlayerId, ct);
        if (alreadyGranted)
            return Conflict(new { message = $"Player '{request.PlayerId}' already has access." });
        if (!await Sharing.AreFriends(_db, ownerId, request.PlayerId, ct))
            return Conflict(new { reason = "not-friends", message = "You can only share with the owner's friends (Social tab)." });

        _db.CharacterAccess.Add(new CharacterAccessEntity
        {
            CharacterId = characterId,
            PlayerId = request.PlayerId,
            GrantedById = SessionMiddleware.GetUser(HttpContext)!.Id,
            GrantedAt = DateTimeOffset.UtcNow,
        });
        await _db.SaveChangesAsync(ct);

        return Ok(new { characterId, request.PlayerId });
    }

    /// <summary>
    /// DELETE /api/characters/{characterId}/access/{playerId}
    /// Revokes a player's access to this character sheet.
    /// The original OwnerId cannot have their access revoked.
    /// </summary>
    [HttpDelete("{playerId}"), OwnerOnly]
    public async Task<IActionResult> Revoke(
        string characterId,
        string playerId,
        CancellationToken ct)
    {
        var character = await _db.Characters
            .FirstOrDefaultAsync(c => c.Id == characterId, ct);
        if (character is null)
            return NotFound(new { message = $"No character found with id '{characterId}'." });

        if (character.OwnerId == playerId)
            return BadRequest(new
            {
                message = "Cannot revoke access from the character's owner."
            });

        var grants = await _db.CharacterAccess.Where(a => a.CharacterId == characterId && a.PlayerId == playerId).ToListAsync(ct);
        if (grants.Count == 0)
            return NotFound(new { message = $"Player '{playerId}' does not have access." });

        await Sharing.Revoke(_db, grants, ct); // and whatever they passed on

        return NoContent();
    }
}

public sealed record AccessGrantRequest
{
    public required string PlayerId { get; init; }
}
