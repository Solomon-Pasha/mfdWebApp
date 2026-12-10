// ---------------------------------------------------------------------------
// CharacterVersionsController.cs
// Git-style version history with branches for character sheets (data model
// in Data/Entities/CharacterVersionEntities.cs).
//
//   GET    /api/characters/{id}/versions                 — log: branches, active branch, versions (no snapshots)
//   GET    /api/characters/{id}/versions/{vid}           — one version incl. its snapshot (read-only view / compare)
//   POST   /api/characters/{id}/versions                 — commit: snapshot the live sheet onto the active branch
//   POST   /api/characters/{id}/versions/{vid}/restore   — copy a version into the live sheet as a new version on the active branch
//   POST   /api/characters/{id}/branches                 — create a branch at a version { name, fromVersionId }
//   POST   /api/characters/{id}/branches/{name}/checkout — switch the live sheet to that branch's head
//   DELETE /api/characters/{id}/branches/{name}          — delete a branch (not main, not the active one)
//
// Model: the live Character row is always the head of ActiveBranch. Saving
// in the creator = PUT the sheet, sync jutsu, then POST a commit here, which
// snapshots the live row. Checking out a branch copies its head into the
// live row, so the checked-out branch is also what combat uses (there is no
// separate "make active" step). If the live row was changed outside the
// editor (combat write-back) since the last commit, checkout first commits
// it as "Auto-save before switching branch" so nothing is lost.
//
// Access: same as the sheet — the owner, anyone in CharacterAccess, or an
// admin. Rule-based refusals are 409 { reason, message }.
// ---------------------------------------------------------------------------

using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;
using FatedToDie.Models;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/characters/{characterId}")]
[ServiceFilter(typeof(RequireAuthFilter))]
public sealed partial class CharacterVersionsController : ControllerBase
{
    public const string MainBranch = "main";

