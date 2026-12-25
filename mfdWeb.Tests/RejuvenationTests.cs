// ---------------------------------------------------------------------------
// RejuvenationTests.cs
// Rapid Rejuvenation (.claude/docs/known-jutsu.md): the shift arithmetic, and
// the endpoint's refusals, Standard actions, Borrowed Energy and its Fate
// Point exclusion. Stress is set straight on the in-memory fight (the dice
// are not needed for it); the rolls use a modifier far too big or small to
// swing either way.
// ---------------------------------------------------------------------------

using System.Net;
using System.Text.Json.Nodes;
using FatedToDie.Combat;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

public sealed class RejuvenationMathTests
{
    [Fact]
    public void Target_number_is_ten_times_the_stress()
    {
        Assert.Equal(20, Rejuvenation.TargetNumber(2));
        Assert.Equal(0, Rejuvenation.TargetNumber(0));
    }

    [Fact]
    public void Two_stress_with_four_shifts_clears_both_and_leaves_one_unspent()
    {
        // Step 2→1 costs 2 shifts, 1→0 costs 1: 3 spent, 1 left
        var (filled, cleared, spent) = Rejuvenation.Apply(new[] { true, true, false, false }, 4);
        Assert.Equal(new[] { false, false, false, false }, filled);
        Assert.Equal(2, cleared);
        Assert.Equal(3, spent);
    }

    [Fact]
    public void Three_stress_with_two_shifts_stays_at_three()
    {
        var (filled, cleared, spent) = Rejuvenation.Apply(new[] { true, true, true, false }, 2);
        Assert.Equal(new[] { true, true, true, false }, filled);
        Assert.Equal(0, cleared);
        Assert.Equal(0, spent);
    }

    [Fact]
    public void Four_stress_with_fourteen_shifts_clears_all()
    {
        // 4+3+2+1 = 10 of the 14 shifts
        var (filled, cleared, spent) = Rejuvenation.Apply(new[] { true, true, true, true, false }, 14);
        Assert.Equal(new[] { false, false, false, false, false }, filled);
        Assert.Equal(4, cleared);
        Assert.Equal(10, spent);
    }

    [Fact]
    public void Clearing_takes_the_rightmost_marked_box_each_step()
    {
        var (filled, cleared, _) = Rejuvenation.Apply(new[] { true, true, true, false }, 3);
        Assert.Equal(new[] { true, true, false, false }, filled); // 3→2 costs 3: the rightmost box clears
        Assert.Equal(1, cleared);
    }
}

