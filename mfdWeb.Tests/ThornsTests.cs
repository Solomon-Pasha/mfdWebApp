// ---------------------------------------------------------------------------
// ThornsTests.cs
// Bleeding River Impalement: an area attack on up to Effect contiguous zones
// that then marks every picked zone ("Land of Thorns", 0 tags for the user,
// border at least min(Effect, 4)). Rules: .claude/docs/known-jutsu.md,
// "Bleeding River Impalement". Code: CombatController.Attacks.cs (AreaAttack,
// zones mode), CombatController.ZoneEffects.cs (PickZones, PlaceAttackZones).
// ---------------------------------------------------------------------------

using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using FatedToDie.Data;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class ThornsTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static object Adv(string preset) => new { key = "Advantage", label = preset, preset };

    /// <summary>The zone block as the seeder writes it (features.effects.zone).</summary>
    private static object ZoneBlock() => new
    {
        zone = new
        {
            zones = new { kind = "effect", k = 1, round = "up" },
            aspect = "Land of Thorns",
            refresh = "once",
            border = new { kind = "effect", k = 1, round = "up" },
            borderMode = "atLeast",
            borderCap = 4,
            onAttack = true,
        },
    };

    /// <summary>A Bleeding-River-like jutsu: Effect 1–5, CP 1–5, zone block on
    /// the attack. Level 50 so the "1 to AB" range reaches Effect 5.</summary>
    private async Task<int> Thorns(bool excludeMelee = false) =>
        await Make.Jutsu(_c, new { rows = excludeMelee ? new object[] { Adv("excludes-melee") } : Array.Empty<object>(), effects = ZoneBlock() },
            "Attack", "Earth", cp: new[] { 1, 2, 3, 4, 5 }, tags: new[] { "atk:Area", "range:2" });

    private async Task<string> Ninja(int reserves = 60)
    {
        var skills = new Dictionary<string, int>
        {
            ["Taijutsu"] = 30, ["Athletics"] = 20, ["Alertness"] = 10, ["Physique"] = 40, ["Chakra Reserves"] = reserves,
        };
        var ch = await Make.Character(_c, skills);
        return ch;
    }

    private sealed record Field(Make.Fight F, string Attacker, string Origin, int Jutsu);

    /// <summary>A fight with the attacker on the origin zone, and the jutsu
    /// learned at level 50.</summary>
    private async Task<Field> Start(bool excludeMelee = false)
    {
        var jutsu = await Thorns(excludeMelee);
        var ch = await Ninja();
        await _c.Post($"/api/characters/{ch}/jutsu", new { jutsuId = jutsu, level = 50 }, Created);
        var f = await Make.Combat(_c);
        var attacker = await f.Add(ch);
        await _c.Post($"{f.Url}/start");
        return new Field(f, attacker, f.ZoneId, jutsu);
    }

    private static async Task<string> Zone(Make.Fight f, string label, int x, int y) =>
        (await f.Http.Post($"{f.Url}/zones", new { label, x, y })).Str("id");

    private static async Task<string> AddAt(Make.Fight f, string zoneId)
    {
        var ch = await Make.Character(f.Http, new() { ["Athletics"] = 20, ["Physique"] = 40, ["Alertness"] = 10 });
        return (await f.Http.Post($"{f.Url}/entities/from-character", new { characterId = ch, zoneId })).Str("id");
    }

    private static object Body(int jutsu, int effect, IEnumerable<string>? zones, IEnumerable<string> victims,
        bool force = false, object? defence = null, int modifier = 0) => new
    {
        ability = new { kind = "jutsu", jutsuId = jutsu },
        effect,
        zoneIds = zones?.ToArray(),
        force,
        reflexive = true,
        targets = victims.Select(v => new { entityId = v, defence, modifier }).ToArray(),
    };

    private static async Task<JsonNode> Session(Make.Fight f) => await f.Http.Get(f.Url);

    private static JsonNode ZoneOf(JsonNode session, string zoneId) =>
        session["zones"]!.AsArray().Single(z => z!.Str("id") == zoneId)!;

    private static int Marks(JsonNode zone) => zone["zoneAspects"]!.AsArray()
        .Count(a => a!.Str("text") == "Land of Thorns");

    private static int Chakra(JsonNode session, string id) => session["entities"]![id]!.Int("chakraCurrent");

    // ── Seeded spec sheet ───────────────────────────────────────────────────

    [Fact]
    public async Task The_seeded_jutsu_has_the_printed_CP_and_fires_with_the_attack()
    {
        // Insert-only seed, so calling it again in the test run is harmless
        using (var scope = app.Services.CreateScope())
            await KnownJutsuSeeder.SeedAsync(scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>());
        var all = await _c.Get("/api/jutsu");
        var row = all.AsArray().Single(j => j!.Str("name") == "Bleeding River Impalement")!;
        var cp = JsonSerializer.Deserialize<int[]>(row.Str("cpPerLevelJson"))!;
        Assert.Equal(new[] { 44, 60, 80, 104, 122 }, cp);
        Assert.Contains("\"onAttack\":true", row.Str("featuresJson"));
    }

    // ── Happy path ──────────────────────────────────────────────────────────

    [Fact]
    public async Task Two_zones_at_Effect_2_catch_everyone_and_mark_both()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var z2 = await Zone(d.F, "Far", 2, 0);
        var v1 = await AddAt(d.F, z1);
        var v2 = await AddAt(d.F, z2);
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z1, z2 }, new[] { v1, v2 }), OK);
        Assert.Contains("Land of Thorns", r["result"]!.Str("summary"));

        var s = await Session(d.F);
        Assert.Equal(1, Marks(ZoneOf(s, z1)));
        Assert.Equal(1, Marks(ZoneOf(s, z2)));
        Assert.Equal(0, Marks(ZoneOf(s, d.Origin)));
    }

    [Fact]
    public async Task The_user_has_no_tags_on_the_aspect()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 1, new[] { z1 }, Array.Empty<string>()), OK);
        var aspect = ZoneOf(await Session(d.F), z1)["zoneAspects"]!.AsArray().Single(a => a!.Str("text") == "Land of Thorns")!;
        Assert.Equal(0, aspect["tags"]![d.Attacker]!.GetValue<int>());
    }

    // ── Refusals ────────────────────────────────────────────────────────────

    [Fact]
    public async Task Three_zones_at_Effect_2_are_refused()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var z2 = await Zone(d.F, "Far", 2, 0);
        var z3 = await Zone(d.F, "Farther", 3, 0);
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z1, z2, z3 }, Array.Empty<string>()), Conflict);
        Assert.Equal("zones", r.Str("reason"));
    }

    [Fact]
    public async Task Non_contiguous_zones_are_refused()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var far = await Zone(d.F, "Away", 1, 3);
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z1, far }, Array.Empty<string>()), Conflict);
        Assert.Equal("zones", r.Str("reason"));
    }

    /// <summary>North-east only touches the origin through North, which was
    /// picked after it: together they are still contiguous.</summary>
    [Fact]
    public async Task Contiguous_zones_may_be_given_in_any_order()
    {
        var d = await Start();
        var north = await Zone(d.F, "North", 0, 1);
        var northEast = await Zone(d.F, "NorthEast", 1, 1);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack",
            Body(d.Jutsu, 3, new[] { d.Origin, northEast, north }, Array.Empty<string>()), OK);
        var session = await Session(d.F);
        Assert.Equal(new[] { 1, 1, 1 }, new[] { d.Origin, northEast, north }.Select(z => Marks(ZoneOf(session, z))));
    }

    [Fact]
    public async Task A_first_zone_out_of_range_is_refused()
    {
        var d = await Start();
        var z3 = await Zone(d.F, "Three away", 3, 0);
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z3 }, Array.Empty<string>()), Conflict);
        Assert.Equal("range", r.Str("reason"));
    }

    [Fact]
    public async Task Refusals_spend_nothing_and_mark_nothing()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var z2 = await Zone(d.F, "Far", 2, 0);
        var z3 = await Zone(d.F, "Farther", 3, 0);
        var before = Chakra(await Session(d.F), d.Attacker);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z1, z2, z3 }, Array.Empty<string>()), Conflict);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z3 }, Array.Empty<string>()), Conflict);
        var s = await Session(d.F);
        Assert.Equal(before, Chakra(s, d.Attacker));
        Assert.Equal(0, Marks(ZoneOf(s, z1)) + Marks(ZoneOf(s, z2)) + Marks(ZoneOf(s, z3)));
    }

    [Fact]
    public async Task Refusals_spend_nothing_when_a_zone_refuses_for_a_missed_target()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var v1 = await AddAt(d.F, z1);
        var extra = await AddAt(d.F, z1);
        var before = Chakra(await Session(d.F), d.Attacker);
        // Not Selective: leaving out 'extra' is refused without Force
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 1, new[] { z1 }, new[] { v1 }), Conflict);
        Assert.Equal("target", r.Str("reason"));
        var s = await Session(d.F);
        Assert.Equal(before, Chakra(s, d.Attacker));
        Assert.Equal(0, Marks(ZoneOf(s, z1)));
        Assert.NotNull(extra);
    }

    [Fact]
    public async Task The_user_and_melee_partners_are_spared_but_others_are_caught()
    {
        var d = await Start(excludeMelee: true);
        // The user and 'partner' share the origin zone and are in melee; the
        // victim is in the next zone. Both zones are picked.
        var z1 = await Zone(d.F, "East", 1, 0);
        var partner = await AddAt(d.F, d.Origin);
        var victim = await AddAt(d.F, z1);
        await d.F.Http.Post($"{d.F.Url}/melee", new { entityIdA = d.Attacker, entityIdB = partner });

        // Dropping the partner from the targets is fine: Excludes user + melee spares it
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack",
            Body(d.Jutsu, 2, new[] { d.Origin, z1 }, new[] { victim }), OK);

        // Catching the partner anyway is refused
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack",
            Body(d.Jutsu, 2, new[] { d.Origin, z1 }, new[] { victim, partner }), Conflict);
        Assert.Equal("target", r.Str("reason"));
    }

    [Fact]
    public async Task A_miss_still_marks_the_zone()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var v1 = await AddAt(d.F, z1);
        // A miss on the one target: the zone is still marked
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack",
            Body(d.Jutsu, 2, new[] { z1 }, new[] { v1 }, force: true, defence: new { kind = "skill", name = "Athletics" }, modifier: 100), OK);
        Assert.NotNull(r);
        Assert.Equal(1, Marks(ZoneOf(await Session(d.F), z1)));
    }

    [Fact]
    public async Task Marks_go_on_with_nobody_in_the_zones()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 1, new[] { z1 }, Array.Empty<string>()), OK);
        Assert.Equal(1, Marks(ZoneOf(await Session(d.F), z1)));
    }

    [Fact]
    public async Task Border_is_capped_at_4_and_a_later_use_never_lowers_it()
    {
        var d = await Start();
        var zones = new List<string>();
        for (int i = 1; i <= 5; i++) zones.Add(await Zone(d.F, $"Z{i}", i, 0));
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 5, zones, Array.Empty<string>()), OK);
        var s = await Session(d.F);
        foreach (var z in zones) Assert.Equal(4, ZoneOf(s, z)["borderAtLeast"]!.GetValue<int>());

        await _c.Post($"{d.F.Url}/end-round");
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 1, new[] { zones[0] }, Array.Empty<string>()), OK);
        s = await Session(d.F);
        Assert.Equal(4, ZoneOf(s, zones[0])["borderAtLeast"]!.GetValue<int>());
    }

    [Fact]
    public async Task Aspect_and_border_stay_for_the_rest_of_the_fight()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z1 }, Array.Empty<string>()), OK);
        for (int i = 0; i < 3; i++) await _c.Post($"{d.F.Url}/end-round");
        var z = ZoneOf(await Session(d.F), z1);
        Assert.Equal(1, Marks(z));
        Assert.Equal(2, z["borderAtLeast"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_second_use_keeps_the_first_zones_and_one_aspect_per_zone()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var z2 = await Zone(d.F, "Far", 2, 0);
        var z3 = await Zone(d.F, "Farther", 3, 0);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z1, z2 }, Array.Empty<string>()), OK);
        await _c.Post($"{d.F.Url}/end-round");
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z2, z3 }, Array.Empty<string>()), OK);
        var s = await Session(d.F);
        Assert.Equal(1, Marks(ZoneOf(s, z1)));
        Assert.Equal(1, Marks(ZoneOf(s, z2)));
        Assert.Equal(1, Marks(ZoneOf(s, z3)));
    }

    [Fact]
    public async Task The_jutsu_cannot_be_cast_on_its_own()
    {
        var d = await Start();
        var r = await d.F.Cast(d.Attacker, d.Jutsu, Conflict);
        Assert.Equal("ability", r.Str("reason"));
    }

    [Fact]
    public async Task The_single_target_attack_refuses_it()
    {
        var d = await Start();
        var r = await _c.Post($"{d.F.Url}/entities/{d.Attacker}/attack",
            new { ability = new { kind = "jutsu", jutsuId = d.Jutsu }, effect = 1, targetEntityId = d.Attacker }, Conflict);
        Assert.Equal("ability", r.Str("reason"));
    }

    [Fact]
    public async Task An_ordinary_area_attack_still_needs_a_target()
    {
        var plain = await Make.Jutsu(_c, new { }, "Attack", "Earth", cp: new[] { 1, 2 }, tags: new[] { "atk:Area", "range:Zone" });
        var ch = await Ninja();
        await _c.Post($"/api/characters/{ch}/jutsu", new { jutsuId = plain, level = 30 }, Created);
        var f = await Make.Combat(_c);
        var attacker = await f.Add(ch);
        await _c.Post($"{f.Url}/start");
        var r = await _c.Post($"{f.Url}/entities/{attacker}/area-attack",
            new { ability = new { kind = "jutsu", jutsuId = plain }, effect = 1, targets = Array.Empty<object>() }, Conflict);
        Assert.Equal("target", r.Str("reason"));
    }

    [Fact]
    public async Task CP_is_charged_once_for_the_whole_attack()
    {
        var d = await Start();
        var z1 = await Zone(d.F, "East", 1, 0);
        var z2 = await Zone(d.F, "Far", 2, 0);
        var v1 = await AddAt(d.F, z1);
        var v2 = await AddAt(d.F, z2);
        var before = Chakra(await Session(d.F), d.Attacker);
        await _c.Post($"{d.F.Url}/entities/{d.Attacker}/area-attack", Body(d.Jutsu, 2, new[] { z1, z2 }, new[] { v1, v2 }), OK);
        // Effect 2 costs 2 CP (cp list 1..5)
        Assert.Equal(before - 2, Chakra(await Session(d.F), d.Attacker));
    }
}