    private static readonly JsonSerializerOptions SnapshotJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() },
    };

    private readonly FatedToDieDbContext _db;

    public CharacterVersionsController(FatedToDieDbContext db)
    {
        _db = db;
    }

    // ----------------------------------------------------------------
    // Endpoints
    // ----------------------------------------------------------------

    [HttpGet("versions")]
    public async Task<IActionResult> GetLog(string characterId, CancellationToken ct)
    {
        var (entity, denied) = await LoadAccessible(characterId, ct);
        if (entity is null) return denied!;

        // A character saved before history existed gets its live sheet
        // recorded as the first version on main.
        if (!await _db.CharacterBranches.AnyAsync(b => b.CharacterId == characterId, ct))
        {
            await Commit(entity, "Initial version (sheet before history)", CurrentUserId, ct);
            await _db.SaveChangesAsync(ct);
        }

        return Ok(await BuildLog(entity, ct));
    }

    [HttpGet("versions/{versionId}")]
    public async Task<IActionResult> GetVersion(string characterId, string versionId, CancellationToken ct)
    {
        var (entity, denied) = await LoadAccessible(characterId, ct);
        if (entity is null) return denied!;

        var version = await _db.CharacterVersions.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == versionId && v.CharacterId == characterId, ct);
        if (version is null)
            return NotFound(new { message = $"No version '{versionId}' for this character." });

        var authorName = await _db.Users.AsNoTracking()
            .Where(u => u.Id == version.AuthorId).Select(u => u.Username).FirstOrDefaultAsync(ct);

        return Ok(new
        {
            version = ToSummary(version, authorName),
            snapshot = JsonDocument.Parse(version.SnapshotJson).RootElement,
        });
    }

    /// <summary>Snapshot the live sheet as a new version on the active branch.</summary>
    [HttpPost("versions")]
    public async Task<IActionResult> CommitLive(string characterId, [FromBody] CommitRequest request, CancellationToken ct)
    {
        var (entity, denied) = await LoadAccessible(characterId, ct);
        if (entity is null) return denied!;

        if (request.Branch is not null && request.Branch != entity.ActiveBranch)
            return Conflict(new
            {
                reason = "branch-mismatch",
                message = $"This sheet is on branch '{entity.ActiveBranch}', not '{request.Branch}'.",
            });

        var (version, created) = await Commit(entity, request.Message, CurrentUserId, ct);
        await _db.SaveChangesAsync(ct);
        return Ok(new { versionId = version.Id, number = version.Number, unchanged = !created });
    }

    /// <summary>Restore: copy a version into the live sheet and commit it
    /// as a new version on the active branch (history is never rewritten).</summary>
    [HttpPost("versions/{versionId}/restore")]
    public async Task<IActionResult> Restore(string characterId, string versionId, [FromBody] RestoreRequest? request, CancellationToken ct)
    {
        var (entity, denied) = await LoadAccessible(characterId, ct);
        if (entity is null) return denied!;

        var version = await _db.CharacterVersions.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == versionId && v.CharacterId == characterId, ct);
        if (version is null)
            return NotFound(new { message = $"No version '{versionId}' for this character." });

        await EnsureHistory(entity, ct); // keeps whatever was live before as a version
        await ApplySnapshot(entity, ParseSnapshot(version.SnapshotJson), ct);
        var message = string.IsNullOrWhiteSpace(request?.Message)
            ? $"Restore of #{version.Number} ({version.BranchName})"
            : request!.Message;
        var (restored, _) = await Commit(entity, message, CurrentUserId, ct);
        await _db.SaveChangesAsync(ct);
        return Ok(new { versionId = restored.Id, number = restored.Number });
    }

    [HttpPost("branches")]
    public async Task<IActionResult> CreateBranch(string characterId, [FromBody] CreateBranchRequest request, CancellationToken ct)
    {
        var (entity, denied) = await LoadAccessible(characterId, ct);
        if (entity is null) return denied!;

        var name = (request.Name ?? "").Trim();
        if (!BranchNameRegex().IsMatch(name))
            return Conflict(new
            {
                reason = "bad-branch-name",
                message = "Branch names are 1–64 letters, digits, '-', '_' or '.'.",
            });

        await EnsureHistory(entity, ct);
        await _db.SaveChangesAsync(ct);

        if (await _db.CharacterBranches.AnyAsync(b => b.CharacterId == characterId && b.Name == name, ct))
            return Conflict(new { reason = "branch-exists", message = $"Branch '{name}' already exists." });

        var from = await _db.CharacterVersions.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == request.FromVersionId && v.CharacterId == characterId, ct);
        if (from is null)
            return NotFound(new { message = $"No version '{request.FromVersionId}' for this character." });

        _db.CharacterBranches.Add(new CharacterBranchEntity
        {
            CharacterId = characterId,
            Name = name,
            HeadVersionId = from.Id,
            BaseVersionId = from.Id,
            CreatedBy = CurrentUserId,
            CreatedAt = DateTimeOffset.UtcNow,
        });
        await _db.SaveChangesAsync(ct);

        if (request.Checkout)
            await CheckoutInternal(entity, name, ct);

        return Ok(await BuildLog(entity, ct));
    }

    [HttpPost("branches/{name}/checkout")]
    public async Task<IActionResult> Checkout(string characterId, string name, CancellationToken ct)
    {
        var (entity, denied) = await LoadAccessible(characterId, ct);
        if (entity is null) return denied!;

        await EnsureHistory(entity, ct);
        await _db.SaveChangesAsync(ct);

        if (!await _db.CharacterBranches.AnyAsync(b => b.CharacterId == characterId && b.Name == name, ct))
            return NotFound(new { message = $"No branch '{name}'." });

        await CheckoutInternal(entity, name, ct);
        return Ok(await BuildLog(entity, ct));
    }

    [HttpDelete("branches/{name}")]
    public async Task<IActionResult> DeleteBranch(string characterId, string name, CancellationToken ct)
    {
        var (entity, denied) = await LoadAccessible(characterId, ct);
        if (entity is null) return denied!;

        if (name == MainBranch)
            return Conflict(new { reason = "main-branch", message = "The main branch can't be deleted." });
        if (name == entity.ActiveBranch)
            return Conflict(new
            {
                reason = "active-branch",
                message = "Switch to another branch before deleting this one (it's the sheet combat uses).",
            });

        var branch = await _db.CharacterBranches
            .FirstOrDefaultAsync(b => b.CharacterId == characterId && b.Name == name, ct);
        if (branch is null)
            return NotFound(new { message = $"No branch '{name}'." });

        // The versions stay: they are history, and other branches may
        // descend from them. Only the pointer goes.
        _db.CharacterBranches.Remove(branch);
        await _db.SaveChangesAsync(ct);
        return Ok(await BuildLog(entity, ct));
    }

    // ----------------------------------------------------------------
    // Core operations
    // ----------------------------------------------------------------

    private string CurrentUserId => SessionMiddleware.GetUser(HttpContext)!.Id;

    /// <summary>
    /// Loads the character (tracked, with skills) if the caller may see it:
    /// owner, CharacterAccess row, or admin. Returns the refusal otherwise.
    /// </summary>
    private async Task<(CharacterEntity?, IActionResult?)> LoadAccessible(string characterId, CancellationToken ct)
    {
        var user = SessionMiddleware.GetUser(HttpContext)!;
        var entity = await _db.Characters
            .Include(c => c.CharacterSkills).ThenInclude(cs => cs.Skill)
            .FirstOrDefaultAsync(c => c.Id == characterId, ct);
        if (entity is null)
            return (null, NotFound(new { message = $"No character found with id '{characterId}'." }));

        var allowed = user.IsAdmin
            || entity.OwnerId == user.Id
            || await _db.CharacterAccess.AnyAsync(a => a.CharacterId == characterId && a.PlayerId == user.Id, ct);
        if (!allowed)
            return (null, StatusCode(403, new { message = "You don't have access to this character." }));

        return (entity, null);
    }

    /// <summary>Makes sure main exists (committing the live sheet as its first version).</summary>
    private async Task EnsureHistory(CharacterEntity entity, CancellationToken ct)
    {
        if (await _db.CharacterBranches.AnyAsync(b => b.CharacterId == entity.Id, ct)) return;
        await Commit(entity, "Initial version (sheet before history)", CurrentUserId, ct);
    }

    /// <summary>
    /// Snapshots the live sheet onto the active branch. If nothing changed
    /// since the branch head, no version is added and the head is returned.
    /// Creates the branch (normally main) if it doesn't exist yet. Caller
    /// saves changes.
    /// </summary>
    private async Task<(CharacterVersionEntity Version, bool Created)> Commit(
        CharacterEntity entity, string? message, string authorId, CancellationToken ct)
    {
        var snapshot = await BuildSnapshot(entity, ct);
        var (json, hash) = Serialize(snapshot);

        var branch = await _db.CharacterBranches
            .FirstOrDefaultAsync(b => b.CharacterId == entity.Id && b.Name == entity.ActiveBranch, ct)
            ?? _db.CharacterBranches.Local.FirstOrDefault(b => b.CharacterId == entity.Id && b.Name == entity.ActiveBranch);

        CharacterVersionEntity? head = null;
        if (branch is not null)
        {
            head = await _db.CharacterVersions.FirstOrDefaultAsync(v => v.Id == branch.HeadVersionId, ct)
                ?? _db.CharacterVersions.Local.FirstOrDefault(v => v.Id == branch.HeadVersionId);
            if (head is not null && head.ContentHash == hash)
                return (head, false);
        }

        var dbMax = await _db.CharacterVersions
            .Where(v => v.CharacterId == entity.Id)
            .MaxAsync(v => (int?)v.Number, ct) ?? 0;
        var localMax = _db.CharacterVersions.Local
            .Where(v => v.CharacterId == entity.Id).Select(v => v.Number).DefaultIfEmpty(0).Max();

        var version = new CharacterVersionEntity
        {
            Id = Guid.NewGuid().ToString("N"),
            CharacterId = entity.Id,
            Number = Math.Max(dbMax, localMax) + 1,
            BranchName = entity.ActiveBranch,
            ParentVersionId = head?.Id,
            Message = string.IsNullOrWhiteSpace(message) ? null : message.Trim()[..Math.Min(message.Trim().Length, 500)],
            AuthorId = authorId,
            CreatedAt = DateTimeOffset.UtcNow,
            SnapshotJson = json,
            ContentHash = hash,
        };
        _db.CharacterVersions.Add(version);

        if (branch is null)
        {
            _db.CharacterBranches.Add(new CharacterBranchEntity
            {
                CharacterId = entity.Id,
                Name = entity.ActiveBranch,
                HeadVersionId = version.Id,
                CreatedBy = authorId,
                CreatedAt = version.CreatedAt,
            });
        }
        else
        {
            branch.HeadVersionId = version.Id;
        }
        return (version, true);
    }

    /// <summary>Switches the live sheet to a branch's head (auto-saving
    /// any uncommitted live changes on the current branch first).</summary>
    private async Task CheckoutInternal(CharacterEntity entity, string name, CancellationToken ct)
    {
        if (name == entity.ActiveBranch) return;

        await Commit(entity, "Auto-save before switching branch", CurrentUserId, ct);

        var branch = await _db.CharacterBranches.FirstAsync(b => b.CharacterId == entity.Id && b.Name == name, ct);
        var head = _db.CharacterVersions.Local.FirstOrDefault(v => v.Id == branch.HeadVersionId)
            ?? await _db.CharacterVersions.AsNoTracking().FirstAsync(v => v.Id == branch.HeadVersionId, ct);

        await ApplySnapshot(entity, ParseSnapshot(head.SnapshotJson), ct);
        entity.ActiveBranch = name;
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>The live sheet + known jutsu, as stored in a version.</summary>
    private async Task<CharacterSnapshot> BuildSnapshot(CharacterEntity entity, CancellationToken ct)
    {
        var sheet = CharacterMapper.ToModel(entity);
        var jutsu = await _db.CharacterJutsu.AsNoTracking()
            .Where(cj => cj.CharacterId == entity.Id)
            .Include(cj => cj.Jutsu)
            .ToListAsync(ct);

        return new CharacterSnapshot
        {
            Sheet = sheet,
            Jutsu = jutsu
                .OrderBy(cj => cj.JutsuId)
                .Select(cj => new SnapshotJutsu
                {
                    JutsuId = cj.JutsuId,
                    Name = cj.Jutsu.Name,
                    Element = cj.Jutsu.Element.ToString(),
                    Type = cj.Jutsu.Type.ToString(),
                    Level = cj.Level,
                })
                .ToList(),
        };
    }

    /// <summary>
    /// Copies a snapshot into the live row: DataJson, skill rows and jutsu
    /// rows. Id, owner, creation time and active branch stay as they are.
    /// Skills or jutsu that no longer exist in the registry are dropped.
    /// Caller saves changes.
    /// </summary>
    private async Task ApplySnapshot(CharacterEntity entity, CharacterSnapshot snapshot, CancellationToken ct)
    {
        var sheet = snapshot.Sheet;
        var names = sheet.Skills.Keys.ToList();
        var skillIds = await _db.Skills
            .Where(s => names.Contains(s.Name))
            .ToDictionaryAsync(s => s.Name, s => s.Id, ct);

        // Re-serialise through the mapper with this character's identity.
        var restored = new Character
        {
            Id = entity.Id,
            OwnerId = entity.OwnerId,
            Name = sheet.Name,
            IsNpc = sheet.IsNpc,
            IsCivilian = sheet.IsCivilian,
            Skills = sheet.Skills,
            TotalXp = sheet.TotalXp,
            FatePoints = sheet.FatePoints,
            Aspects = sheet.Aspects,
            Stunts = sheet.Stunts is { Count: > 0 } ? sheet.Stunts : null, // older snapshots have none
            PhysicalStress = sheet.PhysicalStress,
            MentalStress = sheet.MentalStress,
            PhysicalConsequences = sheet.PhysicalConsequences,
            MentalConsequences = sheet.MentalConsequences,
            Chakra = sheet.Chakra,
            Weapons = sheet.Weapons,
            Armor = sheet.Armor,
            PortraitUrl = sheet.PortraitUrl,
            Notes = sheet.Notes,
            CreatedAt = entity.CreatedAt,
            UpdatedAt = DateTimeOffset.UtcNow,
        };

        var updated = CharacterMapper.ToEntity(restored);
        updated.ActiveBranch = entity.ActiveBranch;
        _db.Entry(entity).CurrentValues.SetValues(updated);

        _db.CharacterSkills.RemoveRange(entity.CharacterSkills);
        var skillRows = CharacterMapper.BuildSkillRows(entity.Id, restored.Skills, skillIds).ToList();
        _db.CharacterSkills.AddRange(skillRows);

        var oldJutsu = await _db.CharacterJutsu.Where(cj => cj.CharacterId == entity.Id).ToListAsync(ct);
        _db.CharacterJutsu.RemoveRange(oldJutsu);
        var wanted = snapshot.Jutsu.Select(j => j.JutsuId).ToList();
        var existing = await _db.Jutsu.Where(j => wanted.Contains(j.Id)).Select(j => j.Id).ToListAsync(ct);
        foreach (var j in snapshot.Jutsu.Where(j => existing.Contains(j.JutsuId)))
            _db.CharacterJutsu.Add(new CharacterJutsuEntity { CharacterId = entity.Id, JutsuId = j.JutsuId, Level = j.Level });

        // Later reads in this request (Commit → BuildSnapshot) must see the
        // new rows, so save now and reload the skill navigation.
        await _db.SaveChangesAsync(ct);
        await _db.Entry(entity).Collection(c => c.CharacterSkills).Query().Include(cs => cs.Skill).LoadAsync(ct);
    }

    private async Task<object> BuildLog(CharacterEntity entity, CancellationToken ct)
    {
        var versions = await _db.CharacterVersions.AsNoTracking()
            .Where(v => v.CharacterId == entity.Id)
            .OrderByDescending(v => v.Number)
            .Select(v => new { v.Id, v.Number, v.BranchName, v.ParentVersionId, v.Message, v.AuthorId, v.CreatedAt })
            .ToListAsync(ct);
        var branches = await _db.CharacterBranches.AsNoTracking()
            .Where(b => b.CharacterId == entity.Id)
            .ToListAsync(ct);
        var authorIds = versions.Select(v => v.AuthorId).Distinct().ToList();
        var authors = await _db.Users.AsNoTracking()
            .Where(u => authorIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.Username, ct);

        return new
        {
            activeBranch = entity.ActiveBranch,
            branches = branches
                .OrderBy(b => b.Name == MainBranch ? 0 : 1).ThenBy(b => b.Name)
                .Select(b => new { name = b.Name, headVersionId = b.HeadVersionId, baseVersionId = b.BaseVersionId, createdAt = b.CreatedAt }),
            versions = versions.Select(v => new VersionSummary
            {
                Id = v.Id,
                Number = v.Number,
                BranchName = v.BranchName,
                ParentVersionId = v.ParentVersionId,
                Message = v.Message,
                AuthorId = v.AuthorId,
                AuthorName = authors.GetValueOrDefault(v.AuthorId),
                CreatedAt = v.CreatedAt,
            }),
        };
    }

    private static VersionSummary ToSummary(CharacterVersionEntity v, string? authorName) => new()
    {
        Id = v.Id,
        Number = v.Number,
        BranchName = v.BranchName,
        ParentVersionId = v.ParentVersionId,
        Message = v.Message,
        AuthorId = v.AuthorId,
        AuthorName = authorName,
        CreatedAt = v.CreatedAt,
    };

    /// <summary>JSON + content hash. The hash ignores UpdatedAt so a save
    /// that changes nothing else counts as unchanged.</summary>
    private static (string Json, string Hash) Serialize(CharacterSnapshot snapshot)
    {
        var json = JsonSerializer.Serialize(snapshot, SnapshotJson);
        var updatedAt = snapshot.Sheet.UpdatedAt;
        snapshot.Sheet.UpdatedAt = snapshot.Sheet.CreatedAt;
        var keyJson = JsonSerializer.Serialize(snapshot, SnapshotJson);
        snapshot.Sheet.UpdatedAt = updatedAt;
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(keyJson)));
        return (json, hash);
    }

    private static CharacterSnapshot ParseSnapshot(string json) =>
        JsonSerializer.Deserialize<CharacterSnapshot>(json, SnapshotJson)
        ?? throw new InvalidOperationException("Unreadable version snapshot.");

    [GeneratedRegex(@"^[A-Za-z0-9_.\-]{1,64}$")]
    private static partial Regex BranchNameRegex();
}

