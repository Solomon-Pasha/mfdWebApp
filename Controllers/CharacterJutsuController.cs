// ---------------------------------------------------------------------------
// CharacterJutsuController.cs
// Manages the jutsu a specific character knows, via the CharacterJutsu
// join table. Routes are nested under /api/characters/{characterId}/jutsu
// to make the ownership relationship explicit in the URL.
//
//   GET    /api/characters/{characterId}/jutsu           — list known jutsu
//   POST   /api/characters/{characterId}/jutsu           — add a jutsu
//   PUT    /api/characters/{characterId}/jutsu/{jutsuId} — update level
//   DELETE /api/characters/{characterId}/jutsu/{jutsuId} — remove jutsu
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Engine;
using FatedToDie.Middleware;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/characters/{characterId}/jutsu")]
[ServiceFilter(typeof(RequireAuthFilter))]
[ServiceFilter(typeof(CharacterAccessFilter), Order = 1)] // after the login check
public sealed class CharacterJutsuController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public CharacterJutsuController(FatedToDieDbContext db)
    {
        _db = db;
    }

    /// <summary>
    /// GET /api/characters/{characterId}/jutsu
    /// Returns all jutsu this character knows, with full jutsu details
    /// joined in so the caller doesn't need a second request to resolve
    /// names/elements/types.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAll(string characterId, CancellationToken ct)
    {
        var characterExists = await _db.Characters
            .AnyAsync(c => c.Id == characterId, ct);
        if (!characterExists)
            return NotFound(new { message = $"No character found with id '{characterId}'." });

        var rows = await _db.CharacterJutsu
            .AsNoTracking()
            .Where(cj => cj.CharacterId == characterId)
            .Include(cj => cj.Jutsu)
            .OrderBy(cj => cj.Jutsu.Element)
            .ThenBy(cj => cj.Jutsu.Name)
            .ToListAsync(ct);

        // Project client-side — TechHackingEngine.AspectBonusForRank is a
        // C# method that EF Core can't translate into SQL, so we must not
        // call it inside the .Select() passed to EF Core.
        var jutsu = rows.Select(cj => new CharacterJutsuSummary
        {
            JutsuId = cj.JutsuId,
            Name = cj.Jutsu.Name,
            Element = cj.Jutsu.Element,
            Type = cj.Jutsu.Type,
            Level = cj.Level,
            ElementBonus = TechHackingEngine.AspectBonusForRank(cj.Level),
            IsResearched = cj.Jutsu.IsResearched,
            Description = cj.Jutsu.Description,
        }).ToList();

        return Ok(jutsu);
    }

    /// <summary>
    /// POST /api/characters/{characterId}/jutsu
    /// Adds a jutsu to the character's known list at the given level.
    /// Returns 409 if the character already knows this jutsu (use PUT
    /// to update the level instead).
    /// </summary>
    [HttpPost]
    public async Task<IActionResult> Add(
        string characterId,
        [FromBody] AddCharacterJutsuRequest request,
        CancellationToken ct)
    {
        var characterExists = await _db.Characters
            .AnyAsync(c => c.Id == characterId, ct);
        if (!characterExists)
            return NotFound(new { message = $"No character found with id '{characterId}'." });

        // Only a jutsu this player can see (their own, shared with them…)
        var jutsu = await Sharing.VisibleJutsu(_db, SessionMiddleware.GetUser(HttpContext)!)
            .FirstOrDefaultAsync(j => j.Id == request.JutsuId, ct);
        if (jutsu is null)
            return NotFound(new { message = $"No jutsu found with id {request.JutsuId}." });

        var alreadyKnows = await _db.CharacterJutsu
            .AnyAsync(cj => cj.CharacterId == characterId && cj.JutsuId == request.JutsuId, ct);
        if (alreadyKnows)
            return Conflict(new
            {
                message = $"Character already knows '{jutsu.Name}'. Use PUT to update the level."
            });

        if (request.Level is < 1 or > Amounts.MaxLevel)
            return BadRequest(new { message = $"Level must be between 1 and {Amounts.MaxLevel}." });

        var row = new CharacterJutsuEntity
        {
            CharacterId = characterId,
            JutsuId = request.JutsuId,
            Level = request.Level,
        };

        _db.CharacterJutsu.Add(row);
        await _db.SaveChangesAsync(ct);

        return CreatedAtAction(
            nameof(GetAll),
            new { characterId },
            new CharacterJutsuSummary
            {
                JutsuId = jutsu.Id,
                Name = jutsu.Name,
                Element = jutsu.Element,
                Type = jutsu.Type,
                Level = request.Level,
                ElementBonus = TechHackingEngine.AspectBonusForRank(request.Level),
                IsResearched = jutsu.IsResearched,
                Description = jutsu.Description,
            });
    }

    /// <summary>
    /// PUT /api/characters/{characterId}/jutsu/{jutsuId}
    /// Updates the level of a jutsu the character already knows. Used
    /// when a character learns to cast a technique at a higher Effect
    /// level after initially acquiring it at a lower one.
    /// </summary>
    [HttpPut("{jutsuId:int}")]
    public async Task<IActionResult> UpdateLevel(
        string characterId,
        int jutsuId,
        [FromBody] UpdateJutsuLevelRequest request,
        CancellationToken ct)
    {
        var row = await _db.CharacterJutsu
            .Include(cj => cj.Jutsu)
            .FirstOrDefaultAsync(
                cj => cj.CharacterId == characterId && cj.JutsuId == jutsuId, ct);

        if (row is null)
            return NotFound(new
            {
                message = $"Character '{characterId}' does not know jutsu {jutsuId}."
            });

        if (request.Level is < 1 or > Amounts.MaxLevel)
            return BadRequest(new { message = $"Level must be between 1 and {Amounts.MaxLevel}." });

        row.Level = request.Level;
        await _db.SaveChangesAsync(ct);

        return Ok(new CharacterJutsuSummary
        {
            JutsuId = row.JutsuId,
            Name = row.Jutsu.Name,
            Element = row.Jutsu.Element,
            Type = row.Jutsu.Type,
            Level = row.Level,
            ElementBonus = TechHackingEngine.AspectBonusForRank(row.Level),
            IsResearched = row.Jutsu.IsResearched,
            Description = row.Jutsu.Description,
        });
    }

    /// <summary>
    /// DELETE /api/characters/{characterId}/jutsu/{jutsuId}
    /// Removes a jutsu from the character's known list. Does not delete
    /// the jutsu from the reference table — only removes this character's
    /// relationship to it.
    /// </summary>
    [HttpDelete("{jutsuId:int}")]
    public async Task<IActionResult> Remove(
        string characterId,
        int jutsuId,
        CancellationToken ct)
    {
        var row = await _db.CharacterJutsu
            .FirstOrDefaultAsync(
                cj => cj.CharacterId == characterId && cj.JutsuId == jutsuId, ct);

        if (row is null)
            return NotFound(new
            {
                message = $"Character '{characterId}' does not know jutsu {jutsuId}."
            });

        _db.CharacterJutsu.Remove(row);
        await _db.SaveChangesAsync(ct);

        return NoContent();
    }
}

// ------------------------------------------------------------------
// Request / response shapes
// ------------------------------------------------------------------

public sealed record AddCharacterJutsuRequest
{
    public required int JutsuId { get; init; }
    public int Level { get; init; } = 1;
}

public sealed record UpdateJutsuLevelRequest
{
    public required int Level { get; init; }
}

public sealed record CharacterJutsuSummary
{
    public int JutsuId { get; init; }
    public required string Name { get; init; }
    public JutsuElement Element { get; init; }
    public JutsuType Type { get; init; }
    public int Level { get; init; }

    /// <summary>
    /// Pre-computed AB for this level — included so the frontend can
    /// display the element bonus without re-implementing the formula.
    /// </summary>
    public int ElementBonus { get; init; }

    public bool IsResearched { get; init; }
    public string? Description { get; init; }
}
