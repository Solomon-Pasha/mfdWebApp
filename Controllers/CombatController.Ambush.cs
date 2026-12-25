// ---------------------------------------------------------------------------
// CombatController.Ambush.cs
// Starting a fight with an ambush (rules: Ambushes). Called by Start. One
// contest decides it: the ambusher with the lowest Stealth against the
// defender with the highest Alertness (Examination, if cautious). Only a
// strictly higher Stealth total holds (AmbushRules.Holds). On success every
// defender gets a Flat-Footed aspect that one ambusher can tag once, and the
// highest ambusher in normal order opens the fight. Not built: hiding again
// mid-fight, and later Alertness rolls to spot hidden attackers.
// ---------------------------------------------------------------------------

using Microsoft.AspNetCore.Mvc;
using FatedToDie.Combat;

namespace FatedToDie.Controllers;

/// <summary>Optional body of POST .../start. No body (or {}) is a normal start.</summary>
public sealed record StartFightRequest
{
    public List<string>? AmbusherIds { get; init; }
    public bool Cautious { get; init; }
    public int StealthModifier { get; init; }
    public int AlertnessModifier { get; init; }
}

public sealed partial class CombatController
{
    /// <summary>Normal initiative: Alertness + bonuses, then Athletics.</summary>
    private static IEnumerable<CombatEntity> NormalOrder(CombatSession s) =>
        s.Entities.Values
            .OrderByDescending(e => e.InitiativeScore + e.InitiativeBonusTotal)
            .ThenByDescending(e => e.AthleticsTiebreak);

    private static AbilityProfile SkillProfile(AbilitySet set, string name) =>
        set.Skills.FirstOrDefault(sk => string.Equals(sk.Name, name, StringComparison.OrdinalIgnoreCase))?.Profile
        ?? CombatProfiles.ForSkill(name, 0, Array.Empty<string>());

    /// <summary>Rank plus passive stunt bonus: how units are compared.</summary>
    private static int Effective(AbilityProfile p) => p.Rank + p.StuntBonus;

    /// <summary>
    /// Validates and resolves the ambush before the fight starts. Returns a
    /// refusal, or null when the fight should go on (no ambush, or resolved).
    /// Refusals change nothing.
    /// </summary>
    private async Task<IActionResult?> ResolveAmbush(CombatSession s, StartFightRequest req, CancellationToken ct)
    {
        s.Ambush = null;
        s.AmbushLeadId = null;

        var asked = (req.AmbusherIds ?? new List<string>()).Distinct().ToList();
        foreach (var id in asked)
            if (!s.Entities.ContainsKey(id))
                return BadRequest(new { reason = "unknown-entity", message = $"No unit '{id}' in this fight." });

        // Taken Out units take no part on either side
        var live = s.Entities.Values.Where(e => !e.IsTakenOut).ToList();
        var ambushers = live.Where(e => asked.Contains(e.Id)).ToList();
        var defenders = live.Where(e => !asked.Contains(e.Id)).ToList();
        if (ambushers.Count == 0) return null;
        if (defenders.Count == 0)
            return Conflict(new
            {
                reason = "no-defenders",
                message = "Nobody is left to ambush: leave at least one unit out of the ambush.",
            });

        var sets = new Dictionary<string, AbilitySet>();
        foreach (var e in live) sets[e.Id] = await LoadAbilities(e, ct);

        // The lowest Stealth rolls for the ambushers (ties: earliest in the fight)
        var hider = ambushers.MinBy(e => Effective(SkillProfile(sets[e.Id], "Stealth")))!;
        var stealth = Roll(hider, SkillProfile(sets[hider.Id], "Stealth"), new List<RollTerm>(), 0,
            new List<PlannedInvoke>(), null, req.StealthModifier);

        // The highest Alertness rolls against it; cautious counts 1.5 × Examination
        var spot = defenders.Select(d => Spotter(d, sets[d.Id], req.Cautious)).MaxBy(x => x.Value)!;
        var spotRoll = Roll(spot.Entity, spot.Profile, new List<RollTerm>(), 0,
            new List<PlannedInvoke>(), null, req.AlertnessModifier + spot.Extra);

        var holds = AmbushRules.Holds(stealth.Total, spotRoll.Total);
        var lead = NormalOrder(s).First(ambushers.Contains);

        s.AddLog($"Ambush: {hider.Name} tries Stealth: {stealth.Text}");
        if (spot.Note is { } note) s.AddLog(note);
        s.AddLog($"{spot.Entity.Name} spots with {spot.Skill}: {spotRoll.Text}");

        if (holds)
        {
            // One tag between the ambushers: the first one to spend it takes the aspect
            var tags = ambushers.ToDictionary(a => a.Id, _ => 1);
            foreach (var d in defenders)
                d.TemporaryAspects.Add(new CombatAspect
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Text = "Flat-Footed",
                    IsFragile = true,
                    ClearsOnOwnTurn = true,
                    SingleUseTag = true,
                    Tags = new Dictionary<string, int>(tags),
                    CreatedOnRound = s.Round,
                    MultiTaggable = 1,
                });
            s.AmbushLeadId = lead.Id;
            s.AddLog($"The ambush holds: {string.Join(", ", defenders.Select(d => d.Name))} are Flat-Footed; {lead.Name} acts first.");
        }
        else
        {
            s.AddLog($"{spot.Entity.Name} spots {hider.Name}: no ambush. The fight starts normally.");
        }

        s.Ambush = new AmbushOutcome(
            holds,
            req.Cautious,
            new AmbushRoll(hider.Id, hider.Name, "Stealth", stealth.Total, stealth.Text),
            new AmbushRoll(spot.Entity.Id, spot.Entity.Name, spot.Skill, spotRoll.Total, spotRoll.Text),
            holds ? lead.Id : null);
        return null;
    }

    /// <summary>A defender's spotting choice: its skill, profile, the extra
    /// modifier that makes Examination count 1.5× (cautious), and its value.</summary>
    private static (CombatEntity Entity, string Skill, AbilityProfile Profile, int Extra, int Value, string? Note)
        Spotter(CombatEntity d, AbilitySet set, bool cautious)
    {
        var alert = SkillProfile(set, "Alertness");
        var exam = SkillProfile(set, "Examination");
        int a = Effective(alert);
        if (!cautious) return (d, "Alertness", alert, 0, a, null);

        int e = Effective(exam);
        int c = AmbushRules.CautiousExamination(e);
        string cautionNote =
            $"{d.Name} is cautious: counts Examination 1.5× ({c}) against Alertness ({a}).";
        return c > a
            ? (d, "Examination", exam, c - e, c, cautionNote)
            : (d, "Alertness", alert, 0, a, cautionNote);
    }
}
