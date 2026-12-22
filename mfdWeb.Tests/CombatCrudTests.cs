// Combat tab: sessions, zones, borders, units, aspects and melee pairs.

using System.Net;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class CombatCrudTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static object Unit(int boxes = 3, string? zoneId = null) => new
    {
        name = "Bandit", characterId = "none", physicalStressBoxes = boxes, mentalStressBoxes = 3, zoneId,
    };

    [Fact]
    public async Task Session_create_read_delete()
    {
        var f = await Make.Combat(_c);
        Assert.Equal("Setup", (await _c.Get(f.Url)).Str("phase"));
        Assert.Contains((await _c.Get("/api/combat")).AsArray(), s => s!.Str("id") == f.Id);
        await _c.Delete(f.Url);
        await _c.Get(f.Url, NotFound);
        await _c.Delete(f.Url, NotFound);
        await _c.Post("/api/combat", new { name = " " }, BadRequest);
        await app.Anonymous.Get("/api/combat", Unauthorized);
    }

    [Fact]
    public async Task Zone_create_update_delete_and_mirrored_border()
    {
        var f = await Make.Combat(_c);
        var east = (await _c.Post($"{f.Url}/zones", new { label = "East", x = 1, y = 0 })).Str("id");
        await _c.Put($"{f.Url}/zones/{east}", new { label = "River", x = 1, y = 0 });
        var r = await _c.Put($"{f.Url}/zones/{f.ZoneId}/border", new { direction = "E", value = 20 });
        Assert.Equal(20, r["zone"]!.Int("borderEast"));
        Assert.Equal(20, r["neighbour"]!.Int("borderWest"));
        await _c.Delete($"{f.Url}/zones/{east}");
        Assert.Single((await _c.Get(f.Url))["zones"]!.AsArray());
        await _c.Post($"{f.Url}/zones", new { label = "" }, BadRequest);
    }

    [Theory]
    [InlineData("N", -1, OK)]
    [InlineData("N", -2, BadRequest)]
    [InlineData("N", 21, BadRequest)]
    [InlineData("Q", 1, BadRequest)]
    [InlineData("", 1, BadRequest)]
    public async Task Border_limits(string direction, int value, HttpStatusCode expected)
    {
        var f = await Make.Combat(_c);
        await _c.Put($"{f.Url}/zones/{f.ZoneId}/border", new { direction, value }, expected);
    }

    [Fact]
    public async Task Sixteen_units_fit_in_a_zone_and_the_seventeenth_does_not()
    {
        var f = await Make.Combat(_c);
        var npc = await Make.Character(_c, npc: true);
        string last = "";
        for (int i = 0; i < 16; i++) last = await f.Add(npc);
        await _c.Post($"{f.Url}/entities/from-character", new { characterId = npc, zoneId = f.ZoneId }, Conflict);
        await _c.Delete($"{f.Url}/zones/{f.ZoneId}", Conflict); // not empty
        await _c.Delete($"{f.Url}/entities/{last}");
        await f.Add(npc);
    }

    [Fact]
    public async Task A_player_character_joins_only_once()
    {
        var f = await Make.Combat(_c);
        var pc = await Make.Character(_c);
        await f.Add(pc);
        await _c.Post($"{f.Url}/entities/from-character", new { characterId = pc, zoneId = f.ZoneId }, Conflict);
    }

    [Fact]
    public async Task Unit_create_and_delete_with_zero_boxes()
    {
        var f = await Make.Combat(_c);
        var id = (await _c.Post($"{f.Url}/entities", Unit(0, f.ZoneId))).Str("id");
        await _c.Delete($"{f.Url}/entities/{id}");
        await _c.Delete($"{f.Url}/entities/{id}", NotFound);
    }

    [Fact]
    public async Task Negative_stress_boxes_are_a_400_not_a_crash()
    {
        var f = await Make.Combat(_c);
        await _c.Post($"{f.Url}/entities", Unit(-1), BadRequest);
        await _c.Post($"{f.Url}/entities", Unit(int.MaxValue), BadRequest);
    }

    [Fact]
    public async Task Aspects_on_scene_zone_and_unit_create_tag_delete()
    {
        var f = await Make.Combat(_c);
        var unit = await f.Add(await Make.Character(_c));
        var body = new { text = "On Fire", tags = new Dictionary<string, int> { [unit] = 1 } };
        foreach (var url in new[] { $"{f.Url}/aspects/scene", $"{f.Url}/zones/{f.ZoneId}/aspects", $"{f.Url}/entities/{unit}/aspects" })
        {
            var id = (await _c.Post(url, body)).Str("id");
            await _c.Send(HttpMethod.Patch, $"{f.Url}/aspects/{id}/tag", new { characterId = unit }, OK);
            await _c.Send(HttpMethod.Patch, $"{f.Url}/aspects/{id}/tag", new { characterId = unit }, Conflict); // used up
            await _c.Delete($"{url}/{id}");
            await _c.Delete($"{url}/{id}", NotFound);
        }
    }

    [Fact]
    public async Task Melee_pair_create_and_delete()
    {
        var f = await Make.Combat(_c);
        var a = await f.Add(await Make.Character(_c));
        var b = await f.Add(await Make.Character(_c));
        var pair = new { entityIdA = a, entityIdB = b };
        await _c.Post($"{f.Url}/melee", pair);
        await _c.Post($"{f.Url}/melee", new { entityIdA = b, entityIdB = a }, Conflict);
        await _c.Post($"{f.Url}/melee", new { entityIdA = a, entityIdB = a }, BadRequest);
        await _c.Delete($"{f.Url}/melee", NoContent, pair);
        await _c.Delete($"{f.Url}/melee", NotFound, pair);
    }

    [Fact]
    public async Task Start_and_end()
    {
        var f = await Make.Combat(_c);
        await _c.Post($"{f.Url}/start", null, BadRequest); // nobody there
        await f.Add(await Make.Character(_c));
        await _c.Post($"{f.Url}/start");
        await _c.Post($"{f.Url}/start", null, BadRequest);
        await _c.Post($"{f.Url}/end-round");
        Assert.Equal("Ended", (await _c.Post($"{f.Url}/end")).Str("phase"));
    }
}
