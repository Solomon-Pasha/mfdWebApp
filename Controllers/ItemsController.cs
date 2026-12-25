// ---------------------------------------------------------------------------
// ItemsController.cs
// The item registry (Items tab, rules: Weapons and Ninja Hands).
//
//   GET    /api/items                        — every item the player can see
//   GET    /api/items/{id}
//   POST   /api/items                        — create (creator gets access)
//   PUT    /api/items/{id}                   — edit (canonical: not the name)
//   DELETE /api/items/{id}                   — 409 if canonical or carried
//   GET / POST /api/items/{id}/access        — who it's shared with / share it
//   DELETE /api/items/{id}/access/{playerId}   (sharing: the creator or an admin)
//
// A weapon must work with Melee Weapons, Ranged Weapons or both; the weapon
// fields are cleared on every other category, and the armour fields (rating,
// what it stops, ablative) are cleared on everything but Armor. Rule refusals are 409s with
// { reason, message }, as for stunts.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;
using FatedToDie.Models;

namespace FatedToDie.Controllers;

[ServiceFilter(typeof(RequireAuthFilter))]
[ApiController]
[Route("api/items")]
public sealed class ItemsController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public ItemsController(FatedToDieDbContext db) => _db = db;

    private UserEntity CurrentUser => SessionMiddleware.GetUser(HttpContext)!;

    private ConflictObjectResult Rule(string reason, string message) => Conflict(new { reason, message });

    private static object ToDto(ItemEntity i) => new
    {
        i.Id, i.Name, i.Description, i.Category, i.Melee, i.Ranged, i.WeaponRating, i.Range,
        i.ArmorRating, i.ArmorStops, i.Ablative, i.Notes, i.IsCanonical, i.CreatorId, i.UpdatedAt,
    };

    /// <summary>The items this player may see: canonical, their own, shared, or all for an admin.</summary>
    private IQueryable<ItemEntity> Visible()
    {
        var me = CurrentUser;
        return me.IsAdmin ? _db.Items
            : _db.Items.Where(i => i.IsCanonical || i.CreatorId == me.Id || i.Access.Any(a => a.PlayerId == me.Id));
    }

    private Task<ItemEntity?> Find(int id, CancellationToken ct) => Visible().FirstOrDefaultAsync(i => i.Id == id, ct);

    private NotFoundObjectResult Missing(int id) => NotFound(new { message = $"No item found with id {id}." });

    [HttpGet]
    public async Task<IActionResult> GetAll(CancellationToken ct) =>
        Ok((await Visible().AsNoTracking().OrderBy(i => i.Name).ToListAsync(ct)).Select(ToDto));

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetById(int id, CancellationToken ct) =>
        await Find(id, ct) is { } item ? Ok(ToDto(item)) : Missing(id);

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] ItemRequest request, CancellationToken ct)
    {
        var item = new ItemEntity { Name = "", CreatorId = CurrentUser.Id };
        if (await Apply(item, request, ct) is { } error) return error;
        item.Access.Add(new ItemAccessEntity { PlayerId = CurrentUser.Id, GrantedById = CurrentUser.Id, GrantedAt = DateTimeOffset.UtcNow });
        _db.Items.Add(item);
        await _db.SaveChangesAsync(ct);
        return CreatedAtAction(nameof(GetById), new { id = item.Id }, ToDto(item));
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, [FromBody] ItemRequest request, CancellationToken ct)
    {
        if (await Find(id, ct) is not { } item) return Missing(id);
        if (await Apply(item, request, ct) is { } error) return error;
        await _db.SaveChangesAsync(ct);
        return Ok(ToDto(item));
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        if (await Find(id, ct) is not { } item) return Missing(id);
        if (item.IsCanonical)
            return Rule("canonical-item", $"'{item.Name}' is a canonical item and can't be deleted.");

        // Inventories live in the sheet JSON, so look through the sheets
        var sheets = await _db.Characters.AsNoTracking().Select(c => new { c.Name, c.DataJson }).ToListAsync(ct);
        if (sheets.FirstOrDefault(c => ItemRules.SheetItemIds(c.DataJson).Contains(id)) is { } holder)
            return Rule("item-in-use", $"'{holder.Name}' carries '{item.Name}'. Remove it from all inventories first.");

        _db.Items.Remove(item);
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    // ── Access ──────────────────────────────────────────────────────────────

    [HttpGet("{id:int}/access")]
    public async Task<IActionResult> GetAccess(int id, CancellationToken ct)
    {
        if (await Find(id, ct) is not { } item) return Missing(id);
        var access = await _db.ItemAccess.AsNoTracking().Where(a => a.ItemId == id)
            .Select(a => new { a.PlayerId, a.GrantedById, a.GrantedAt }).ToListAsync(ct);
        return Ok(new { item.IsCanonical, access });
    }

    [HttpPost("{id:int}/access")]
    public async Task<IActionResult> GrantAccess(int id, [FromBody] AccessGrantRequest request, CancellationToken ct)
    {
        if (await Find(id, ct) is not { } item) return Missing(id);
        if (item.IsCanonical) return Rule("canonical-item", "Canonical items are visible to everyone.");
        if (!Sharing.CanShare(CurrentUser, item.CreatorId))
            return CharacterAccessRules.Refusal("Only the item's creator can change who it's shared with.");
        if (await _db.ItemAccess.AnyAsync(a => a.ItemId == id && a.PlayerId == request.PlayerId, ct))
            return Rule("already-granted", $"Player '{request.PlayerId}' already has access.");
        _db.ItemAccess.Add(new ItemAccessEntity { ItemId = id, PlayerId = request.PlayerId, GrantedById = CurrentUser.Id, GrantedAt = DateTimeOffset.UtcNow });
        await _db.SaveChangesAsync(ct);
        return Ok(new { itemId = id, request.PlayerId });
    }

    [HttpDelete("{id:int}/access/{playerId}")]
    public async Task<IActionResult> RevokeAccess(int id, string playerId, CancellationToken ct)
    {
        if (await Find(id, ct) is not { } item) return Missing(id);
        if (!Sharing.CanShare(CurrentUser, item.CreatorId))
            return CharacterAccessRules.Refusal("Only the item's creator can change who it's shared with.");
        if (item.CreatorId == playerId) return Rule("creator-access", "Can't revoke access from the item's creator.");
        var grants = await _db.ItemAccess.Where(a => a.ItemId == id && a.PlayerId == playerId).ToListAsync(ct);
        if (grants.Count == 0) return NotFound(new { message = $"Player '{playerId}' does not have access." });
        await Sharing.Revoke(_db, grants, ct); // and whatever they passed on
        return NoContent();
    }

    // ── Validation ──────────────────────────────────────────────────────────

    /// <summary>Checks the request and copies it onto the item; null when fine.</summary>
    private async Task<IActionResult?> Apply(ItemEntity item, ItemRequest r, CancellationToken ct)
    {
        var name = r.Name?.Trim() ?? "";
        if (name.Length == 0) return BadRequest(new { message = "Item name is required." });
        if (name.Length > 200) return BadRequest(new { message = "Item names can be at most 200 characters." });
        var category = ItemRules.Categories.FirstOrDefault(c => string.Equals(c, r.Category?.Trim(), StringComparison.OrdinalIgnoreCase));
        if (category is null)
            return BadRequest(new { message = $"Category must be one of: {string.Join(", ", ItemRules.Categories)}." });

        bool weapon = category == ItemRules.Weapon;
        bool armor = category == ItemRules.Armor;
        if (weapon && !r.Melee && !r.Ranged)
            return Rule("weapon-use", "A weapon must work with Melee Weapons, Ranged Weapons or both.");
        if (weapon && r.WeaponRating is < 0 or > ItemRules.MaxRating)
            return BadRequest(new { message = $"Weapon rating must be between 0 and {ItemRules.MaxRating}." });
        if (weapon && r.Ranged && r.Range is < 0 or > ItemRules.MaxRange)
            return BadRequest(new { message = $"Range must be between 0 and {ItemRules.MaxRange} zones." });
        var stops = armor ? ItemRules.ArmorStopsKinds.FirstOrDefault(k => string.Equals(k, r.ArmorStops?.Trim(), StringComparison.OrdinalIgnoreCase)) : null;
        if (armor && stops is null)
            return BadRequest(new { message = $"Armor must stop one of: {string.Join(", ", ItemRules.ArmorStopsKinds)}." });
        if (armor && r.ArmorRating is < 0 or > ItemRules.MaxRating)
            return BadRequest(new { message = $"Armor rating must be between 0 and {ItemRules.MaxRating}." });

        if (item.Name != name)
        {
            if (item.IsCanonical) return Rule("canonical-name", "Canonical items can't be renamed.");
            if (await _db.Items.AnyAsync(i => i.Name == name && i.Id != item.Id, ct))
                return Rule("name-taken", $"An item named '{name}' already exists.");
        }

        item.Name = name;
        item.Category = category;
        item.Description = Clean(r.Description);
        item.Notes = Clean(r.Notes);
        item.Melee = weapon && r.Melee;
        item.Ranged = weapon && r.Ranged;
        item.WeaponRating = weapon ? r.WeaponRating : 0;
        item.Range = item.Ranged ? r.Range : 0;
        item.ArmorRating = armor ? r.ArmorRating : 0;
        item.ArmorStops = armor ? stops! : "Physical";
        item.Ablative = armor && r.Ablative;
        item.UpdatedAt = DateTimeOffset.UtcNow;
        return null;
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

public sealed record ItemRequest
{
    public string? Name { get; init; }
    public string? Description { get; init; }
    public string? Category { get; init; }
    public bool Melee { get; init; }
    public bool Ranged { get; init; }
    public int WeaponRating { get; init; }
    public int Range { get; init; } = 2;
    public int ArmorRating { get; init; }
    /// <summary>"Physical" (default), "Energy" or "Both" (armour only).</summary>
    public string? ArmorStops { get; init; }
    public bool Ablative { get; init; }
    public string? Notes { get; init; }
}
