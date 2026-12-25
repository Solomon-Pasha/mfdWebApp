// ---------------------------------------------------------------------------
// JutsuController.cs
// REST endpoints for the Jutsu reference table and jutsu access control.
//   GET    /api/jutsu                          — the jutsu you can see (filterable)
//   GET    /api/jutsu/{id}                     — single jutsu
//   POST   /api/jutsu                          — create
//   PUT    /api/jutsu/{id}                     — update
//   DELETE /api/jutsu/{id}                     — delete (non-canonical only)
//   GET    /api/jutsu/{id}/access              — list players with access
//   POST   /api/jutsu/{id}/access              — grant access
//   DELETE /api/jutsu/{id}/access/{playerId}   — revoke access
// A custom jutsu is edited, deleted and shared by its creator or an admin
// (Data/Sharing.cs); the creator is whoever is signed in when it's made.
// Jutsu can carry requirements (PrerequisitesJson, the stunt requirements
// shape): stunt actions such as Kamui's Space Stretch are jutsu requiring
// their stunt. Checked by Data/PrerequisiteValidator; they only warn.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;
using FatedToDie.Models;

namespace FatedToDie.Controllers;

[ServiceFilter(typeof(RequireAuthFilter))]
[ApiController]
[Route("api/jutsu")]
public sealed class JutsuController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public JutsuController(FatedToDieDbContext db)
    {
        _db = db;
    }

    private UserEntity CurrentUser => SessionMiddleware.GetUser(HttpContext)!;

    /// <summary>The jutsu this player may see (Data/Sharing.cs); the rest answer 404.</summary>
    private IQueryable<JutsuEntity> Visible => Sharing.VisibleJutsu(_db, CurrentUser);

    private IActionResult PrereqProblem(PrerequisiteError e) => e.Status == 409
        ? Conflict(new { reason = e.Reason, message = e.Message })
        : BadRequest(new { message = e.Message });

    [HttpGet]
    public async Task<IActionResult> GetAll([FromQuery] JutsuElement? element, [FromQuery] JutsuType? type, CancellationToken ct)
    {
        var query = Visible.AsNoTracking();
        if (element.HasValue) query = query.Where(j => j.Element == element.Value);
        if (type.HasValue) query = query.Where(j => j.Type == type.Value);
        var jutsu = await query.OrderBy(j => j.Element).ThenBy(j => j.Name).ToListAsync(ct);
        return Ok(jutsu);
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetById(int id, CancellationToken ct)
    {
        var jutsu = await Visible.AsNoTracking().FirstOrDefaultAsync(j => j.Id == id, ct);
        if (jutsu is null) return NotFound(new { message = $"No jutsu found with id {id}." });
        return Ok(jutsu);
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateJutsuRequest request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
            return BadRequest(new { message = "Jutsu name is required." });

        if (await _db.Jutsu.AnyAsync(j => j.Name == request.Name.Trim(), ct))
            return Conflict(new { message = $"A jutsu named '{request.Name.Trim()}' already exists." });

        if (request.BasedOnJutsuId.HasValue && !await Visible.AnyAsync(j => j.Id == request.BasedOnJutsuId.Value, ct))
            return BadRequest(new { message = $"Base jutsu id {request.BasedOnJutsuId} does not exist." });

        var (pre, preError) = await PrerequisiteValidator.NormaliseAsync(_db, request.Prerequisites, null, ct);
        if (preError is { } pe) return PrereqProblem(pe);

        var jutsu = new JutsuEntity
        {
            Name = request.Name.Trim(),
            Description = request.Description?.Trim(),
            Type = request.Type,
            Element = request.Element,
            StrainPerLevelJson = request.StrainPerLevelJson ?? "[]",
            CpPerLevelJson = request.CpPerLevelJson ?? "[]",
            FeaturesJson = request.FeaturesJson,
            TagsJson = request.TagsJson ?? "[]",
            PrerequisitesJson = PrerequisiteValidator.Serialize(pre!),
            IsResearched = false,
            IsCanonical = false,
            CreatorId = CurrentUser.Id,
            BasedOnJutsuId = request.BasedOnJutsuId,
        };

        _db.Jutsu.Add(jutsu);
        await _db.SaveChangesAsync(ct);

        _db.JutsuAccess.Add(new JutsuAccessEntity { JutsuId = jutsu.Id, PlayerId = CurrentUser.Id, GrantedById = CurrentUser.Id, GrantedAt = DateTimeOffset.UtcNow });
        await _db.SaveChangesAsync(ct);

        return CreatedAtAction(nameof(GetById), new { id = jutsu.Id }, jutsu);
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, [FromBody] UpdateJutsuRequest request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
            return BadRequest(new { message = "Jutsu name is required." });

        var jutsu = await Visible.FirstOrDefaultAsync(j => j.Id == id, ct);
        if (jutsu is null) return NotFound(new { message = $"No jutsu found with id {id}." });
        if (!Sharing.CanEdit(CurrentUser, jutsu.CreatorId))
            return CharacterAccessRules.Refusal("Only the jutsu's creator can change it.");

        if (jutsu.IsCanonical && !string.Equals(jutsu.Name, request.Name.Trim(), StringComparison.Ordinal))
            return BadRequest(new { message = "Canonical jutsu names cannot be changed." });

        if (!string.Equals(jutsu.Name, request.Name.Trim(), StringComparison.Ordinal))
        {
            if (await _db.Jutsu.AnyAsync(j => j.Name == request.Name.Trim() && j.Id != id, ct))
                return Conflict(new { message = $"A jutsu named '{request.Name.Trim()}' already exists." });
        }

        jutsu.Name = request.Name.Trim();
        jutsu.Description = request.Description?.Trim();
        jutsu.Type = request.Type;
        jutsu.Element = request.Element;
        jutsu.StrainPerLevelJson = request.StrainPerLevelJson ?? "[]";
        jutsu.CpPerLevelJson = request.CpPerLevelJson ?? "[]";
        jutsu.FeaturesJson = request.FeaturesJson;
        jutsu.TagsJson = request.TagsJson ?? "[]";
        if (request.Prerequisites is not null)
        {
            var (pre, preError) = await PrerequisiteValidator.NormaliseAsync(_db, request.Prerequisites, null, ct);
            if (preError is { } pe) return PrereqProblem(pe);
            jutsu.PrerequisitesJson = PrerequisiteValidator.Serialize(pre!);
        }

        await _db.SaveChangesAsync(ct);
        return Ok(jutsu);
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        var jutsu = await Visible.FirstOrDefaultAsync(j => j.Id == id, ct);
        if (jutsu is null) return NotFound(new { message = $"No jutsu found with id {id}." });
        if (!Sharing.CanEdit(CurrentUser, jutsu.CreatorId))
            return CharacterAccessRules.Refusal("Only the jutsu's creator can change it.");

        if (jutsu.IsCanonical)
            return BadRequest(new { message = $"'{jutsu.Name}' is a canonical jutsu and cannot be deleted." });

        if (await _db.CharacterJutsu.AnyAsync(cj => cj.JutsuId == id, ct))
            return Conflict(new { message = $"'{jutsu.Name}' is known by one or more characters. Remove it from all character sheets first." });

        _db.Jutsu.Remove(jutsu);
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    [HttpGet("{id:int}/access")]
    public async Task<IActionResult> GetAccess(int id, CancellationToken ct)
    {
        var jutsu = await Visible.AsNoTracking().FirstOrDefaultAsync(j => j.Id == id, ct);
        if (jutsu is null) return NotFound(new { message = $"No jutsu found with id {id}." });

        var access = await _db.JutsuAccess.AsNoTracking()
            .Where(a => a.JutsuId == id)
            .Select(a => new { a.PlayerId, a.GrantedById, a.GrantedAt })
            .ToListAsync(ct);

        // SQLite can't sort by DateTimeOffset
        return Ok(new { jutsu.IsCanonical, access = access.OrderBy(a => a.GrantedAt) });
    }

    [HttpPost("{id:int}/access")]
    public async Task<IActionResult> GrantAccess(int id, [FromBody] AccessGrantRequest request, CancellationToken ct)
    {
        var jutsu = await Visible.FirstOrDefaultAsync(j => j.Id == id, ct);
        if (jutsu is null) return NotFound(new { message = $"No jutsu found with id {id}." });

        if (jutsu.IsCanonical)
            return BadRequest(new { message = "Canonical jutsu are accessible to everyone." });
        if (!Sharing.CanShare(CurrentUser, jutsu.CreatorId))
            return CharacterAccessRules.Refusal("Only the jutsu's creator can change who it's shared with.");

        if (await _db.JutsuAccess.AnyAsync(a => a.JutsuId == id && a.PlayerId == request.PlayerId, ct))
            return Conflict(new { message = $"Player '{request.PlayerId}' already has access." });
        if (!await Sharing.AreFriends(_db, jutsu.CreatorId!, request.PlayerId, ct))
            return Conflict(new { reason = "not-friends", message = "You can only share with the owner's friends (Social tab)." });

        _db.JutsuAccess.Add(new JutsuAccessEntity { JutsuId = id, PlayerId = request.PlayerId, GrantedById = CurrentUser.Id, GrantedAt = DateTimeOffset.UtcNow });
        await _db.SaveChangesAsync(ct);
        return Ok(new { jutsuId = id, request.PlayerId });
    }

    [HttpDelete("{id:int}/access/{playerId}")]
    public async Task<IActionResult> RevokeAccess(int id, string playerId, CancellationToken ct)
    {
        var jutsu = await Visible.FirstOrDefaultAsync(j => j.Id == id, ct);
        if (jutsu is null) return NotFound(new { message = $"No jutsu found with id {id}." });
        if (!Sharing.CanShare(CurrentUser, jutsu.CreatorId))
            return CharacterAccessRules.Refusal("Only the jutsu's creator can change who it's shared with.");

        if (jutsu.CreatorId == playerId)
            return BadRequest(new { message = "Cannot revoke access from the jutsu's creator." });

        var grants = await _db.JutsuAccess.Where(a => a.JutsuId == id && a.PlayerId == playerId).ToListAsync(ct);
        if (grants.Count == 0) return NotFound(new { message = $"Player '{playerId}' does not have access." });

        await Sharing.Revoke(_db, grants, ct); // and whatever they passed on
        return NoContent();
    }
}

public sealed record CreateJutsuRequest
{
    public required string Name { get; init; }
    public string? Description { get; init; }
    public JutsuType Type { get; init; } = JutsuType.Attack;
    public JutsuElement Element { get; init; } = JutsuElement.None;
    public string? StrainPerLevelJson { get; init; }
    public string? CpPerLevelJson { get; init; }
    public string? FeaturesJson { get; init; }
    public int? BasedOnJutsuId { get; init; }
    public string? TagsJson { get; init; }
    /// <summary>Requirements (stunt requirements shape); null = none / unchanged.</summary>
    public StuntPrerequisites? Prerequisites { get; init; }
}

public sealed record UpdateJutsuRequest
{
    public required string Name { get; init; }
    public string? Description { get; init; }
    public JutsuType Type { get; init; } = JutsuType.Attack;
    public JutsuElement Element { get; init; } = JutsuElement.None;
    public string? StrainPerLevelJson { get; init; }
    public string? CpPerLevelJson { get; init; }
    public string? FeaturesJson { get; init; }
    public string? TagsJson { get; init; }
    /// <summary>Requirements (stunt requirements shape); null = none / unchanged.</summary>
    public StuntPrerequisites? Prerequisites { get; init; }
}
