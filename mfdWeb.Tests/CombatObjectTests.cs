// ---------------------------------------------------------------------------
// CombatObjectTests.cs
// Scene objects the GM places in a zone and anyone can attack until they break
// (rules: Combat → Attacking Objects). TN is the Durability itself, the stress
// track is BoxCountForRank(Durability), a hit deals shifts + Weapon stress, and
// stress past the track destroys the object. Objects are constructs with no
// caster, so Dispel and round end leave them alone, and they never shield or
// trap a unit in their zone.
// ---------------------------------------------------------------------------

using System.Net;
using System.Text.Json.Nodes;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class CombatObjectTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static Dictionary<string, int> Skills(int alertness = 10) => new()
        { ["Taijutsu"] = 30, ["Athletics"] = 10, ["Physique"] = 40, ["Resolve"] = 10, ["Alertness"] = alertness, ["Chakra Reserves"] = 20 };

    /// <summary>A combat with zones A (x 0) and B (x 1) and an attacker in A,
    /// whose jutsu is of the given type and tags.</summary>
    private async Task<(Make.Fight F, string ZoneA, string ZoneB, string Attacker, int Jutsu)> Board(
        int alertness = 10, string[]? tags = null, string type = "Attack")
    {
        var jutsu = await Make.Jutsu(_c, type: type, cp: new[] { 3 }, tags: tags ?? new[] { "atk:Ranged", "range:Zone" });
        var a = (await _c.Post("/api/characters", Make.CharacterBody(skills: Skills(alertness)), Created)).Str("id");
        await _c.Post($"/api/characters/{a}/jutsu", new { jutsuId = jutsu, level = 30 }, Created);
        var id = (await _c.Post("/api/combat", new { name = "Objects", isCanonical = true }, Created)).Str("id");
        var za = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var zb = (await _c.Post($"/api/combat/{id}/zones", new { label = "B", x = 1, y = 0 })).Str("id");
        var f = new Make.Fight(_c, id, za);
        var ea = await f.Add(a);
        return (f, za, zb, ea, jutsu);
    }

    private static JsonNode ObjectNamed(JsonNode session, string name) =>
        session["constructs"]!.AsArray().Last(c => c!.Str("name") == name)!;

    private static JsonNode? ObjectById(JsonNode session, string id) =>
        session["constructs"]!.AsArray().FirstOrDefault(c => c!.Str("id") == id);

    private static int Marked(JsonNode obj) => obj["boxes"]!.AsArray().Count(b => b!.GetValue<bool>());

    private static async Task<string> Place(Make.Fight f, string zoneId, int durability, string name = "Vase")
    {
        var session = await f.Http.Post($"{f.Url}/objects", new { name, zoneId, durability });
        return ObjectNamed(session, name).Str("id");
    }

    private Task<JsonNode> Strike(Make.Fight f, string attacker, int jutsu, string objectId, int modifier,
        HttpStatusCode expected = OK) =>
        _c.Post($"{f.Url}/entities/{attacker}/attack-object", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, constructId = objectId, attackerModifier = modifier,
        }, expected);

    [Fact]
    public async Task Adding_an_object_refuses_bad_input()
    {
        var (f, za, _, _, _) = await Board();
        await _c.Post($"{f.Url}/objects", new { name = "  ", zoneId = za, durability = 5 }, BadRequest);
        await _c.Post($"{f.Url}/objects", new { name = "Vase", zoneId = za, durability = 0 }, BadRequest);
        await _c.Post($"{f.Url}/objects", new { name = "Vase", zoneId = za, durability = 1001 }, BadRequest);
        await _c.Post($"{f.Url}/objects", new { name = "Vase", zoneId = "nope", durability = 5 }, NotFound);
    }

    [Theory]
    [InlineData(1, 2)]
    [InlineData(50, 4)]
    [InlineData(80, 5)]
    public async Task Track_length_is_the_box_count_for_the_durability(int durability, int boxes)
    {
        var (f, za, _, _, _) = await Board();
        var id = await Place(f, za, durability, name: $"Crate {durability}");
        var session = await _c.Get(f.Url);
        var obj = ObjectById(session, id)!;
        Assert.Equal(boxes, obj["boxes"]!.AsArray().Count);
        Assert.Equal(durability, obj["durability"]!.GetValue<int>());
        Assert.Equal(durability, obj["tn"]!.GetValue<int>()); // TN is the Durability itself
        Assert.Null(obj["casterId"]);
        Assert.Null(obj["expiresAfterRound"]);
    }

    [Fact]
    public async Task A_big_hit_destroys_the_object_and_removes_it_from_the_zone()
    {
        var (f, za, _, ea, jutsu) = await Board();
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, za, 1); // TN 1, 2 boxes
        var result = await Strike(f, ea, jutsu, id, modifier: 500);
        Assert.Equal(1, result["tn"]!.GetValue<int>());
        Assert.True(result["hit"]!.GetValue<bool>());
        Assert.True(result["broken"]!.GetValue<bool>());
        Assert.Null(ObjectById(await _c.Get(f.Url), id));
    }

    [Fact]
    public async Task A_miss_does_nothing()
    {
        var (f, za, _, ea, jutsu) = await Board();
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, za, 80);
        var result = await Strike(f, ea, jutsu, id, modifier: -500);
        Assert.False(result["hit"]!.GetValue<bool>());
        Assert.Equal(0, result["stress"]!.GetValue<int>());
        var obj = ObjectById(await _c.Get(f.Url), id)!;
        Assert.Equal(0, Marked(obj));
    }

    [Fact]
    public async Task Stress_accumulates_on_the_track_across_hits()
    {
        // TN 1000 (51 boxes) and a bonus that puts the hits near the TN, so the stress is small
        var (f, za, _, ea, jutsu) = await Board();
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, za, 1000);
        var probe = await Strike(f, ea, jutsu, id, modifier: -500); // a miss, to read the roll
        int rollWithoutBonus = probe["total"]!.GetValue<int>() + 500;
        int bonus = 1000 - rollWithoutBonus + 6;

        await _c.Post($"{f.Url}/end-round"); // a Standard action refills
        var first = await Strike(f, ea, jutsu, id, modifier: bonus);
        int afterFirst = Marked(ObjectById(await _c.Get(f.Url), id)!);
        if (first["stress"]!.GetValue<int>() > 0) Assert.True(afterFirst >= 1);

        await _c.Post($"{f.Url}/end-round");
        var second = await Strike(f, ea, jutsu, id, modifier: bonus);
        int afterSecond = Marked(ObjectById(await _c.Get(f.Url), id)!);
        Assert.True(afterSecond >= afterFirst);
        if (second["stress"]!.GetValue<int>() > 0) Assert.True(afterSecond > afterFirst);
    }

    [Fact]
    public async Task An_object_in_the_same_zone_does_not_intercept_an_attack_on_a_person()
    {
        var (f, za, _, ea, jutsu) = await Board();
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, za, 80);
        var person = await f.Add(await Make.Character(_c, Skills()));
        var attack = await _c.Post($"{f.Url}/entities/{ea}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = person, effect = 1, attackerModifier = 500, force = true,
        });
        Assert.Null(attack["result"]!["barrier"]);
        Assert.Equal(0, Marked(ObjectById(await _c.Get(f.Url), id)!));
    }

    [Fact]
    public async Task The_attack_spends_the_action_and_the_chakra()
    {
        var (f, za, _, ea, jutsu) = await Board();
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, za, 80);
        var before = await f.Entity(ea);
        int chakra = before["chakraCurrent"]!.GetValue<int>();
        Assert.Equal(1, before["actionsLeft"]!["standard"]!.GetValue<int>());

        await Strike(f, ea, jutsu, id, modifier: -500); // a miss still costs
        var after = await f.Entity(ea);
        Assert.Equal(chakra - 3, after["chakraCurrent"]!.GetValue<int>());
        Assert.Equal(0, after["actionsLeft"]!["standard"]!.GetValue<int>());
    }

    [Fact]
    public async Task An_object_out_of_range_is_refused()
    {
        var (f, _, zb, ea, jutsu) = await Board(); // range:Zone is the attacker's own zone only
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, zb, 80);
        var refused = await Strike(f, ea, jutsu, id, modifier: 500, Conflict);
        Assert.Equal("range", refused["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task An_attack_on_an_object_is_refused_off_turn()
    {
        var (f, za, _, ea, jutsu) = await Board(alertness: 1);
        var other = await f.Add(await Make.Character(_c, Skills(alertness: 90))); // acts first
        await _c.Post($"{f.Url}/start");
        Assert.NotEqual(ea, (await _c.Get(f.Url))["currentEntityId"]!.GetValue<string>());
        Assert.Equal(other, (await _c.Get(f.Url))["currentEntityId"]!.GetValue<string>());
        var id = await Place(f, za, 80);
        var refused = await Strike(f, ea, jutsu, id, modifier: 500, Conflict);
        Assert.Equal("reflexive", refused["reason"]!.GetValue<string>()); // off-turn, as Attack refuses it
    }

    [Theory]
    [InlineData("Maneuver", "atk:Ambush", "range:Zone")]     // a maneuver jutsu
    [InlineData("Attack", "atk:Mental", "range:Zone")]       // a mental attack
    [InlineData("Attack", "atk:Area", "range:Zone")]         // area attacks don't hit objects yet
    public async Task Maneuver_mental_and_area_abilities_are_refused(string type, string tagA, string tagB)
    {
        var (f, za, _, ea, jutsu) = await Board(tags: new[] { tagA, tagB }, type: type);
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, za, 80);
        var refused = await Strike(f, ea, jutsu, id, modifier: 500, Conflict);
        Assert.Equal("ability", refused["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task Dispel_and_round_end_leave_an_object_alone()
    {
        var (f, za, _, ea, jutsu) = await Board();
        await _c.Post($"{f.Url}/start");
        var id = await Place(f, za, 80);
        await _c.Post($"{f.Url}/entities/{ea}/dispel/{jutsu}", null, Conflict); // nothing of the caster's is up
        await _c.Post($"{f.Url}/end-round");
        await _c.Post($"{f.Url}/end-round");
        Assert.NotNull(ObjectById(await _c.Get(f.Url), id));
    }
}
