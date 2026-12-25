// ---------------------------------------------------------------------------
// SkillsController.cs
// REST endpoints for the Skills reference table.
//   GET  /api/skills        — the skills you can see, used by character builder dropdown
//   GET  /api/skills/{id}   — single skill by id
//   POST /api/skills        — create a new custom skill
//   PUT  /api/skills/{id}   — update an existing skill
//   DELETE /api/skills/{id} — delete a custom skill
// A custom skill is edited and deleted by its creator or an admin
// (Data/Sharing.cs) and shared in the Social tab; the creator is whoever is
// signed in when it's made. Skills made before that was recorded have no
// creator and stay open to everyone.
// Custom skills can carry requirements (PrerequisitesJson, the stunt
// requirements shape — e.g. Vampiric Dew needs the Wakahisa bloodline);
// they're checked by Data/PrerequisiteValidator and only warn on sheets.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;
using FatedToDie.Models;

namespace FatedToDie.Controllers;

[ServiceFilter(typeof(RequireAuthFilter))]
[ApiController]
[Route("api/skills")]
public sealed class SkillsController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public SkillsController(FatedToDieDbContext db)
    {
        _db = db;
    }

    private UserEntity CurrentUser => SessionMiddleware.GetUser(HttpContext)!;

    /// <summary>The skills this player may see (Data/Sharing.cs); the rest answer 404.</summary>
    private IQueryable<SkillEntity> Visible => Sharing.VisibleSkills(_db, CurrentUser);

    private IActionResult PrereqProblem(PrerequisiteError e) => e.Status == 409
        ? Conflict(new { reason = e.Reason, message = e.Message })
        : BadRequest(new { message = e.Message });

    /// <summary>
    /// GET /api/skills
    /// Returns all skills ordered by category then name.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAll(CancellationToken cancellationToken)
    {
        var skills = await Visible
            .AsNoTracking()
            .OrderBy(s => s.Category)
            .ThenBy(s => s.Name)
            .ToListAsync(cancellationToken);

        return Ok(skills);
    }

    /// <summary>
    /// GET /api/skills/{id}
    /// Returns a single skill by its id.
    /// </summary>
    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetById(int id, CancellationToken cancellationToken)
    {
        var skill = await Visible
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == id, cancellationToken);

        if (skill is null)
            return NotFound(new { message = $"No skill found with id {id}." });

        return Ok(skill);
    }

    /// <summary>
    /// POST /api/skills
    /// Creates a new custom skill.
    /// Returns 409 Conflict if a skill with the same name already exists.
    /// </summary>
    [HttpPost]
    public async Task<IActionResult> Create(
        [FromBody] CreateSkillRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
            return BadRequest(new { message = "Skill name is required." });

        if (request.CostMultiplier <= 0)
            return BadRequest(new { message = "Cost multiplier must be greater than zero." });

        var nameExists = await _db.Skills
            .AnyAsync(s => s.Name == request.Name.Trim(), cancellationToken);

        if (nameExists)
            return Conflict(new { message = $"A skill named '{request.Name.Trim()}' already exists." });

        var (pre, preError) = await PrerequisiteValidator.NormaliseAsync(_db, request.Prerequisites, null, cancellationToken);
        if (preError is { } pe) return PrereqProblem(pe);

        var skill = new SkillEntity
        {
            Name = request.Name.Trim(),
            Category = request.Category.Trim(),
            CostMultiplier = request.CostMultiplier,
            RequiresSpecialization = request.RequiresSpecialization,
            Description = request.Description?.Trim() ?? string.Empty,
            IsCanonical = false,
            CreatorId = CurrentUser.Id,
            TagsJson = request.TagsJson ?? "[]",
            PrerequisitesJson = PrerequisiteValidator.Serialize(pre!),
        };

        _db.Skills.Add(skill);
        await _db.SaveChangesAsync(cancellationToken);

        return CreatedAtAction(nameof(GetById), new { id = skill.Id }, skill);
    }

    /// <summary>
    /// PUT /api/skills/{id}
    /// Updates an existing custom skill's editable fields.
    /// Canonical skills cannot be edited — their definitions come from
    /// the rules document and are managed via SkillSeeder.
    /// </summary>
    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(
        int id,
        [FromBody] UpdateSkillRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
            return BadRequest(new { message = "Skill name is required." });

        if (request.CostMultiplier <= 0)
            return BadRequest(new { message = "Cost multiplier must be greater than zero." });

        var skill = await Visible
            .FirstOrDefaultAsync(s => s.Id == id, cancellationToken);

        if (skill is null)
            return NotFound(new { message = $"No skill found with id {id}." });

        if (skill.IsCanonical)
            return BadRequest(new
            {
                message = $"'{skill.Name}' is a canonical skill and cannot be edited."
            });
        if (!Sharing.CanEdit(CurrentUser, skill.CreatorId))
            return CharacterAccessRules.Refusal("Only the skill's creator can change it.");

        if (!string.Equals(skill.Name, request.Name.Trim(), StringComparison.Ordinal))
        {
            var nameExists = await _db.Skills
                .AnyAsync(s => s.Name == request.Name.Trim() && s.Id != id, cancellationToken);

            if (nameExists)
                return Conflict(new
                {
                    message = $"A skill named '{request.Name.Trim()}' already exists."
                });
        }

        skill.Name = request.Name.Trim();
        skill.Category = request.Category.Trim();
        skill.CostMultiplier = request.CostMultiplier;
        skill.RequiresSpecialization = request.RequiresSpecialization;
        skill.Description = request.Description?.Trim() ?? string.Empty;
        skill.TagsJson = request.TagsJson ?? "[]";
        if (request.Prerequisites is not null)
        {
            var (pre, preError) = await PrerequisiteValidator.NormaliseAsync(_db, request.Prerequisites, null, cancellationToken);
            if (preError is { } pe) return PrereqProblem(pe);
            skill.PrerequisitesJson = PrerequisiteValidator.Serialize(pre!);
        }

        await _db.SaveChangesAsync(cancellationToken);

        return Ok(skill);
    }

    /// <summary>
    /// DELETE /api/skills/{id}
    /// Deletes a custom skill. Refuses if the skill is canonical or if
    /// any characters currently have this skill (to avoid orphaned data).
    /// </summary>
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken cancellationToken)
    {
        var skill = await Visible
            .FirstOrDefaultAsync(s => s.Id == id, cancellationToken);

        if (skill is null)
            return NotFound(new { message = $"No skill found with id {id}." });

        if (skill.IsCanonical)
            return BadRequest(new
            {
                message = $"'{skill.Name}' is a canonical skill and cannot be deleted."
            });
        if (!Sharing.CanEdit(CurrentUser, skill.CreatorId))
            return CharacterAccessRules.Refusal("Only the skill's creator can change it.");

        var inUse = await _db.CharacterSkills
            .AnyAsync(cs => cs.SkillId == id, cancellationToken);

        if (inUse)
            return Conflict(new
            {
                message = $"'{skill.Name}' is used by one or more characters and cannot be deleted. " +
                          "Remove it from all character sheets first."
            });

        _db.Skills.Remove(skill);
        await _db.SaveChangesAsync(cancellationToken);

        return NoContent();
    }
}

public sealed record CreateSkillRequest
{
    public required string Name { get; init; }
    public required string Category { get; init; }
    public double CostMultiplier { get; init; } = 1.0;
    public bool RequiresSpecialization { get; init; }
    public string? Description { get; init; }
    public string? TagsJson { get; init; }
    /// <summary>Requirements (stunt requirements shape); null = none / unchanged.</summary>
    public StuntPrerequisites? Prerequisites { get; init; }
}

public sealed record UpdateSkillRequest
{
    public required string Name { get; init; }
    public required string Category { get; init; }
    public double CostMultiplier { get; init; } = 1.0;
    public bool RequiresSpecialization { get; init; }
    public string? Description { get; init; }
    public string? TagsJson { get; init; }
    /// <summary>Requirements (stunt requirements shape); null = none / unchanged.</summary>
    public StuntPrerequisites? Prerequisites { get; init; }
}
