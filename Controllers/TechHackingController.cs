// ---------------------------------------------------------------------------
// TechHackingController.cs
// REST endpoints for Technique Hacking research projects.
//
//   POST   /api/research/projects              — start a new project
//   GET    /api/research/projects/{id}         — get project state + day log
//   GET    /api/research/projects/{id}/log     — day log as a plain-text download
//   GET    /api/research/projects?characterId= — list character's projects
//   POST   /api/research/projects/{id}/days    — resolve the next research day
//   POST   /api/research/projects/{id}/flaw    — GM inputs flaw after failure
//   POST   /api/research/projects/{id}/abandon — abandon a project
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Globalization;
using System.Text;
using System.Text.Json;
using FatedToDie.Data;
using FatedToDie.Middleware;
using FatedToDie.Engine;

namespace FatedToDie.Controllers;

[ApiController]
[Route("api/research")]
[ServiceFilter(typeof(RequireAuthFilter))]
public sealed class TechHackingController : ControllerBase
{
    private readonly FatedToDieDbContext _db;

    public TechHackingController(FatedToDieDbContext db)
    {
        _db = db;
    }

    // ------------------------------------------------------------------
    // GET /api/research/projects?characterId=...
    // ------------------------------------------------------------------
    [HttpGet("projects")]
    public async Task<IActionResult> ListProjects(
        [FromQuery] string? characterId,
        CancellationToken ct)
    {
        var query = _db.TechHackingProjects.AsNoTracking();
        if (characterId is not null)
            query = query.Where(p => p.CharacterId == characterId);

        var projects = await query
            .Select(p => new ProjectSummary
            {
                Id = p.Id,
                CharacterId = p.CharacterId,
                ProjectName = p.ProjectName,
                Element = p.Element,
                JutsuType = p.JutsuType,
                IsTweak = p.IsTweak,
                Status = p.Status,
                CompletionProgress = p.CompletionProgress,
                CompletionTarget = p.CompletionTarget,
                RefinementProgress = p.RefinementProgress,
                DayCount = p.Days.Count,
                CreatedAt = p.CreatedAt,
                UpdatedAt = p.UpdatedAt,
            })
            .ToListAsync(ct);

        return Ok(projects.OrderByDescending(p => p.UpdatedAt)); // SQLite can't sort by DateTimeOffset
    }

    // ------------------------------------------------------------------
    // GET /api/research/projects/{id}
    // ------------------------------------------------------------------
    [HttpGet("projects/{id:int}")]
    public async Task<IActionResult> GetProject(int id, CancellationToken ct)
    {
        var project = await _db.TechHackingProjects
            .AsNoTracking()
            .Include(p => p.Days.OrderBy(d => d.DayNumber))
            .FirstOrDefaultAsync(p => p.Id == id, ct);

        if (project is null)
            return NotFound(new { message = $"No research project found with id {id}." });

        return Ok(project);
    }

