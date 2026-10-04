// ---------------------------------------------------------------------------
// SkillsController.cs
// REST endpoints for the Skills reference table.
//   GET  /api/skills        — full list, used by character builder dropdown
//   GET  /api/skills/{id}   — single skill by id
//   POST /api/skills        — create a new custom skill
//   PUT  /api/skills/{id}   — update an existing skill
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;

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

    /// <summary>
    /// GET /api/skills
    /// Returns all skills ordered by category then name.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAll(CancellationToken cancellationToken)
    {
        var skills = await _db.Skills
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
        var skill = await _db.Skills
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

        var skill = new SkillEntity
        {
            Name = request.Name.Trim(),
            Category = request.Category.Trim(),
            CostMultiplier = request.CostMultiplier,
            RequiresSpecialization = request.RequiresSpecialization,
            Description = request.Description?.Trim() ?? string.Empty,
            IsCanonical = false,
            CreatorId = request.CreatorId?.Trim(),
            TagsJson = request.TagsJson ?? "[]",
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

        var skill = await _db.Skills
            .FirstOrDefaultAsync(s => s.Id == id, cancellationToken);

        if (skill is null)
            return NotFound(new { message = $"No skill found with id {id}." });

        if (skill.IsCanonical)
            return BadRequest(new
            {
                message = $"'{skill.Name}' is a canonical skill and cannot be edited."
            });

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
        var skill = await _db.Skills
            .FirstOrDefaultAsync(s => s.Id == id, cancellationToken);

        if (skill is null)
            return NotFound(new { message = $"No skill found with id {id}." });

        if (skill.IsCanonical)
            return BadRequest(new
            {
                message = $"'{skill.Name}' is a canonical skill and cannot be deleted."
            });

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
    public string? CreatorId { get; init; }
    public string? TagsJson { get; init; }
}

public sealed record UpdateSkillRequest
{
    public required string Name { get; init; }
    public required string Category { get; init; }
    public double CostMultiplier { get; init; } = 1.0;
    public bool RequiresSpecialization { get; init; }
    public string? Description { get; init; }
    public string? TagsJson { get; init; }
}
