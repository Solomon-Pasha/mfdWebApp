// ---------------------------------------------------------------------------
// StuntsController.cs
// REST endpoints for the stunt registry (rules: Stunts; Buff Stacking →
// combination stunts). Bloodlines are stunts tagged "stunt:Bloodline".
//   GET    /api/stunts                          — stunts you can see
//   GET    /api/stunts/{id}                     — single stunt
//   POST   /api/stunts                          — create (creator = you)
//   PUT    /api/stunts/{id}                     — update
//   DELETE /api/stunts/{id}                     — delete (not canonical, unused)
//   GET    /api/stunts/{id}/access              — players with access
//   POST   /api/stunts/{id}/access              — grant access
//   DELETE /api/stunts/{id}/access/{playerId}   — revoke access
//
// Canonical (seeded) stunts are visible to everyone; others to their
// creator, players with a StuntAccess row and admins. Only the creator or an
// admin edits, deletes or shares a custom stunt (Data/Sharing.cs), and only
// with friends. Canonical stunts can be edited by anyone (rulings change) but
// not renamed or deleted.
//
// Rule refusals are 409 { reason, message }: name-taken, canonical-name,
// canonical-stunt, negative-cost, unknown-prerequisite,
// prerequisite-cycle, stunt-in-use, stunt-required, and the combination
// checks in StuntRules.CheckCombination (2–3 abilities, no two jutsu of one
// element, 100 / 200 XP).
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;
using FatedToDie.Models;

namespace FatedToDie.Controllers;