    // ------------------------------------------------------------------
    // GET /api/research/projects/{id}/log
    // The project header and one line per research day (DayNumber order),
    // as a plain-text download. Copies the shape of the combat log download.
    // ------------------------------------------------------------------
    [HttpGet("projects/{id:int}/log")]
    public async Task<IActionResult> DownloadLog(int id, CancellationToken ct)
    {
        var project = await _db.TechHackingProjects
            .AsNoTracking()
            .Include(p => p.Character)
            .Include(p => p.Days.OrderBy(d => d.DayNumber))
            .FirstOrDefaultAsync(p => p.Id == id, ct);

        if (project is null)
            return NotFound(new { message = $"No research project found with id {id}." });

        var sb = new StringBuilder();
        sb.AppendLine($"Fated to Die — research log: {project.ProjectName}");
        sb.AppendLine($"Character: {project.Character.Name}");
        sb.AppendLine($"Element: {project.Element} · Type: {project.JutsuType}{(project.IsTweak ? " (tweak)" : "")} · Status: {project.Status}");
        string completionOriginal = project.CompletionTarget != project.OriginalCompletionTarget
            ? $" (original {project.OriginalCompletionTarget})"
            : "";
        sb.AppendLine($"Completion {project.CompletionProgress}/{project.CompletionTarget}{completionOriginal} · Refinement {project.RefinementProgress} · " +
                      $"TN {project.CurrentTn}{(project.CurrentTn != project.OriginalTn ? $" (original {project.OriginalTn})" : "")}");
        sb.AppendLine($"Exported {DateTimeOffset.UtcNow:yyyy-MM-dd HH:mm} UTC");
        sb.AppendLine();

        if (project.Days.Count == 0)
            sb.AppendLine("(No research days have been rolled yet.)");

        foreach (var d in project.Days)
        {
            string outcome = d.WasFailure
                ? "failed"
                : $"raw {d.RawShifts} shifts, usable {d.UsableShifts}, bought completion {d.CompletionBought}, refinement {d.RefinementBought}";
            sb.AppendLine($"Day {d.DayNumber}: {d.CharacterTotal} = {d.CharacterBaseScore} + {d.ElementBonus} element + dice {Signed(d.CharacterDiceResult)} " +
                          $"vs TN {d.TnTotal} = {d.TnAtRoll} + dice {Signed(d.TnDiceResult)} → {outcome}");

            if (d.WasFailure)
            {
                bool flawEntered = d.FlawName != null || d.FlawDescription != null || d.TnReductionFromFlaw != 0;
                if (flawEntered)
                {
                    string description = string.IsNullOrWhiteSpace(d.FlawDescription) ? "" : $" — {d.FlawDescription}";
                    sb.AppendLine($"  Flaw: {d.FlawName ?? "(unnamed)"}{description} · TN reduction {d.TnReductionFromFlaw}");
                }
                else
                {
                    sb.AppendLine("  Flaw: not entered yet");
                }
            }
        }

        var safeName = string.Concat(project.ProjectName.Select(ch => char.IsLetterOrDigit(ch) ? ch : '-')).Trim('-');
        if (safeName.Length == 0) safeName = "research";
        return File(
            Encoding.UTF8.GetBytes(sb.ToString()),
            "text/plain; charset=utf-8",
            $"{safeName}-research-log.txt");
    }

    /// <summary>A dice total with its sign shown, e.g. "+2", "-1", "0".</summary>
    private static string Signed(int n) =>
        n > 0 ? "+" + n.ToString(CultureInfo.InvariantCulture) : n.ToString(CultureInfo.InvariantCulture);

