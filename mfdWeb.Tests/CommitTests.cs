// ---------------------------------------------------------------------------
// CommitTests.cs
// What a canonical fight leaves on the character sheets (POST .../commit):
// stress, Consequences, chakra and fate points, read back from the sheet
// itself and not from the commit's own answer.
// ---------------------------------------------------------------------------

using System.Text.Json.Nodes;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class CommitTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static readonly Dictionary<string, int> Skills = new()
        { ["Taijutsu"] = 30, ["Athletics"] = 10, ["Physique"] = 40, ["Alertness"] = 10, ["Chakra Reserves"] = 20 };

    private Task<JsonNode> Sheet(string id) => _c.Get($"/api/characters/{id}");

    private static bool[] Boxes(JsonNode sheet) =>
        sheet["physicalStress"]!["boxes"]!.AsArray().Select(b => b!.GetValue<bool>()).ToArray();

    private static string[] Injuries(JsonNode sheet) =>
        sheet["physicalConsequences"]!["active"]!.AsArray().Select(c => $"{c!.Str("severity")}: {c!.Str("text")}").ToArray();

    /// <summary>The attacker spends 3 CP and a fate point; the target takes 9
    /// stress as Severe + Moderate + the 2-stress box. Then the fight ends.</summary>
    private async Task<Make.Fight> Fight(string attacker, string target, int jutsu, bool canonical = true)
    {
        var id = (await _c.Post("/api/combat", new { name = "Bridge", isCanonical = canonical }, Created)).Str("id");
        var zone = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var f = new Make.Fight(_c, id, zone);
        var (a, t) = (await f.Add(attacker), await f.Add(target));
        await _c.Post($"{f.Url}/start");
        await _c.Post($"{f.Url}/entities/{a}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = t, effect = 1, attackerModifier = 500,
            stressCap = 9, force = true, attackerInvokes = new[] { new { sheetAspect = "Fierce" } },
        });
        var pending = (await f.Entity(t))["pendingStress"]![0]!.Str("id");
        await _c.Post($"{f.Url}/entities/{t}/absorb", new
        {
            pendingId = pending,
            consequences = new[] { new { severity = "Severe", text = "Broken Arm" }, new { severity = "Moderate", text = "Burned" } },
        });
        await _c.Post($"{f.Url}/end");
        return f;
    }

    private async Task<(string Attacker, string Target, int Jutsu)> Fighters(bool npcTarget = false)
    {
        var jutsu = await Make.Jutsu(_c, type: "Attack", cp: new[] { 3 }, tags: new[] { "atk:Ranged", "range:Zone" });
        var a = (await _c.Post("/api/characters", Make.CharacterBody(skills: Skills, aspects: new() { "Fierce" }), Created)).Str("id");
        await _c.Post($"/api/characters/{a}/jutsu", new { jutsuId = jutsu, level = 30 }, Created);
        return (a, await Make.Character(_c, Skills, npc: npcTarget), jutsu);
    }

    [Fact]
    public async Task Results_reach_the_sheets()
    {
        var (a, t, jutsu) = await Fighters();
        var before = await Sheet(a);
        var f = await Fight(a, t, jutsu);
        await _c.Post($"{f.Url}/commit");

        var attacker = await Sheet(a);
        Assert.Equal(200, before["chakra"]!.Int("currentChakra"));
        Assert.Equal(197, attacker["chakra"]!.Int("currentChakra"));
        Assert.Equal(before.Int("fatePoints") - 1, attacker.Int("fatePoints"));
        Assert.Equal(30, attacker["skills"]!["Taijutsu"]!.Int("rank"));

        var target = await Sheet(t);
        Assert.Equal(new[] { true, true, false, false }, Boxes(target));
        Assert.Equal(new[] { "Severe: Broken Arm", "Moderate: Burned" }, Injuries(target));
        Assert.True(target["physicalConsequences"]!["severeUsed"]!.GetValue<bool>());
        Assert.Empty(target["mentalConsequences"]!["active"]!.AsArray());
        Assert.Empty(target["aspects"]!.AsArray()); // not one of its own aspects
    }

    [Fact]
    public async Task Results_add_to_what_the_sheet_already_has()
    {
        var (a, t, jutsu) = await Fighters();
        await _c.Put($"/api/characters/{t}", new
        {
            name = "Hurt", isCivilian = false, skills = Skills, physicalStressBoxes = new[] { false, false, false, true },
        });
        var first = await Fight(a, t, jutsu);
        await _c.Post($"{first.Url}/commit");
        await _c.Post($"{first.Url}/commit"); // the second time does nothing

        Assert.Equal(new[] { true, true, false, true }, Boxes(await Sheet(t)));
        Assert.Equal(2, Injuries(await Sheet(t)).Length);

    }

    [Fact]
    public async Task Injuries_follow_the_character_into_the_next_fight()
    {
        var (a, t, jutsu) = await Fighters();
        await _c.Post($"{(await Fight(a, t, jutsu)).Url}/commit");
        var burned = (await Sheet(t))["physicalConsequences"]!["active"]![1]!.Str("id");

        var id = (await _c.Post("/api/combat", new { name = "Rematch", isCanonical = true }, Created)).Str("id");
        var zone = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var f = new Make.Fight(_c, id, zone);
        var (ea, et) = (await f.Add(a), await f.Add(t));
        var carried = (await f.Entity(et))["consequences"]!.AsArray();
        Assert.Equal(new[] { "Broken Arm", "Burned" }, carried.Select(c => c!.Str("text")));
        Assert.All(carried, c => Assert.Empty(c!["tags"]!.AsObject()));
        Assert.Empty((await f.Entity(ea))["consequences"]!.AsArray());

        // The old Moderate can hurt the defence roll. 6 stress is 2 more than the 4-box track takes.
        await _c.Post($"{f.Url}/start");
        await _c.Post($"{f.Url}/entities/{ea}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = et, effect = 1, attackerModifier = 500,
            stressCap = 6, force = true, defence = new { kind = "skill", name = "Athletics" }, defenderConsequences = new[] { burned },
        });
        var pendingId = (await f.Entity(et))["pendingStress"]![0]!.Str("id");
        object Take(string severity) => new { pendingId, consequences = new[] { new { severity, text = "Bruised" } } };
        await _c.Post($"{f.Url}/entities/{et}/absorb", Take("Moderate"), Conflict); // that slot hasn't healed
        await _c.Post($"{f.Url}/entities/{et}/absorb", Take("Mild"));

        // Healed on the sheet while the fight was on: committing must not bring it back
        await _c.Put($"/api/characters/{t}", new { name = "Tough", isCivilian = false, skills = Skills, healedConsequences = new[] { burned } });
        await _c.Post($"{f.Url}/end");
        await _c.Post($"{f.Url}/commit");
        Assert.Equal(new[] { "Severe: Broken Arm", "Mild: Bruised" }, Injuries(await Sheet(t)));
    }

    [Fact]
    public async Task Injuries_survive_saving_the_sheet_and_are_in_its_history()
    {
        var (a, t, jutsu) = await Fighters();
        await _c.Post($"{(await Fight(a, t, jutsu)).Url}/commit");
        await _c.Put($"/api/characters/{t}", new { name = "Renamed", isCivilian = false, skills = Skills, aspects = new[] { "Calm" } });
        Assert.Equal(2, Injuries(await Sheet(t)).Length);

        var version = (await _c.Post($"/api/characters/{t}/versions", new { message = "after the fight" })).Str("versionId");
        var snapshot = (await _c.Get($"/api/characters/{t}/versions/{version}"))["snapshot"]!["sheet"]!;
        Assert.Equal(2, Injuries(snapshot).Length);
    }

    [Fact]
    public async Task Healing_an_injury_frees_its_slot_only()
    {
        var (a, t, jutsu) = await Fighters();
        await _c.Post($"{(await Fight(a, t, jutsu)).Url}/commit");
        var severe = (await Sheet(t))["physicalConsequences"]!["active"]![0]!.Str("id");
        await _c.Put($"/api/characters/{t}", new
            { name = "Healing", isCivilian = false, skills = Skills, healedConsequences = new[] { severe, "nonsense" } });

        var sheet = await Sheet(t);
        Assert.Equal(new[] { "Moderate: Burned" }, Injuries(sheet));
        Assert.False(sheet["physicalConsequences"]!["severeUsed"]!.GetValue<bool>());
        Assert.True(sheet["physicalConsequences"]!["moderateUsed"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Theoretical_fights_and_npcs_leave_sheets_alone()
    {
        var (a, t, jutsu) = await Fighters(npcTarget: true);
        var theoretical = await Fight(a, t, jutsu, canonical: false);
        await _c.Post($"{theoretical.Url}/commit", s: BadRequest);
        Assert.Equal(200, (await Sheet(a))["chakra"]!.Int("currentChakra"));

        await _c.Post($"{(await Fight(a, t, jutsu)).Url}/commit");
        Assert.Equal(197, (await Sheet(a))["chakra"]!.Int("currentChakra"));
        Assert.Empty(Injuries(await Sheet(t)));
    }

    // ── Fate Points from Conflicts (rules.md) ────────────────────────────────────

    private static object Stakes(bool meaningful, params string[] winners) =>
        new { meaningfulStakes = meaningful, winnerIds = winners };

    /// <summary>The fight's own entity id for a character (entities are keyed by id).</summary>
    private static async Task<string> EntityOf(Make.Fight f, string characterId) =>
        (await f.Http.Get(f.Url))["entities"]!.AsObject().Single(e => e.Value!.Str("characterId") == characterId).Key;

    [Fact]
    public async Task An_empty_body_awards_nothing()
    {
        var (a, t, jutsu) = await Fighters();
        var attackerBefore = (await Sheet(a)).Int("fatePoints");
        var f = await Fight(a, t, jutsu);
        await _c.Post($"{f.Url}/commit", new { }); // no stakes: same as no body
        Assert.Equal(attackerBefore - 1, (await Sheet(a)).Int("fatePoints")); // only the Fierce invoke
    }

    [Fact]
    public async Task Stakes_off_awards_nothing()
    {
        var (a, t, jutsu) = await Fighters();
        var f = await Fight(a, t, jutsu);
        var targetBefore = (await Sheet(t)).Int("fatePoints");
        await _c.Post($"{f.Url}/commit", Stakes(false));
        Assert.Equal(targetBefore, (await Sheet(t)).Int("fatePoints"));
    }

    [Fact]
    public async Task A_loser_gets_a_point_per_consequence_and_a_winner_one_more()
    {
        var (a, t, jutsu) = await Fighters();
        var (attackerBefore, targetBefore) = ((await Sheet(a)).Int("fatePoints"), (await Sheet(t)).Int("fatePoints"));
        var f = await Fight(a, t, jutsu);
        await _c.Post($"{f.Url}/commit", Stakes(true, await EntityOf(f, a)));

        Assert.Equal(attackerBefore, (await Sheet(a)).Int("fatePoints")); // spent 1 on Fierce, won with 0 consequences: +1
        Assert.Equal(targetBefore + 2, (await Sheet(t)).Int("fatePoints")); // lost, took 2 consequences
    }

    [Fact]
    public async Task A_winner_who_took_two_consequences_gets_three()
    {
        var (a, t, jutsu) = await Fighters();
        var (attackerBefore, targetBefore) = ((await Sheet(a)).Int("fatePoints"), (await Sheet(t)).Int("fatePoints"));
        var f = await Fight(a, t, jutsu);
        await _c.Post($"{f.Url}/commit", Stakes(true, await EntityOf(f, t)));

        Assert.Equal(targetBefore + 3, (await Sheet(t)).Int("fatePoints"));
        Assert.Equal(attackerBefore - 1, (await Sheet(a)).Int("fatePoints"));
    }

    [Fact]
    public async Task Consequences_from_an_earlier_fight_do_not_earn_points()
    {
        var (a, t, jutsu) = await Fighters();
        await _c.Post($"{(await Fight(a, t, jutsu)).Url}/commit"); // the target now carries Severe and Moderate
        var before = (await Sheet(t)).Int("fatePoints");

        var id = (await _c.Post("/api/combat", new { name = "Rematch", isCanonical = true }, Created)).Str("id");
        var zone = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var f = new Make.Fight(_c, id, zone);
        var (ea, et) = (await f.Add(a), await f.Add(t));
        await _c.Post($"{f.Url}/start");
        await _c.Post($"{f.Url}/entities/{ea}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = et, effect = 1, attackerModifier = 500,
            stressCap = 6, force = true, defence = new { kind = "skill", name = "Athletics" },
        });
        var pendingId = (await f.Entity(et))["pendingStress"]![0]!.Str("id");
        await _c.Post($"{f.Url}/entities/{et}/absorb", new
        {
            pendingId, consequences = new[] { new { severity = "Mild", text = "Bruised" } },
        });
        await _c.Post($"{f.Url}/end");
        await _c.Post($"{f.Url}/commit", Stakes(true, ea));

        Assert.Equal(before + 1, (await Sheet(t)).Int("fatePoints")); // only the Bruise counts
    }

    [Fact]
    public async Task Npcs_earn_nothing_even_when_they_win()
    {
        var (a, t, jutsu) = await Fighters(npcTarget: true);
        var npcBefore = (await Sheet(t)).Int("fatePoints");
        var f = await Fight(a, t, jutsu);
        var result = await _c.Post($"{f.Url}/commit", Stakes(true, await EntityOf(f, t)));

        Assert.Contains("NPC", result["skipped"]!.ToJsonString());
        Assert.Equal(npcBefore, (await Sheet(t)).Int("fatePoints"));
    }

    [Fact]
    public async Task Unknown_winners_are_refused_and_nothing_is_saved()
    {
        var (a, t, jutsu) = await Fighters();
        var attackerBefore = (await Sheet(a)).Int("fatePoints");
        var f = await Fight(a, t, jutsu);
        await _c.Post($"{f.Url}/commit", Stakes(true, "not-in-this-fight"), BadRequest);

        Assert.False((await _c.Get($"{f.Url}/summary"))["resultsCommitted"]!.GetValue<bool>());
        Assert.Equal(attackerBefore, (await Sheet(a)).Int("fatePoints")); // the sheet was not touched

        await _c.Post($"{f.Url}/commit", Stakes(true, await EntityOf(f, a))); // a valid commit still works
        Assert.Equal(attackerBefore, (await Sheet(a)).Int("fatePoints")); // spent 1 on Fierce, won +1
    }

    [Fact]
    public async Task Winners_without_stakes_are_refused()
    {
        var (a, t, jutsu) = await Fighters();
        var f = await Fight(a, t, jutsu);
        await _c.Post($"{f.Url}/commit", Stakes(false, await EntityOf(f, a)), BadRequest);

        Assert.False((await _c.Get($"{f.Url}/summary"))["resultsCommitted"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_second_commit_awards_nothing_more()
    {
        var (a, t, jutsu) = await Fighters();
        var f = await Fight(a, t, jutsu);
        var et = await EntityOf(f, t);
        await _c.Post($"{f.Url}/commit", Stakes(true, et));
        var once = (await Sheet(t)).Int("fatePoints");

        await _c.Post($"{f.Url}/commit", Stakes(true, et));
        Assert.Equal(once, (await Sheet(t)).Int("fatePoints"));
    }

    [Fact]
    public async Task The_fight_keeps_its_own_fate_points()
    {
        var (a, t, jutsu) = await Fighters();
        var f = await Fight(a, t, jutsu);
        var ea = await EntityOf(f, a);
        var inFight = (await f.Entity(ea)).Int("fatePoints");

        var result = await _c.Post($"{f.Url}/commit", Stakes(true, ea));
        Assert.Equal(inFight, (await f.Entity(ea)).Int("fatePoints"));

        var winner = result["applied"]!.AsArray().Single(x => x!.Int("fatePointsAwarded") == 1)!;
        Assert.Equal(inFight + 1, winner.Int("fatePoints")); // the sheet's new total

        var log = await f.Http.GetStringAsync($"{f.Url}/log");
        Assert.Contains("gains 1 Fate Point (1 victory).", log);
    }
}
