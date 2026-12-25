// ---------------------------------------------------------------------------
// CombatController.Results.cs
// Ending a fight: the summary, the log download, and committing a canonical
// fight's results to the character sheets, including the Fate Points a fight
// with meaningful stakes earns (rules.md, "Fate Points from Conflicts").
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Combat;
using FatedToDie.Data;
using FatedToDie.Middleware;
using Sheet = FatedToDie.Models; // the sheet's own StressTrack, Consequence…

namespace FatedToDie.Controllers;

public sealed partial class CombatController
{
    /// <summary>
    /// POST /api/combat/{id}/end
    /// Marks the combat as ended. Does NOT commit results — that is a
    /// separate explicit action. Can be called from any phase.
    /// </summary>
    [HttpPost("{id}/end")]
    public IActionResult EndCombat(string id)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;
        if (s.Phase != CombatPhase.Ended)
        {
            s.Phase = CombatPhase.Ended;
            s.AddLog($"Combat ended after round {s.Round}.");
        }
        AddBorrowedEnergy(s); // idempotent: a second /end adds nothing
        return Ok(new
        {
            s.Id, s.Phase, s.Round, s.IsCanonical, s.ResultsCommitted,
            message = s.IsCanonical
                ? "Combat ended. Call POST /commit to apply results to character sheets."
                : "Combat ended. This was a theoretical session — results will not be applied.",
        });
    }

    /// <summary>
    /// GET /api/combat/{id}/summary
    /// The state every combatant finished in (stress, consequences,
    /// chakra, fate points, taken out) plus the skills on their sheet.
    /// <c>IsYours</c> is true when the signed-in user owns the character,
    /// so the client can list opponents (everyone else) first.
    /// </summary>
    [HttpGet("{id}/summary")]
    public async Task<IActionResult> Summary(string id, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        var userId = SessionMiddleware.GetUser(HttpContext)?.Id;
        var characterIds = s.Entities.Values.Select(e => e.CharacterId).Distinct().ToList();

        var sheetRows = await _db.Characters.AsNoTracking()
            .Where(c => characterIds.Contains(c.Id))
            .Select(c => new { c.Id, c.OwnerId, c.IsNpc })
            .ToListAsync(ct);
        var owners = sheetRows.ToDictionary(c => c.Id, c => c.OwnerId);
        var npcIds = sheetRows.Where(c => c.IsNpc).Select(c => c.Id).ToHashSet();

        var skillRows = await _db.CharacterSkills.AsNoTracking()
            .Where(cs => characterIds.Contains(cs.CharacterId) && cs.Rank > 0)
            .Select(cs => new { cs.CharacterId, cs.Skill.Name, cs.Rank })
            .ToListAsync(ct);
        var skillsByCharacter = skillRows
            .GroupBy(r => r.CharacterId)
            .ToDictionary(
                g => g.Key,
                g => g.OrderByDescending(r => r.Rank).ThenBy(r => r.Name)
                      .Select(r => new CombatSummarySkill(r.Name, r.Rank)).ToList());

        var combatants = s.Entities.Values
            .OrderBy(e => s.InitiativeOrder.FindIndex(x => x.EntityId == e.Id) is var i && i < 0 ? int.MaxValue : i)
            .Select(e => new CombatSummaryEntity
            {
                Id = e.Id,
                CharacterId = e.CharacterId,
                Name = e.Name,
                IsYours = userId is not null && owners.GetValueOrDefault(e.CharacterId) == userId,
                IsNpc = npcIds.Contains(e.CharacterId),
                IsTakenOut = e.IsTakenOut,
                PhysicalStress = e.PhysicalStress.Filled,
                MentalStress = e.MentalStress.Filled,
                PendingStress = e.PendingStress.Sum(p => p.Amount),
                Consequences = e.Consequences
                    .Select(c => new CombatSummaryConsequence(c.Severity.ToString(), c.Track.ToString(), c.Text, c.FromSheet, c.AfterFight))
                    .ToList(),
                ChakraCurrent = e.ChakraCurrent,
                ChakraMax = e.ChakraMax,
                FatePoints = e.FatePoints,
                Skills = skillsByCharacter.GetValueOrDefault(e.CharacterId) ?? new(),
            })
            .ToList();

        return Ok(new
        {
            s.Id, s.Name, s.Phase, s.Round, s.IsCanonical, s.ResultsCommitted,
            LogEntries = s.Log.Count,
            Combatants = combatants,
        });
    }

    /// <summary>
    /// GET /api/combat/{id}/log
    /// The combat log (every roll and outcome, oldest first) as a plain
    /// text download, with a short header and the final state of each
    /// combatant at the end.
    /// </summary>
    [HttpGet("{id}/log")]
    public IActionResult DownloadLog(string id)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        var sb = new System.Text.StringBuilder();
        sb.AppendLine($"Fated to Die — combat log: {s.Name}");
        sb.AppendLine($"{(s.IsCanonical ? "Canonical" : "Theoretical")} combat · {s.Phase} · round {s.Round}");
        sb.AppendLine($"Started {s.CreatedAt:yyyy-MM-dd HH:mm} UTC · exported {DateTimeOffset.UtcNow:yyyy-MM-dd HH:mm} UTC");
        sb.AppendLine();

        if (s.Log.Count == 0)
            sb.AppendLine("(No rolls or actions were logged.)");

        int? lastRound = null;
        foreach (var entry in s.Log)
        {
            if (entry.Round != lastRound)
            {
                if (lastRound is not null) sb.AppendLine();
                sb.AppendLine($"== Round {entry.Round} ==");
                lastRound = entry.Round;
            }
            sb.AppendLine(entry.Text);
        }

        sb.AppendLine();
        sb.AppendLine("== Final state ==");
        foreach (var e in s.Entities.Values)
        {
            static string Track(StressTrack t) =>
                string.Concat(t.Filled.Select(f => f ? "[x]" : "[ ]"));
            sb.AppendLine($"{e.Name}{(e.IsTakenOut ? " — TAKEN OUT" : "")}");
            sb.AppendLine($"  Physical {Track(e.PhysicalStress)}  Mental {Track(e.MentalStress)}");
            if (e.ChakraMax > 0) sb.AppendLine($"  Chakra {e.ChakraCurrent}/{e.ChakraMax} CP");
            sb.AppendLine($"  Fate points {e.FatePoints}");
            foreach (var c in e.Consequences)
                sb.AppendLine($"  {c.Severity} ({c.Track}) consequence: {c.Text}");
        }

        var safeName = string.Concat(s.Name.Select(ch => char.IsLetterOrDigit(ch) ? ch : '-')).Trim('-');
        if (safeName.Length == 0) safeName = "combat";
        return File(
            System.Text.Encoding.UTF8.GetBytes(sb.ToString()),
            "text/plain; charset=utf-8",
            $"{safeName}-log.txt");
    }

    /// <summary>
    /// POST /api/combat/{id}/commit
    /// Commits the combat results back to the persistent character sheets.
    /// Only works when IsCanonical = true and the combat has ended.
    /// Idempotent: calling it twice returns the same result without
    /// double-applying changes.
    ///
    /// What gets written back per entity (see <see cref="ApplyResults"/>):
    ///   - Physical and mental stress, added to the boxes already marked
    ///   - Consequences taken in this fight, added to those already there
    ///   - Current chakra
    ///   - Current fate points, plus any earned from the fight (below)
    ///
    /// Fate Points from Conflicts (rules.md, "Fate Points from Conflicts"):
    /// with <c>meaningfulStakes</c>, each character gets 1 per Consequence
    /// it took in this fight (not the ones it came in with), and each
    /// winner gets 1 more. The server never guesses the winners. The award
    /// goes on the sheet only: the session's own fate points are untouched,
    /// so the summary and log show the fight's end state. Winners that aren't
    /// in the fight, or winners without stakes, are a 400 before anything is
    /// written.
    ///
    /// NPC sheets are skipped entirely — they're templates, so their stats
    /// are never carried from one encounter to the next.
    ///
    /// What does NOT get written back:
    ///   - Being taken out (an outcome of this fight; only in the response)
    ///   - Temporary aspects (they are by nature transient)
    ///   - Initiative score (derived from Alertness; doesn't change)
    ///   - Zone position (meaningless outside this session)
    /// </summary>
    [HttpPost("{id}/commit")]
    public async Task<IActionResult> CommitResults(string id, [FromBody] CombatCommitRequest? req, CancellationToken ct)
    {
        if (!FindSession(id, out var s, out var missing)) return missing;

        if (!s.IsCanonical)
            return BadRequest(new
            {
                message = "This is a theoretical session (IsCanonical = false). " +
                          "Results are never written back to character sheets."
            });

        if (s.Phase != CombatPhase.Ended)
            return BadRequest(new
            {
                message = "Combat must be ended before committing results. " +
                          "Call POST /end first."
            });

        // Checked before anything is written. Winners are a set: a repeated id counts once.
        var stakes = req?.MeaningfulStakes ?? false;
        var winners = (req?.WinnerIds ?? new List<string>()).Distinct().ToHashSet();
        if (!stakes && winners.Count > 0)
            return BadRequest(new
            {
                message = "Winners only earn Fate Points when the fight had meaningful stakes. " +
                          "Set meaningfulStakes, or leave winnerIds out."
            });
        var unknown = winners.Where(w => !s.Entities.ContainsKey(w)).ToList();
        if (unknown.Count > 0)
            return BadRequest(new
            {
                message = $"Not in this fight: {string.Join(", ", unknown)}.",
            });

        if (s.ResultsCommitted)
            return Ok(new
            {
                message = "Results were already committed.",
                s.ResultsCommitted,
            });

        // Build a summary of what changed for the response
        var applied = new List<object>();
        var skipped = new List<object>();
        var awardLog = new List<string>(); // written to the fight log once the save has worked

        foreach (var entity in s.Entities.Values)
        {
            // Only write back to real characters (not clones/summons with
            // no persistent CharacterId)
            if (string.IsNullOrWhiteSpace(entity.CharacterId))
            {
                skipped.Add(new { entity.Name, reason = "No CharacterId — not a persistent character." });
                continue;
            }

            var charEntity = await _db.Characters
                .FirstOrDefaultAsync(c => c.Id == entity.CharacterId, ct);

            if (charEntity is null)
            {
                skipped.Add(new { entity.Name, entity.CharacterId, reason = "Character not found in database." });
                continue;
            }

            if (charEntity.IsNpc)
            {
                skipped.Add(new { entity.Name, entity.CharacterId, reason = "NPC — stats aren't kept between encounters." });
                continue;
            }

            // Through the sheet model, so it lands in the fields the editor,
            // version history and later fights read. Skills are in their own
            // table and aren't touched.
            // Borrowed Energy came after the conflict: no Fate Point for it
            var newConsequences = entity.Consequences.Count(c => !c.FromSheet && !c.AfterFight);
            var won = winners.Contains(entity.Id);
            var award = stakes ? FatePointAward(newConsequences, won) : 0;

            var sheet = CharacterMapper.ToModel(charEntity, Array.Empty<CharacterSkillEntity>());
            ApplyResults(sheet, entity, award);
            sheet.UpdatedAt = DateTimeOffset.UtcNow;
            charEntity.DataJson  = CharacterMapper.ToEntity(sheet).DataJson;
            charEntity.UpdatedAt = sheet.UpdatedAt;

            if (award > 0)
                awardLog.Add(FatePointAwardText(entity.Name, award, newConsequences, won));

            applied.Add(new
            {
                entity.Name,
                entity.CharacterId,
                entity.IsTakenOut,
                physicalStress = entity.PhysicalStress.Filled.Count(f => f),
                mentalStress   = entity.MentalStress.Filled.Count(f => f),
                consequences   = newConsequences,
                chakra         = entity.ChakraCurrent,
                fatePointsAwarded = award,
                fatePoints     = sheet.FatePoints, // the sheet's new total
            });
        }

        await _db.SaveChangesAsync(ct);
        s.ResultsCommitted = true;
        foreach (var line in awardLog) s.AddLog(line);

        return Ok(new
        {
            message = $"Results committed. {applied.Count} character(s) updated, {skipped.Count} skipped.",
            applied,
            skipped,
        });
    }

    /// <summary>Fate Points one character earns from a fight with meaningful
    /// stakes: 1 per new Consequence, plus 1 for a win (rules.md, "Fate
    /// Points from Conflicts"). Mirrored in my-ftd-app's lib/fatePoints.ts.</summary>
    public static int FatePointAward(int newConsequences, bool won) =>
        newConsequences + (won ? 1 : 0);

    /// <summary>One itemised fight-log line, e.g. "Hana gains 3 Fate Points
    /// (2 Consequences, 1 victory).".</summary>
    private static string FatePointAwardText(string name, int award, int newConsequences, bool won)
    {
        var parts = new List<string>();
        if (newConsequences > 0)
            parts.Add($"{newConsequences} Consequence{(newConsequences == 1 ? "" : "s")}");
        if (won) parts.Add("1 victory");
        return $"{name} gains {award} Fate Point{(award == 1 ? "" : "s")} ({string.Join(", ", parts)}).";
    }

    /// <summary>
    /// Puts one unit's state at the end of the fight on its sheet. Units
    /// enter combat with clear stress tracks whatever the sheet says, so
    /// marks are added to the sheet's. Only Consequences taken in this fight
    /// are added; the ones it came in with are the sheet's own. Chakra and fate points were copied from the
    /// sheet, so they're simply replaced, plus the fight's award (the session's
    /// own FP stay as they were, so nothing is awarded twice).
    /// </summary>
    private static void ApplyResults(Sheet.Character sheet, CombatEntity entity, int fatePointsAwarded)
    {
        MarkStress(sheet.PhysicalStress, entity.PhysicalStress);
        MarkStress(sheet.MentalStress, entity.MentalStress);
        AddConsequences(sheet.PhysicalConsequences, entity, StressTrackKind.Physical);
        AddConsequences(sheet.MentalConsequences, entity, StressTrackKind.Mental);
        if (sheet.Chakra is not null && entity.ChakraMax > 0)
            sheet.Chakra.CurrentChakra = entity.ChakraCurrent;
        sheet.FatePoints = entity.FatePoints + fatePointsAwarded;
    }

    private static void MarkStress(Sheet.StressTrack sheet, StressTrack fight)
    {
        for (var i = 0; i < fight.Filled.Length; i++)
        {
            if (i == sheet.Boxes.Count) sheet.Boxes.Add(false);
            sheet.Boxes[i] |= fight.Filled[i];
        }
    }

    /// <summary>Rapid Rejuvenation's Borrowed Energy (rules: known-jutsu.md):
    /// every unit that was healed in the fight gains the Mild Mental
    /// Consequence once, when the fight ends, even if its Mild slots are full.
    /// Idempotent, so a second /end changes nothing.</summary>
    private static void AddBorrowedEnergy(CombatSession s)
    {
        foreach (var e in s.Entities.Values.Where(e => e.ReceivedRejuvenation))
        {
            if (e.Consequences.Any(c => c.AfterFight)) continue;
            e.Consequences.Add(new Consequence
            {
                Id = Guid.NewGuid().ToString("N"),
                Severity = ConsequenceSeverity.Mild,
                Text = Rejuvenation.BorrowedEnergy,
                Track = StressTrackKind.Mental,
                AfterFight = true,
            });
            s.AddLog($"{e.Name} gains the Mild Mental Consequence \u201c{Rejuvenation.BorrowedEnergy}\u201d.");
        }
    }

    private static void AddConsequences(Sheet.ConsequenceSlots slots, CombatEntity entity, StressTrackKind track)
    {
        foreach (var c in entity.Consequences.Where(c => c.Track == track && !c.FromSheet))
        {
            slots.Active.Add(new Sheet.Consequence
            {
                Id = c.Id,
                Severity = Enum.Parse<Sheet.ConsequenceSeverity>(c.Severity.ToString()),
                TrackType = slots.TrackType,
                AspectId = c.Id,
                Text = c.Text,
                AffectedSkills = Array.Empty<string>(), // the GM picks per roll
                AppliedAt = DateTimeOffset.UtcNow,
            });
        }
        slots.Recount();
    }
}