[Collection("api")]
public sealed class RejuvenationTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private sealed record Scene(Make.Fight F, string Healer, string Target, string Character, int Jutsu, string ZoneA, string ZoneB, string TargetCharacter);

    private static Dictionary<string, int> Skills(int alertness) => new()
    {
        ["Medical Ninjutsu"] = 40, ["Alertness"] = alertness, ["Taijutsu"] = 20,
        ["Athletics"] = 10, ["Physique"] = 20, ["Resolve"] = 10,
    };

    private static object Rejuvenate(int minLevel = 10) => new { effects = new { rejuvenate = new { minLevel } } };

    private CombatEntity Unit(string fightId, string entityId) =>
        app.Services.GetRequiredService<CombatSessionStore>().Get(fightId)!.Entities[entityId];

    private void SetStress(Scene sc, string entityId, int n)
    {
        var track = Unit(sc.F.Id, entityId).PhysicalStress.Filled;
        for (int i = 0; i < track.Length; i++) track[i] = i < n;
    }

    /// <summary>A fight with a healer (level <paramref name="level"/>) and a
    /// target, both in zone A, started. Higher Alertness goes first.</summary>
    private async Task<Scene> Setup(int level = 10, int healerAlertness = 20, int targetAlertness = 10,
        bool targetInZoneB = false, int? jutsu = null)
    {
        var jutsuId = jutsu ?? await Make.Jutsu(_c, features: Rejuvenate(), cp: new[] { 0 }, tags: new[] { "role:Buff", "range:Melee" });
        var healerChar = (await _c.Post("/api/characters", Make.CharacterBody(name: Http.Unique("Healer"), skills: Skills(healerAlertness)), Created)).Str("id");
        var targetChar = (await _c.Post("/api/characters", Make.CharacterBody(name: Http.Unique("Patient"), skills: Skills(targetAlertness)), Created)).Str("id");
        await _c.Post($"/api/characters/{healerChar}/jutsu", new { jutsuId, level }, Created);

        var id = (await _c.Post("/api/combat", new { name = Http.Unique("Clinic"), isCanonical = true }, Created)).Str("id");
        var za = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var zb = (await _c.Post($"/api/combat/{id}/zones", new { label = "B", x = 1, y = 0 })).Str("id");
        var f = new Make.Fight(_c, id, za);
        var healer = await f.Add(healerChar);
        var target = (await _c.Post($"{f.Url}/entities/from-character", new { characterId = targetChar, zoneId = targetInZoneB ? zb : za })).Str("id");
        await _c.Post($"{f.Url}/start");
        return new Scene(f, healer, target, healerChar, jutsuId, za, zb, targetChar);
    }

    private Task<JsonNode> Heal(Scene sc, int modifier, HttpStatusCode expected = OK,
        string? healer = null, string? target = null, int? jutsu = null) =>
        _c.Post($"{sc.F.Url}/entities/{healer ?? sc.Healer}/rejuvenate", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu ?? sc.Jutsu },
            targetEntityId = target ?? sc.Target,
            modifier,
        }, expected);

    private static int StandardLeft(JsonNode entity) => entity["actionsLeft"]!["standard"]!.GetValue<int>();

    [Fact]
    public async Task A_big_roll_clears_the_stress_and_takes_the_targets_standard()
    {
        var sc = await Setup();
        SetStress(sc, sc.Target, 2);
        var result = await Heal(sc, modifier: 500);
        Assert.True(result["success"]!.GetValue<bool>());
        Assert.Equal(2, result["cleared"]!.GetValue<int>());
        Assert.Equal(0, result["stress"]!.GetValue<int>());
        Assert.True(result["targetLostStandard"]!.GetValue<bool>());

        var session = await _c.Get(sc.F.Url);
        Assert.Equal(0, StandardLeft(session["entities"]![sc.Healer]!));
        Assert.Equal(0, StandardLeft(session["entities"]![sc.Target]!));
    }

    [Fact]
    public async Task A_failed_roll_spends_the_standards_but_clears_nothing()
    {
        var sc = await Setup();
        SetStress(sc, sc.Target, 2);
        var result = await Heal(sc, modifier: -500);
        Assert.False(result["success"]!.GetValue<bool>());
        Assert.Equal(2, result["stress"]!.GetValue<int>());
        var session = await _c.Get(sc.F.Url);
        Assert.Equal(0, StandardLeft(session["entities"]![sc.Healer]!));
        Assert.Equal(0, StandardLeft(session["entities"]![sc.Target]!)); // taken when the heal is attempted
    }

    [Fact]
    public async Task Below_level_ten_is_refused()
    {
        var sc = await Setup(level: 9);
        SetStress(sc, sc.Target, 1);
        var refusal = await Heal(sc, modifier: 500, Conflict);
        Assert.Equal("level", refusal.Str("reason"));
    }

    [Fact]
    public async Task A_jutsu_without_the_healing_effect_is_refused()
    {
        var plain = await Make.Jutsu(_c, tags: new[] { "role:Buff" });
        var sc = await Setup(jutsu: plain);
        SetStress(sc, sc.Target, 1);
        var refusal = await Heal(sc, modifier: 500, Conflict);
        Assert.Equal("ability", refusal.Str("reason"));
    }

    [Fact]
    public async Task It_must_be_the_healers_turn()
    {
        var sc = await Setup(healerAlertness: 10, targetAlertness: 20); // the target goes first
        SetStress(sc, sc.Target, 1);
        var refusal = await Heal(sc, modifier: 500, Conflict);
        Assert.Equal("turn", refusal.Str("reason"));
    }

    [Fact]
    public async Task A_unit_cannot_heal_itself()
    {
        var sc = await Setup();
        SetStress(sc, sc.Healer, 1);
        var refusal = await Heal(sc, modifier: 500, Conflict, target: sc.Healer);
        Assert.Equal("target", refusal.Str("reason"));
    }

    [Fact]
    public async Task A_target_out_of_melee_range_is_refused()
    {
        var sc = await Setup(targetInZoneB: true);
        SetStress(sc, sc.Target, 1);
        var refusal = await Heal(sc, modifier: 500, Conflict);
        Assert.Equal("range", refusal.Str("reason"));
    }

    [Fact]
    public async Task A_target_with_no_physical_stress_is_refused()
    {
        var sc = await Setup();
        var refusal = await Heal(sc, modifier: 500, Conflict);
        Assert.Equal("target", refusal.Str("reason"));
    }

    [Fact]
    public async Task A_taken_out_target_is_refused()
    {
        var sc = await Setup();
        SetStress(sc, sc.Target, 1);
        Unit(sc.F.Id, sc.Target).IsTakenOut = true;
        var refusal = await Heal(sc, modifier: 500, Conflict);
        Assert.Equal("target", refusal.Str("reason"));
    }

    [Fact]
    public async Task A_target_that_already_used_its_standard_is_refused_and_nothing_is_spent()
    {
        var sc = await Setup();
        SetStress(sc, sc.Target, 1);
        Unit(sc.F.Id, sc.Target).ActionsLeft.Standard = 0;
        var refusal = await Heal(sc, modifier: 500, Conflict);
        Assert.Equal("target-acted", refusal.Str("reason"));
        var session = await _c.Get(sc.F.Url);
        Assert.Equal(1, StandardLeft(session["entities"]![sc.Healer]!)); // the healer kept its Standard
    }

    [Fact]
    public async Task A_target_whose_turn_has_passed_keeps_its_standard()
    {
        var sc = await Setup(healerAlertness: 10, targetAlertness: 20);
        await _c.Post($"{sc.F.Url}/next-turn"); // the target's turn is over; now the healer's
        SetStress(sc, sc.Target, 2);
        var result = await Heal(sc, modifier: 500);
        Assert.False(result["targetLostStandard"]!.GetValue<bool>());
        var session = await _c.Get(sc.F.Url);
        Assert.Equal(1, StandardLeft(session["entities"]![sc.Target]!));
    }

    [Fact]
    public async Task Casting_the_jutsu_is_refused()
    {
        var sc = await Setup();
        var refusal = await sc.F.Cast(sc.Healer, sc.Jutsu, Conflict, target: sc.Target);
        Assert.Equal("ability", refusal.Str("reason"));
    }

    [Fact]
    public async Task Borrowed_energy_is_added_once_at_the_end_saved_to_the_sheet_and_earns_no_fate_point()
    {
        var sc = await Setup();
        SetStress(sc, sc.Target, 4);
        await Heal(sc, modifier: 500); // 4 → 0
        await _c.Post($"{sc.F.Url}/end-round");
        SetStress(sc, sc.Target, 2);
        await Heal(sc, modifier: 500); // healed twice: still one Consequence

        await _c.Post($"{sc.F.Url}/end");
        await _c.Post($"{sc.F.Url}/end"); // a second /end adds nothing

        var summary = await _c.Get($"{sc.F.Url}/summary");
        var target = summary["combatants"]!.AsArray().Single(x => x!.Str("id") == sc.Target)!;
        var borrowed = target["consequences"]!.AsArray()
            .Where(x => x!.Str("text") == Rejuvenation.BorrowedEnergy).ToList();
        Assert.Single(borrowed);
        Assert.Equal("Mild", borrowed[0]!.Str("severity"));
        Assert.Equal("Mental", borrowed[0]!.Str("track"));
        Assert.True(borrowed[0]!["afterFight"]!.GetValue<bool>());

        // Commit: the healer won, the target didn't; Borrowed Energy earns the target no Fate Point
        var commit = await _c.Post($"{sc.F.Url}/commit", new { meaningfulStakes = true, winnerIds = new[] { sc.Healer } });
        var applied = commit["applied"]!.AsArray();
        Assert.Equal(0, applied.Single(x => x!.Str("name") == Unit(sc.F.Id, sc.Target).Name)!["fatePointsAwarded"]!.GetValue<int>());
        Assert.Equal(1, applied.Single(x => x!.Str("name") == Unit(sc.F.Id, sc.Healer).Name)!["fatePointsAwarded"]!.GetValue<int>());

        var sheet = await _c.Get($"/api/characters/{sc.TargetCharacter}");
        var mental = sheet["mentalConsequences"]!["active"]!.AsArray();
        Assert.Contains(mental, c => c!.Str("text") == Rejuvenation.BorrowedEnergy && c!.Str("severity") == "Mild");
    }

    [Fact]
    public async Task No_borrowed_energy_when_no_stress_was_lowered()
    {
        var sc = await Setup();
        SetStress(sc, sc.Target, 2);
        await Heal(sc, modifier: -500); // fails: nothing lowered
        await _c.Post($"{sc.F.Url}/end");
        var summary = await _c.Get($"{sc.F.Url}/summary");
        var target = summary["combatants"]!.AsArray().Single(x => x!.Str("id") == sc.Target)!;
        Assert.Empty(target["consequences"]!.AsArray());
    }
}