[ServiceFilter(typeof(RequireAuthFilter))]
[ApiController]
[Route("api/stunts")]
public sealed class StuntsController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public StuntsController(FatedToDieDbContext db) => _db = db;

    private UserEntity CurrentUser => SessionMiddleware.GetUser(HttpContext)!;

    private ConflictObjectResult Rule(string reason, string message) =>
        Conflict(new { reason, message });

    /// <summary>Stunt ids the current user has an access row for.</summary>
    private async Task<HashSet<int>> AccessibleIds(CancellationToken ct)
    {
        var me = CurrentUser.Id;
        return (await _db.StuntAccess.AsNoTracking()
            .Where(a => a.PlayerId == me).Select(a => a.StuntId).ToListAsync(ct)).ToHashSet();
    }

    private bool CanSee(StuntEntity s, HashSet<int> access) =>
        s.IsCanonical || CurrentUser.IsAdmin || s.CreatorId == CurrentUser.Id || access.Contains(s.Id);

    private static object ToDto(StuntEntity s, bool canEdit) => new
    {
        s.Id,
        s.Name,
        s.Description,
        s.Category,
        s.XpCost,
        Prerequisites = JsonSerializer.SerializeToNode(StuntRules.ParsePrerequisites(s.PrerequisitesJson), StuntRules.Json),
        Effect = ParseNode(s.EffectJson),
        s.EffectText,
        s.Notes,
        Tags = StuntRules.ParseTags(s.TagsJson),
        s.IsCanonical,
        s.CreatorId,
        s.UpdatedAt,
        CanEdit = canEdit,
    };

    private static JsonNode ParseNode(string? json)
    {
        try { return JsonNode.Parse(string.IsNullOrWhiteSpace(json) ? "{}" : json) ?? new JsonObject(); }
        catch (JsonException) { return new JsonObject(); }
    }

    [HttpGet]
    public async Task<IActionResult> GetAll(CancellationToken ct)
    {
        var access = await AccessibleIds(ct);
        var all = await _db.Stunts.AsNoTracking().OrderBy(s => s.Category).ThenBy(s => s.Name).ToListAsync(ct);
        return Ok(all.Where(s => CanSee(s, access)).Select(s => ToDto(s, Sharing.CanEdit(CurrentUser, s.CreatorId))));
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetById(int id, CancellationToken ct)
    {
        var stunt = await _db.Stunts.AsNoTracking().FirstOrDefaultAsync(s => s.Id == id, ct);
        if (stunt is null || !CanSee(stunt, await AccessibleIds(ct)))
            return NotFound(new { message = $"No stunt found with id {id}." });
        return Ok(ToDto(stunt, Sharing.CanEdit(CurrentUser, stunt.CreatorId)));
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] StuntRequest request, CancellationToken ct)
    {
        var name = request.Name?.Trim() ?? "";
        if (name.Length == 0) return BadRequest(new { message = "Stunt name is required." });
        if (await _db.Stunts.AnyAsync(s => s.Name == name, ct))
            return Rule("name-taken", $"A stunt named '{name}' already exists.");

        var stunt = new StuntEntity { Name = name, CreatorId = CurrentUser.Id };
        var error = await Apply(stunt, request, ct);
        if (error is not null) return error;

        _db.Stunts.Add(stunt);
        await _db.SaveChangesAsync(ct);
        _db.StuntAccess.Add(new StuntAccessEntity { StuntId = stunt.Id, PlayerId = CurrentUser.Id, GrantedById = CurrentUser.Id, GrantedAt = DateTimeOffset.UtcNow });
        await _db.SaveChangesAsync(ct);
        return CreatedAtAction(nameof(GetById), new { id = stunt.Id }, ToDto(stunt, true));
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, [FromBody] StuntRequest request, CancellationToken ct)
    {
        var stunt = await _db.Stunts.FirstOrDefaultAsync(s => s.Id == id, ct);
        if (stunt is null || !CanSee(stunt, await AccessibleIds(ct)))
            return NotFound(new { message = $"No stunt found with id {id}." });
        if (!Sharing.CanEdit(CurrentUser, stunt.CreatorId))
            return CharacterAccessRules.Refusal("Only the stunt's creator can change it.");

        var name = request.Name?.Trim() ?? "";
        if (name.Length == 0) return BadRequest(new { message = "Stunt name is required." });
        if (!string.Equals(stunt.Name, name, StringComparison.Ordinal))
        {
            if (stunt.IsCanonical)
                return Rule("canonical-name", "Canonical stunts can't be renamed.");
            if (await _db.Stunts.AnyAsync(s => s.Name == name && s.Id != id, ct))
                return Rule("name-taken", $"A stunt named '{name}' already exists.");
            stunt.Name = name;
        }

        var error = await Apply(stunt, request, ct);
        if (error is not null) return error;
        await _db.SaveChangesAsync(ct);
        return Ok(ToDto(stunt, true));
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        var stunt = await _db.Stunts.FirstOrDefaultAsync(s => s.Id == id, ct);
        if (stunt is null || !CanSee(stunt, await AccessibleIds(ct)))
            return NotFound(new { message = $"No stunt found with id {id}." });
        if (!Sharing.CanEdit(CurrentUser, stunt.CreatorId))
            return CharacterAccessRules.Refusal("Only the stunt's creator can change it.");
        if (stunt.IsCanonical)
            return Rule("canonical-stunt", $"'{stunt.Name}' is a canonical stunt and can't be deleted.");

        // Another stunt lists it as a prerequisite?
        var others = await _db.Stunts.AsNoTracking().Where(s => s.Id != id).ToListAsync(ct);
        var dependant = others.FirstOrDefault(s =>
            StuntRules.ParsePrerequisites(s.PrerequisitesJson).Stunts.Any(r => r.StuntId == id));
        if (dependant is not null)
            return Rule("stunt-required", $"'{dependant.Name}' requires '{stunt.Name}'. Remove that prerequisite first.");

        // A live sheet holds it? (Sheets keep stunts in DataJson; old versions
        // keep their own copy of name + cost, so they don't block deletion.)
        var sheets = await _db.Characters.AsNoTracking().Select(c => new { c.Name, c.DataJson }).ToListAsync(ct);
        var holder = sheets.FirstOrDefault(c => SheetHasStunt(c.DataJson, id));
        if (holder is not null)
            return Rule("stunt-in-use", $"'{holder.Name}' has '{stunt.Name}'. Remove it from all character sheets first.");

        _db.Stunts.Remove(stunt);
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    private static bool SheetHasStunt(string dataJson, int stuntId)
    {
        try
        {
            var node = JsonNode.Parse(dataJson);
            return node?["Stunts"] is JsonArray arr &&
                   arr.Any(s => s?["StuntId"]?.GetValue<int>() == stuntId);
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            return false;
        }
    }

    // ----------------------------------------------------------------
    // Access
    // ----------------------------------------------------------------

    [HttpGet("{id:int}/access")]
    public async Task<IActionResult> GetAccess(int id, CancellationToken ct)
    {
        var stunt = await _db.Stunts.AsNoTracking().FirstOrDefaultAsync(s => s.Id == id, ct);
        if (stunt is null || !CanSee(stunt, await AccessibleIds(ct)))
            return NotFound(new { message = $"No stunt found with id {id}." });
        var access = await _db.StuntAccess.AsNoTracking()
            .Where(a => a.StuntId == id)
            .Select(a => new { a.PlayerId, a.GrantedById, a.GrantedAt })
            .ToListAsync(ct);
        return Ok(new { stunt.IsCanonical, access });
    }

    [HttpPost("{id:int}/access")]
    public async Task<IActionResult> GrantAccess(int id, [FromBody] AccessGrantRequest request, CancellationToken ct)
    {
        var stunt = await _db.Stunts.FirstOrDefaultAsync(s => s.Id == id, ct);
        if (stunt is null || !CanSee(stunt, await AccessibleIds(ct)))
            return NotFound(new { message = $"No stunt found with id {id}." });
        if (stunt.IsCanonical)
            return Rule("canonical-stunt", "Canonical stunts are visible to everyone.");
        if (!Sharing.CanShare(CurrentUser, stunt.CreatorId))
            return CharacterAccessRules.Refusal("Only the stunt's creator can change who it's shared with.");
        if (await _db.StuntAccess.AnyAsync(a => a.StuntId == id && a.PlayerId == request.PlayerId, ct))
            return Rule("already-granted", $"Player '{request.PlayerId}' already has access.");
        if (!await Sharing.AreFriends(_db, stunt.CreatorId!, request.PlayerId, ct))
            return Rule("not-friends", "You can only share with the owner's friends (Social tab).");

        _db.StuntAccess.Add(new StuntAccessEntity { StuntId = id, PlayerId = request.PlayerId, GrantedById = CurrentUser.Id, GrantedAt = DateTimeOffset.UtcNow });
        await _db.SaveChangesAsync(ct);
        return Ok(new { stuntId = id, request.PlayerId });
    }

    [HttpDelete("{id:int}/access/{playerId}")]
    public async Task<IActionResult> RevokeAccess(int id, string playerId, CancellationToken ct)
    {
        var stunt = await _db.Stunts.FirstOrDefaultAsync(s => s.Id == id, ct);
        if (stunt is null || !CanSee(stunt, await AccessibleIds(ct)))
            return NotFound(new { message = $"No stunt found with id {id}." });
        if (!Sharing.CanShare(CurrentUser, stunt.CreatorId))
            return CharacterAccessRules.Refusal("Only the stunt's creator can change who it's shared with.");
        if (stunt.CreatorId == playerId)
            return Rule("creator-access", "Can't revoke access from the stunt's creator.");
        var grants = await _db.StuntAccess.Where(a => a.StuntId == id && a.PlayerId == playerId).ToListAsync(ct);
        if (grants.Count == 0) return NotFound(new { message = $"Player '{playerId}' does not have access." });
        await Sharing.Revoke(_db, grants, ct); // and whatever they passed on
        return NoContent();
    }

    // ----------------------------------------------------------------
    // Validation + copy request → entity
    // ----------------------------------------------------------------

    /// <summary>
    /// Checks the request against the rules and copies it onto the entity.
    /// Prerequisite names are refreshed from the registry so they read
    /// correctly even if the referenced jutsu / stunt is later deleted.
    /// </summary>
    private async Task<IActionResult?> Apply(StuntEntity stunt, StuntRequest request, CancellationToken ct)
    {
        if (request.XpCost < 0) return Rule("negative-cost", "A stunt can't cost negative XP.");

        var category = StuntCategories.All.FirstOrDefault(c =>
            string.Equals(c, request.Category?.Trim(), StringComparison.OrdinalIgnoreCase)) ?? "General";

        var (pre, preError) = await PrerequisiteValidator.NormaliseAsync(
            _db, request.Prerequisites, stunt.Id == 0 ? null : stunt.Id, ct);
        if (preError is { } pe)
            return pe.Status == 409 ? Rule(pe.Reason, pe.Message) : BadRequest(new { message = pe.Message });

        // Effect: buffs stay in the BuffDef shape; combination checks.
        var effectNode = request.Effect ?? new JsonObject();
        StuntEffect effect;
        try
        {
            effect = JsonNulls.Strip(effectNode.DeepClone()).Deserialize<StuntEffect>(StuntRules.Json) ?? new StuntEffect();
        }
        catch (JsonException e)
        {
            return BadRequest(new { message = $"The stunt's effect isn't in the expected shape (at {e.Path})." });
        }
        var combo = StuntRules.CheckCombination(effect, request.XpCost,
            id => _db.Jutsu.AsNoTracking().Where(j => j.Id == id).Select(j => j.Element.ToString()).FirstOrDefault());
        if (combo is { } c) return Rule(c.Reason, c.Message);

        stunt.Description = Clean(request.Description);
        stunt.Category = category;
        stunt.XpCost = request.XpCost;
        stunt.PrerequisitesJson = JsonSerializer.Serialize(pre!, StuntRules.Json);
        stunt.EffectJson = effectNode.ToJsonString();
        stunt.EffectText = Clean(request.EffectText);
        stunt.Notes = Clean(request.Notes);
        stunt.TagsJson = JsonSerializer.Serialize(
            (request.Tags ?? new()).Select(t => t.Trim()).Where(t => t.Length > 0).Distinct().ToList());
        stunt.UpdatedAt = DateTimeOffset.UtcNow;
        return null;
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

public sealed record StuntRequest
{
    public string? Name { get; init; }
    public string? Description { get; init; }
    public string? Category { get; init; }
    public int XpCost { get; init; }
    public StuntPrerequisites? Prerequisites { get; init; }
    /// <summary>{ buffs: BuffDef[], combines: CombinationPart[], unlocksSkills: string[] }</summary>
    public JsonObject? Effect { get; init; }
    public string? EffectText { get; init; }
    public string? Notes { get; init; }
    public List<string>? Tags { get; init; }
}