    // ------------------------------------------------------------------
    // POST /api/research/projects
    // ------------------------------------------------------------------
    [HttpPost("projects")]
    public async Task<IActionResult> StartProject(
        [FromBody] StartProjectRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.ProjectName))
            return BadRequest(new { message = "Project name is required." });
        if (request.OriginalTn <= 0)
            return BadRequest(new { message = "TN must be greater than zero." });
        if (request.CompletionTarget <= 0)
            return BadRequest(new { message = "Completion target must be greater than zero." });

        // Verify the character exists.
        var characterExists = await _db.Characters
            .AnyAsync(c => c.Id == request.CharacterId, ct);
        if (!characterExists)
            return NotFound(new { message = $"No character found with id '{request.CharacterId}'." });

        // A character can only have one active project at a time.
        var activeProject = await _db.TechHackingProjects
            .AnyAsync(p => p.CharacterId == request.CharacterId &&
                           (p.Status == ProjectStatus.InProgress ||
                            p.Status == ProjectStatus.AwaitingFlawInput ||
                            p.Status == ProjectStatus.PostCompletion), ct);
        if (activeProject)
            return Conflict(new
            {
                message = "This character already has an active research project. " +
                          "Technique hacking cannot be broken up without losing progress."
            });

        var now = DateTimeOffset.UtcNow;
        var project = new TechHackingProjectEntity
        {
            CharacterId = request.CharacterId,
            ProjectName = request.ProjectName.Trim(),
            SpecJson = request.SpecJson ?? "{}",
            Element = request.Element,
            JutsuType = request.JutsuType,
            IsTweak = request.IsTweak,
            BasedOnJutsuId = request.BasedOnJutsuId,
            OriginalTn = request.OriginalTn,
            CurrentTn = request.OriginalTn,
            CompletionTarget = request.CompletionTarget,
            OriginalCompletionTarget = request.CompletionTarget,
            CompletionProgress = 0,
            RefinementProgress = 0,
            DefaultPolicy = request.DefaultPolicy,
            Status = ProjectStatus.InProgress,
            CreatedAt = now,
            UpdatedAt = now,
        };

        _db.TechHackingProjects.Add(project);
        await _db.SaveChangesAsync(ct);

        return CreatedAtAction(nameof(GetProject), new { id = project.Id }, project);
    }

    // ------------------------------------------------------------------
    // POST /api/research/projects/{id}/days
    // ------------------------------------------------------------------
    [HttpPost("projects/{id:int}/days")]
    public async Task<IActionResult> ResolveDay(
        int id,
        [FromBody] ResolveDayRequest request,
        CancellationToken ct)
    {
        var project = await _db.TechHackingProjects
            .Include(p => p.Days)
            .Include(p => p.Character)
            .FirstOrDefaultAsync(p => p.Id == id, ct);

        if (project is null)
            return NotFound(new { message = $"No research project found with id {id}." });

        if (project.Status == ProjectStatus.AwaitingFlawInput)
            return Conflict(new { message = "Project is waiting for GM flaw input before continuing." });
        if (project.Status == ProjectStatus.Complete)
            return Conflict(new { message = "Project is already complete." });
        if (project.Status == ProjectStatus.Abandoned)
            return Conflict(new { message = "Project has been abandoned." });

        // Check post-completion day cap.
        bool isPostCompletion = project.Status == ProjectStatus.PostCompletion;
        if (isPostCompletion)
        {
            // TH AB = AspectBonusForRank(TH rank)
            int thAb = TechHackingEngine.AspectBonusForRank(request.TechHackingRank);
            if (project.PostCompletionDaysUsed >= thAb)
                return Conflict(new
                {
                    message = $"All {thAb} post-completion days used (TH AB = {thAb})."
                });
        }

        // Load character's jutsu for element bonus.
        var characterJutsu = await _db.CharacterJutsu
            .AsNoTracking()
            .Where(cj => cj.CharacterId == project.CharacterId)
            .Include(cj => cj.Jutsu)
            .Select(cj => new { cj.Jutsu.Element, cj.Level })
            .ToListAsync(ct);

        int elementBonus = TechHackingEngine.ElementBonus(
            characterJutsu.Select(j => (j.Element, j.Level)),
            project.Element);

        // Roll.
        var rollResult = TechHackingEngine.ResolveRoll(new DayRollInputs(
            TechHackingRank: request.TechHackingRank,
            ElementBonus: elementBonus,
            ChakraReservesRank: request.ChakraReservesRank,
            CurrentTn: project.CurrentTn,
            IsPostCompletion: isPostCompletion,
            TechHackingRankForAbCap: request.TechHackingRank
        ));

        int dayNumber = project.Days.Count + 1;
        var now = DateTimeOffset.UtcNow;

        if (rollResult.IsFailure)
        {
            // Record the failed day and block the project.
            var failedDay = new TechHackingDayEntity
            {
                ProjectId = project.Id,
                DayNumber = dayNumber,
                CharacterBaseScore = rollResult.CharacterBaseScore,
                ElementBonus = rollResult.ElementBonus,
                CharacterDiceResult = rollResult.CharacterDiceResult,
                CharacterTotal = rollResult.CharacterTotal,
                TnAtRoll = rollResult.TnAtRoll,
                TnDiceResult = rollResult.TnDiceResult,
                TnTotal = rollResult.TnTotal,
                RawShifts = rollResult.RawShifts,
                UsableShifts = 0,
                PolicyUsed = request.PolicyOverride ?? project.DefaultPolicy,
                WasPlayerOverride = request.PolicyOverride.HasValue,
                CompletionBought = 0,
                RefinementBought = 0,
                WasFailure = true,
                ResolvedAt = now,
            };

            project.Status = ProjectStatus.AwaitingFlawInput;
            project.UpdatedAt = now;

            _db.TechHackingDays.Add(failedDay);
            await _db.SaveChangesAsync(ct);

            return Ok(new DayResolutionResult
            {
                Day = failedDay,
                RollResult = rollResult,
                Allocation = null,
                ProjectStatus = project.Status,
                Message = "Research failed — awaiting GM flaw input before continuing.",
            });
        }

        // Success — allocate shifts.
        var policy = request.PolicyOverride ?? project.DefaultPolicy;
        var allocation = TechHackingEngine.Allocate(
            usableShifts: rollResult.UsableShifts,
            completionSoFar: project.CompletionProgress,
            completionTarget: project.CompletionTarget,
            refinementSoFar: project.RefinementProgress,
            isPostCompletion: isPostCompletion,
            policy: policy
        );

        // Apply allocation.
        project.CompletionProgress += allocation.CompletionBought;
        project.RefinementProgress += allocation.RefinementBought;

        if (isPostCompletion)
            project.PostCompletionDaysUsed++;

        // Transition status.
        bool completionFull = project.CompletionProgress >= project.CompletionTarget;
        int thAbForPostCompletion = TechHackingEngine.AspectBonusForRank(request.TechHackingRank);

        if (completionFull && !isPostCompletion)
        {
            project.Status = thAbForPostCompletion > 0
                ? ProjectStatus.PostCompletion
                : ProjectStatus.Complete;
        }
        else if (isPostCompletion &&
                 project.PostCompletionDaysUsed >= thAbForPostCompletion)
        {
            project.Status = ProjectStatus.Complete;
        }

        project.UpdatedAt = now;

        var successDay = new TechHackingDayEntity
        {
            ProjectId = project.Id,
            DayNumber = dayNumber,
            CharacterBaseScore = rollResult.CharacterBaseScore,
            ElementBonus = rollResult.ElementBonus,
            CharacterDiceResult = rollResult.CharacterDiceResult,
            CharacterTotal = rollResult.CharacterTotal,
            TnAtRoll = rollResult.TnAtRoll,
            TnDiceResult = rollResult.TnDiceResult,
            TnTotal = rollResult.TnTotal,
            RawShifts = rollResult.RawShifts,
            UsableShifts = rollResult.UsableShifts,
            PolicyUsed = policy,
            WasPlayerOverride = request.PolicyOverride.HasValue,
            CompletionBought = allocation.CompletionBought,
            RefinementBought = allocation.RefinementBought,
            WasFailure = false,
            ResolvedAt = now,
        };

        _db.TechHackingDays.Add(successDay);
        await _db.SaveChangesAsync(ct);

        return Ok(new DayResolutionResult
        {
            Day = successDay,
            RollResult = rollResult,
            Allocation = allocation,
            ProjectStatus = project.Status,
            Message = project.Status == ProjectStatus.Complete
                ? "Project complete! Spend your Refinement points."
                : project.Status == ProjectStatus.PostCompletion
                    ? "Completion track filled. Post-completion Refinement phase begun."
                    : null,
        });
    }

    // ------------------------------------------------------------------
    // POST /api/research/projects/{id}/flaw
    // ------------------------------------------------------------------
    [HttpPost("projects/{id:int}/flaw")]
    public async Task<IActionResult> InputFlaw(
        int id,
        [FromBody] FlawInputRequest request,
        CancellationToken ct)
    {
        var project = await _db.TechHackingProjects
            .Include(p => p.Days.OrderByDescending(d => d.DayNumber))
            .FirstOrDefaultAsync(p => p.Id == id, ct);

        if (project is null)
            return NotFound(new { message = $"No research project found with id {id}." });

        if (project.Status != ProjectStatus.AwaitingFlawInput)
            return Conflict(new { message = "Project is not awaiting flaw input." });

        if (request.TnReduction < 0)
            return BadRequest(new { message = "TN reduction cannot be negative." });

        var flawApplication = TechHackingEngine.ApplyFlaw(
            currentTn: project.CurrentTn,
            originalTn: project.OriginalTn,
            originalCompletionTarget: project.OriginalCompletionTarget,
            completionProgress: project.CompletionProgress,
            tnReduction: request.TnReduction
        );

        // Update the failed day's log entry with the flaw details.
        var failedDay = project.Days.First(); // most recent = the failed one
        failedDay.FlawName = request.FlawName?.Trim();
        failedDay.FlawDescription = request.FlawDescription?.Trim();
        failedDay.TnReductionFromFlaw = request.TnReduction;

        project.CurrentTn = flawApplication.NewTn;
        project.CompletionTarget = flawApplication.NewCompletionTarget;
        project.Status = ProjectStatus.InProgress;
        project.UpdatedAt = DateTimeOffset.UtcNow;

        await _db.SaveChangesAsync(ct);

        return Ok(new
        {
            flawApplication.NewTn,
            flawApplication.NewCompletionTarget,
            flawApplication.Summary,
        });
    }

    // ------------------------------------------------------------------
    // POST /api/research/projects/{id}/abandon
    // ------------------------------------------------------------------
    [HttpPost("projects/{id:int}/abandon")]
    public async Task<IActionResult> AbandonProject(int id, CancellationToken ct)
    {
        var project = await _db.TechHackingProjects
            .FirstOrDefaultAsync(p => p.Id == id, ct);

        if (project is null)
            return NotFound(new { message = $"No research project found with id {id}." });

        if (project.Status == ProjectStatus.Complete)
            return Conflict(new { message = "Cannot abandon a completed project." });

        project.Status = ProjectStatus.Abandoned;
        project.UpdatedAt = DateTimeOffset.UtcNow;
        await _db.SaveChangesAsync(ct);

        return Ok(new { message = "Project abandoned. All progress lost." });
    }
}

