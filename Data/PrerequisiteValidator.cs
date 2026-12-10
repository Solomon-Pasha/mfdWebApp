// ---------------------------------------------------------------------------
// PrerequisiteValidator.cs
// Normalises and checks a requirements block (skills / jutsu / stunts /
// other — the StuntPrerequisites shape in Models/Stunts.cs) before it is
// stored. Shared by stunts, skills and jutsu so all three read and validate
// requirements the same way (rules: "Stunts" — a stunt may require skill
// levels, jutsu and other stunts; owner's call, Dec 2026: custom skills and
// jutsu can carry the same requirements, e.g. Vampiric Dew needs the
// Wakahisa bloodline).
//
// Requirements only warn on sheets — nothing here blocks a character.
// ---------------------------------------------------------------------------

using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Models;

namespace FatedToDie.Data;

/// <summary>A refused requirements block: 400 (bad input) or 409 (rule).</summary>
public sealed record PrerequisiteError(int Status, string Reason, string Message);

public static class PrerequisiteValidator
{
    public const int MaxRank = 120; // MAX_SKILL_LEVEL in features/jutsu/lib/jutsuCalc.ts

    /// <summary>
    /// Cleans <paramref name="pre"/> and refreshes jutsu / stunt names from
    /// the registry. <paramref name="selfStuntId"/> is set when the owner is a
    /// stunt (so it can't require itself, directly or through a chain).
    /// </summary>
    public static async Task<(StuntPrerequisites? Value, PrerequisiteError? Error)> NormaliseAsync(
        FatedToDieDbContext db, StuntPrerequisites? pre, int? selfStuntId, CancellationToken ct)
    {
        pre ??= new StuntPrerequisites();

        // Skills: names as given (a skill not in the registry yet still
        // reads, it's just unmet).
        var skills = new List<SkillRequirement>();
        foreach (var r in pre.Skills)
        {
            var anyOf = (r.AnyOf ?? new()).Select(a => a.Trim()).Where(a => a.Length > 0).Distinct().ToList();
            var skill = anyOf.Count > 1 ? $"one of {string.Join(", ", anyOf)}"
                : anyOf.Count == 1 ? anyOf[0] : r.Skill?.Trim() ?? "";
            if (skill.Length == 0) continue;
            if (r.MinRank < 0 || r.MinRank > MaxRank)
                return (null, new(400, "bad-rank", $"Minimum rank for {skill} must be between 0 and {MaxRank}."));
            skills.Add(new SkillRequirement { Skill = skill, MinRank = r.MinRank, AnyOf = anyOf.Count > 1 ? anyOf : null });
        }

        // Jutsu: a specific jutsu (must exist) or N jutsu of an element.
        var jutsuIds = pre.Jutsu.Where(j => j.JutsuId is not null).Select(j => j.JutsuId!.Value).ToList();
        var jutsuById = await db.Jutsu.AsNoTracking().Where(j => jutsuIds.Contains(j.Id))
            .ToDictionaryAsync(j => j.Id, ct);
        var jutsu = new List<JutsuRequirement>();
        foreach (var r in pre.Jutsu)
        {
            if (r.MinLevel is < 0 or > MaxRank)
                return (null, new(400, "bad-rank", $"Minimum jutsu level must be between 0 and {MaxRank}."));
            var count = r.Count is > 1 ? r.Count : null;
            if (r.JutsuId is int jid)
            {
                if (!jutsuById.TryGetValue(jid, out var j))
                    return (null, new(409, "unknown-prerequisite", $"Required jutsu id {jid} doesn't exist."));
                jutsu.Add(new JutsuRequirement { JutsuId = jid, Name = j.Name, Element = j.Element.ToString(), MinLevel = r.MinLevel });
            }
            else if (string.Equals(r.Element?.Trim(), "Any", StringComparison.OrdinalIgnoreCase))
                jutsu.Add(new JutsuRequirement { Element = "Any", MinLevel = r.MinLevel, Count = count });
            else if (!string.IsNullOrWhiteSpace(r.Element) && Enum.TryParse<JutsuElement>(r.Element, true, out var el))
                jutsu.Add(new JutsuRequirement { Element = el.ToString(), MinLevel = r.MinLevel, Count = count });
            else
                return (null, new(400, "bad-jutsu-requirement", "A jutsu requirement needs a jutsu or an element."));
        }

        // Stunts (bloodlines included): must exist, no cycles.
        var stunts = new List<StuntRequirement>();
        if (pre.Stunts.Count > 0)
        {
            var byId = await db.Stunts.AsNoTracking().ToDictionaryAsync(s => s.Id, ct);
            foreach (var r in pre.Stunts.DistinctBy(r => r.StuntId))
            {
                if (selfStuntId is int self && r.StuntId == self)
                    return (null, new(409, "prerequisite-cycle", "A stunt can't require itself."));
                if (!byId.TryGetValue(r.StuntId, out var req))
                    return (null, new(409, "unknown-prerequisite", $"Required stunt id {r.StuntId} doesn't exist."));
                stunts.Add(new StuntRequirement { StuntId = req.Id, Name = req.Name });
            }
            if (selfStuntId is int sid && RequiresTransitively(stunts.Select(s => s.StuntId), sid, byId))
                return (null, new(409, "prerequisite-cycle", "Those prerequisites lead back to this stunt."));
        }

        var other = string.IsNullOrWhiteSpace(pre.Other) ? null : pre.Other.Trim();
        return (new StuntPrerequisites { Skills = skills, Jutsu = jutsu, Stunts = stunts, Other = other }, null);
    }

    /// <summary>"{}" for an empty block, so untouched rows stay as seeded.</summary>
    public static string Serialize(StuntPrerequisites p) =>
        p.Skills.Count == 0 && p.Jutsu.Count == 0 && p.Stunts.Count == 0 && p.Other is null
            ? "{}"
            : JsonSerializer.Serialize(p, StuntRules.Json);

    /// <summary>Does following prerequisites from these stunts reach target?</summary>
    public static bool RequiresTransitively(IEnumerable<int> start, int target, IReadOnlyDictionary<int, StuntEntity> byId)
    {
        var seen = new HashSet<int>();
        var stack = new Stack<int>(start);
        while (stack.Count > 0)
        {
            var id = stack.Pop();
            if (id == target) return true;
            if (!seen.Add(id) || !byId.TryGetValue(id, out var s)) continue;
            foreach (var r in StuntRules.ParsePrerequisites(s.PrerequisitesJson).Stunts) stack.Push(r.StuntId);
        }
        return false;
    }
}