/// <summary>What a version stores: the full sheet (incl. its stunts, each
/// with name + XP cost) and the known jutsu (with name/element so XP can be
/// compared even if a jutsu is deleted).</summary>
public sealed class CharacterSnapshot
{
    public int Format { get; init; } = 1;
    public required Character Sheet { get; init; }
    public List<SnapshotJutsu> Jutsu { get; init; } = new();
}

public sealed record SnapshotJutsu
{
    public int JutsuId { get; init; }
    public required string Name { get; init; }
    public required string Element { get; init; }
    public required string Type { get; init; }
    public int Level { get; init; }
}

public sealed record VersionSummary
{
    public required string Id { get; init; }
    public int Number { get; init; }
    public required string BranchName { get; init; }
    public string? ParentVersionId { get; init; }
    public string? Message { get; init; }
    public required string AuthorId { get; init; }
    public string? AuthorName { get; init; }
    public required DateTimeOffset CreatedAt { get; init; }
}

public sealed record CommitRequest
{
    public string? Message { get; init; }
    /// <summary>Branch the editor saved on; must match the active branch.</summary>
    public string? Branch { get; init; }
}

public sealed record RestoreRequest
{
    public string? Message { get; init; }
}

public sealed record CreateBranchRequest
{
    public string? Name { get; init; }
    public required string FromVersionId { get; init; }
    /// <summary>Also switch the live sheet to the new branch.</summary>
    public bool Checkout { get; init; } = true;
}