// ------------------------------------------------------------------
// Request / response shapes
// ------------------------------------------------------------------

public sealed record StartProjectRequest
{
    public required string CharacterId { get; init; }
    public required string ProjectName { get; init; }
    public string? SpecJson { get; init; }
    public JutsuElement Element { get; init; }
    public JutsuType JutsuType { get; init; }
    public bool IsTweak { get; init; }
    public int? BasedOnJutsuId { get; init; }
    public required int OriginalTn { get; init; }
    public required int CompletionTarget { get; init; }
    public AllocationPolicy DefaultPolicy { get; init; } = AllocationPolicy.MinimumCompletion;
}

public sealed record ResolveDayRequest
{
    /// <summary>Character's current TH skill rank.</summary>
    public required int TechHackingRank { get; init; }

    /// <summary>Character's current Chakra Reserves rank (for CR AB cap).</summary>
    public required int ChakraReservesRank { get; init; }

    /// <summary>If set, overrides the project's default policy for this day only.</summary>
    public AllocationPolicy? PolicyOverride { get; init; }
}

public sealed record FlawInputRequest
{
    public string? FlawName { get; init; }
    public string? FlawDescription { get; init; }
    public required int TnReduction { get; init; }
}

public sealed record ProjectSummary
{
    public int Id { get; init; }
    public required string CharacterId { get; init; }
    public required string ProjectName { get; init; }
    public JutsuElement Element { get; init; }
    public JutsuType JutsuType { get; init; }
    public bool IsTweak { get; init; }
    public ProjectStatus Status { get; init; }
    public int CompletionProgress { get; init; }
    public int CompletionTarget { get; init; }
    public int RefinementProgress { get; init; }
    public int DayCount { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset UpdatedAt { get; init; }
}

public sealed class DayResolutionResult
{
    public required TechHackingDayEntity Day { get; init; }
    public required DayRollResult RollResult { get; init; }
    public AllocationResult? Allocation { get; init; }
    public required ProjectStatus ProjectStatus { get; init; }
    public string? Message { get; init; }
}
