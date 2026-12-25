// ---------------------------------------------------------------------------
// AmbushTests.cs
// Starting a fight with an ambush (rules: Ambushes; Initiative). Modifiers of
// ±200 decide the contest in these tests, so no test depends on the dice.
// Who rolls, the cautious count, the first contest and the one-tag rule are
// checked by the choice of units, not by luck.
// ---------------------------------------------------------------------------

using System.Net;
using System.Net.Http;
using System.Text.Json.Nodes;
using FatedToDie.Combat;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class AmbushTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static Dictionary<string, int> Skills(int? stealth = null, int? alert = null, int? exam = null) =>
        new Dictionary<string, int>
        {
            ["Athletics"] = 10,
            ["Taijutsu"] = 10,
        }
        .Concat(new Dictionary<string, int>
        {
            ["Stealth"] = stealth ?? 0,
            ["Alertness"] = alert ?? 0,
            ["Examination"] = exam ?? 0,
        }.Where(kv => kv.Value > 0))
        .ToDictionary(kv => kv.Key, kv => kv.Value);

    private async Task<Make.Fight> Fight() => await Make.Combat(_c);

    private async Task<string> Unit(Make.Fight f, Dictionary<string, int> skills) =>
        await f.Add(await Make.Character(_c, skills));

    private static List<string> Order(JsonNode session) =>
        session["initiativeOrder"]!.AsArray().Select(x => x!.Str("entityId")).ToList();

    private async Task<string?> Current(Make.Fight f) =>
        (await _c.Get(f.Url))["currentEntityId"]?.GetValue<string>();

    private async Task NextUntil(Make.Fight f, string who)
    {
        for (int i = 0; i < 8 && await Current(f) != who; i++)
            await _c.Post($"{f.Url}/next-turn");
        Assert.Equal(who, await Current(f));
    }

    private async Task<JsonArray> Aspects(Make.Fight f, string entity) =>
        (await f.Entity(entity))["temporaryAspects"]!.AsArray();

    // ── Tie rule and cautious count (pure) ────────────────────────────────

    [Theory]
    [InlineData(11, 10, true)]
    [InlineData(10, 10, false)] // a tie is spotted: Stealth is a Block
    [InlineData(9, 10, false)]
    public void Only_a_strictly_higher_stealth_holds(int stealth, int spot, bool holds) =>
        Assert.Equal(holds, AmbushRules.Holds(stealth, spot));

    [Theory]
    [InlineData(30, 45)]
    [InlineData(31, 46)] // rounded down
    [InlineData(0, 0)]
    public void Cautious_examination_is_one_and_a_half_times_rounded_down(int examination, int counted) =>
        Assert.Equal(counted, AmbushRules.CautiousExamination(examination));

    // ── Plain start stays as it was ───────────────────────────────────────

    [Fact]
    public async Task No_body_and_an_empty_body_both_start_normally()
    {
        var f1 = await Fight();
        var low = await Unit(f1, Skills(alert: 10));
        var high = await Unit(f1, Skills(alert: 30));
        var started = await _c.Post($"{f1.Url}/start");
        Assert.Equal("Active", started.Str("phase"));
        Assert.Equal(new[] { high, low }, Order(started));
        Assert.Null(started["ambush"]);

        var f2 = await Fight();
        var low2 = await Unit(f2, Skills(alert: 10));
        var high2 = await Unit(f2, Skills(alert: 30));
        var empty = await _c.Post($"{f2.Url}/start", new { });
        Assert.Equal("Active", empty.Str("phase"));
        Assert.Equal(new[] { high2, low2 }, Order(empty));
        Assert.Null(empty["ambush"]);
    }

    // ── Success and failure ───────────────────────────────────────────────

    [Fact]
    public async Task A_holding_ambush_flat_foots_the_defenders_and_the_ambusher_opens()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(stealth: 30, alert: 10));
        var d1 = await Unit(f, Skills(alert: 30));
        var d2 = await Unit(f, Skills(alert: 20));
        var started = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher }, stealthModifier = 200 });

        Assert.True((bool)started["ambush"]!["holds"]!);
        Assert.Equal(ambusher, started["ambush"]!.Str("leadEntityId"));
        Assert.Equal(new[] { ambusher, d1, d2 }, Order(started));
        Assert.Empty(await Aspects(f, ambusher));
        foreach (var d in new[] { d1, d2 })
        {
            var aspect = Assert.Single(await Aspects(f, d));
            Assert.Equal(("Flat-Footed", true), (aspect.Str("text"), (bool)aspect["clearsOnOwnTurn"]!));
            Assert.Equal(1, aspect["tags"]!.Int(ambusher));
        }
    }

    [Fact]
    public async Task A_failed_ambush_starts_normally()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(stealth: 30, alert: 10));
        var d1 = await Unit(f, Skills(alert: 30));
        var d2 = await Unit(f, Skills(alert: 20));
        var started = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher }, stealthModifier = -200 });

        Assert.False((bool)started["ambush"]!["holds"]!);
        Assert.Null(started["ambush"]!["leadEntityId"]);
        Assert.Equal(new[] { d1, d2, ambusher }, Order(started));
        Assert.Empty(await Aspects(f, d1));
        Assert.Empty(await Aspects(f, d2));
    }

    // ── Who rolls ─────────────────────────────────────────────────────────

    [Fact]
    public async Task The_lowest_stealth_and_the_highest_alertness_roll()
    {
        var f = await Fight();
        var quiet = await Unit(f, Skills(stealth: 10));
        var loud = await Unit(f, Skills(stealth: 40));
        await Unit(f, Skills(alert: 20));
        var keen = await Unit(f, Skills(alert: 30));
        var started = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { quiet, loud } });

        var ambush = started["ambush"]!;
        Assert.Equal(quiet, ambush["stealth"]!.Str("entityId"));
        Assert.Equal(keen, ambush["spotting"]!.Str("entityId"));
        Assert.Equal("Alertness", ambush["spotting"]!.Str("skill"));
    }

    [Fact]
    public async Task Cautious_defender_counts_examination_when_it_is_higher()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(stealth: 30));
        await Unit(f, Skills(alert: 10, exam: 30)); // 1.5 × 30 = 45 beats Alertness 10
        var started = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher }, cautious = true });

        var spotting = started["ambush"]!["spotting"]!;
        Assert.Equal("Examination", spotting.Str("skill"));
        Assert.Contains("Examination", spotting.Str("breakdown"));
        Assert.Contains("is cautious: counts Examination 1.5× (45)", string.Join("\n",
            started["log"]!.AsArray().Select(x => x!.Str("text"))));
    }

    [Fact]
    public async Task Cautious_defender_keeps_alertness_when_it_is_higher()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(stealth: 30));
        await Unit(f, Skills(alert: 50, exam: 10)); // 15 is below Alertness 50
        var started = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher }, cautious = true });

        Assert.Equal("Alertness", started["ambush"]!["spotting"]!.Str("skill"));
    }

    [Fact]
    public async Task Without_cautious_the_defender_rolls_alertness_even_with_high_examination()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(stealth: 30));
        await Unit(f, Skills(alert: 10, exam: 30));
        var started = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher } });

        Assert.Equal("Alertness", started["ambush"]!["spotting"]!.Str("skill"));
    }

    [Fact]
    public async Task An_ambusher_with_no_stealth_skill_still_rolls()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(alert: 10));
        await Unit(f, Skills(alert: 10));
        var started = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher }, stealthModifier = 200 });

        Assert.True((bool)started["ambush"]!["holds"]!);
        Assert.Equal("Stealth", started["ambush"]!["stealth"]!.Str("skill"));
    }

    // ── The aspect and the turn ───────────────────────────────────────────

    [Fact]
    public async Task Flat_footed_clears_on_each_defenders_own_turn_including_the_first()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(stealth: 30, alert: 10));
        var d1 = await Unit(f, Skills(alert: 30));
        var d2 = await Unit(f, Skills(alert: 20));
        await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher }, stealthModifier = 200 });
        Assert.Equal(ambusher, await Current(f));

        await NextUntil(f, d1);
        Assert.Empty(await Aspects(f, d1));
        Assert.Single(await Aspects(f, d2));

        await NextUntil(f, d2);
        Assert.Empty(await Aspects(f, d2));
    }

    [Fact]
    public async Task Two_ambushers_cannot_both_tag_the_same_flat_footed()
    {
        var f = await Fight();
        var a1 = await Unit(f, Skills(stealth: 30, alert: 10));
        var a2 = await Unit(f, Skills(stealth: 40, alert: 10));
        var d = await Unit(f, Skills(alert: 30));
        await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { a1, a2 }, stealthModifier = 200 });
        var aspect = Assert.Single(await Aspects(f, d));
        Assert.Equal((1, 1), (aspect["tags"]!.Int(a1), aspect["tags"]!.Int(a2)));

        var url = $"{f.Url}/aspects/{aspect.Str("id")}/tag";
        await _c.Send(HttpMethod.Patch, url, new { characterId = a1 }, OK);
        Assert.Empty(await Aspects(f, d)); // the one tag is spent: the aspect is gone
        await _c.Send(HttpMethod.Patch, url, new { characterId = a2 }, NotFound);
    }

    [Fact]
    public async Task A_late_joiner_lands_by_score_but_not_ahead_of_the_ambusher()
    {
        var f = await Fight();
        var ambusher = await Unit(f, Skills(stealth: 30, alert: 20));
        var d1 = await Unit(f, Skills(alert: 10));
        await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { ambusher }, stealthModifier = 200 });
        Assert.Equal(new[] { ambusher, d1 }, Order(await _c.Get(f.Url)));

        var joiner = await Unit(f, Skills(alert: 50)); // would rank above the ambusher
        Assert.Equal(new[] { ambusher, joiner, d1 }, Order(await _c.Get(f.Url)));
    }

    // ── Refusals and bad input ────────────────────────────────────────────

    [Fact]
    public async Task Nobody_left_to_ambush_is_refused_and_the_fight_stays_in_setup()
    {
        var f = await Fight();
        var a = await Unit(f, Skills(stealth: 30, alert: 10));
        var b = await Unit(f, Skills(alert: 20));
        var refused = await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { a, b } }, Conflict);

        Assert.Equal("no-defenders", refused.Str("reason"));
        Assert.Equal("Setup", (await _c.Get(f.Url)).Str("phase"));
    }

    [Fact]
    public async Task An_unknown_unit_id_is_a_bad_request()
    {
        var f = await Fight();
        await Unit(f, Skills(alert: 10));
        await _c.Post($"{f.Url}/start", new { ambusherIds = new[] { "nope" } }, BadRequest);
        Assert.Equal("Setup", (await _c.Get(f.Url)).Str("phase"));
    }
}
