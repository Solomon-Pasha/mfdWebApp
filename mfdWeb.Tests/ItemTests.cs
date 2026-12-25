// Items tab and inventories: /api/items CRUD, what a sheet carries, and the
// weapon that Melee / Ranged Weapons attacks need (rules: Weapons and Ninja
// Hands; Range).

using System.Net;
using System.Text.Json.Nodes;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class ItemTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static object Body(string name, string category = "Weapon", bool melee = true, bool ranged = false, int rating = 2, int range = 2)
        => new { name, category, melee, ranged, weaponRating = rating, range };

    private async Task<int> Item(bool melee = true, bool ranged = false, int rating = 2, int range = 2)
        => (await _c.Post("/api/items", Body(Unique("Item"), melee: melee, ranged: ranged, rating: rating, range: range), Created)).Int("id");

    private async Task<int> Seeded(string name)
        => (await _c.Get("/api/items")).AsArray().Single(i => i!.Str("name") == name)!.Int("id");

    private static object Sheet(string name, object? inventory, Dictionary<string, int>? skills = null)
        => new { ownerId = TestApp.AliceId, name, skills = skills ?? new(), inventory };

    private async Task<string> Fighter(params int[] items) => (await _c.Post("/api/characters",
        Sheet(Unique("Fighter"), items.Select(i => new { itemId = i, quantity = 1 }).ToArray(),
            new() { ["Melee Weapons"] = 30, ["Ranged Weapons"] = 30, ["Taijutsu"] = 30 }), Created)).Str("id");

    // ── Registry ────────────────────────────────────────────────────────────

    [Fact]
    public async Task Create_read_update_delete()
    {
        var name = Unique("Item");
        var id = (await _c.Post("/api/items", Body(name, melee: true, ranged: true, rating: 3, range: 4), Created)).Int("id");
        var read = await _c.Get($"/api/items/{id}");
        Assert.Equal((3, 4), (read.Int("weaponRating"), read.Int("range")));

        // Not a weapon any more: the weapon fields are cleared
        await _c.Put($"/api/items/{id}", Body(name + " II", "Gear", melee: true, rating: 3));
        read = await _c.Get($"/api/items/{id}");
        Assert.Equal(name + " II", read.Str("name"));
        Assert.False((bool)read["melee"]!);
        Assert.Equal(0, read.Int("weaponRating"));

        await _c.Delete($"/api/items/{id}");
        await _c.Get($"/api/items/{id}", NotFound);
    }

    [Fact]
    public async Task Bad_items_are_refused()
    {
        var name = Unique("Item");
        await _c.Post("/api/items", Body(name), Created);
        Assert.Equal("name-taken", (await _c.Post("/api/items", Body(name), Conflict)).Str("reason"));
        Assert.Equal("weapon-use", (await _c.Post("/api/items", Body(Unique("I"), melee: false), Conflict)).Str("reason"));
        await _c.Post("/api/items", Body(" "), BadRequest);
        await _c.Post("/api/items", Body(Unique("I"), "Spaceship"), BadRequest);
        foreach (var rating in new[] { -1, 101, int.MaxValue })
            await _c.Post("/api/items", Body(Unique("I"), rating: rating), BadRequest);
        foreach (var range in new[] { -1, 21, int.MinValue })
            await _c.Post("/api/items", Body(Unique("I"), ranged: true, range: range), BadRequest);
    }

    [Fact]
    public async Task Seeded_weapons_can_be_edited_but_not_renamed_or_deleted()
    {
        var id = await Seeded("Kunai");
        Assert.Equal("canonical-item", (await _c.Delete($"/api/items/{id}", Conflict))!.Str("reason"));
        Assert.Equal("canonical-name", (await _c.Put($"/api/items/{id}", Body(Unique("I")), Conflict)).Str("reason"));
        await _c.Put($"/api/items/{id}", Body("Kunai", melee: true, ranged: true, rating: 1, range: 2));
    }

    [Fact]
    public async Task Others_see_it_only_once_granted()
    {
        var id = await Item();
        await app.Bob.Get($"/api/items/{id}", NotFound);
        await _c.Post($"/api/items/{id}/access", new { playerId = TestApp.BobId });
        await app.Bob.Get($"/api/items/{id}");
        await _c.Delete($"/api/items/{id}/access/{TestApp.BobId}");
        await app.Bob.Get($"/api/items/{id}", NotFound);
        await app.Anonymous.Get("/api/items", Unauthorized);
    }

    // ── Inventories ─────────────────────────────────────────────────────────

    [Fact]
    public async Task Inventory_is_saved_kept_replaced_and_emptied()
    {
        var item = await Item();
        var name = Unique("Ninja");
        var id = (await _c.Post("/api/characters", Sheet(name, new[] { new { itemId = item, quantity = 12, note = " belt " } }), Created)).Str("id");
        async Task<JsonNode?> Inventory() => (await _c.Get($"/api/characters/{id}"))["inventory"];

        var row = Assert.Single((await Inventory())!.AsArray())!;
        Assert.Equal((12, "belt"), (row.Int("quantity"), row.Str("note")));
        Assert.Equal("item-in-use", (await _c.Delete($"/api/items/{item}", Conflict))!.Str("reason"));

        await _c.Put($"/api/characters/{id}", new { name, skills = new { } }); // not sent: unchanged
        Assert.Single((await Inventory())!.AsArray());

        await _c.Put($"/api/characters/{id}", new { name, skills = new { }, inventory = Array.Empty<object>() });
        Assert.Null(await Inventory());
        await _c.Delete($"/api/items/{item}");
    }

    [Fact]
    public async Task Bad_inventories_are_refused()
    {
        var item = await Item();
        foreach (var q in new[] { 0, -1, 10_000 })
            await _c.Post("/api/characters", Sheet(Unique("N"), new[] { new { itemId = item, quantity = q } }), BadRequest);
        await _c.Post("/api/characters", Sheet(Unique("N"), new[] { new { itemId = int.MaxValue, quantity = 1 } }), BadRequest);
        await _c.Post("/api/characters", Sheet(Unique("N"), new[] { new { itemId = item }, new { itemId = item } }), BadRequest);
    }

    [Fact]
    public async Task Restoring_a_version_brings_its_inventory_back()
    {
        var item = await Item();
        var id = await Fighter(item);
        await _c.Post($"/api/characters/{id}/versions", new { message = "armed" });
        var armed = (await _c.Get($"/api/characters/{id}/versions"))["versions"]!.AsArray()[0]!.Str("id");
        await _c.Put($"/api/characters/{id}", new { name = "Unarmed", skills = new { }, inventory = Array.Empty<object>() });
        await _c.Post($"/api/characters/{id}/versions", new { message = "unarmed" });
        Assert.Null((await _c.Get($"/api/characters/{id}"))["inventory"]);

        await _c.Post($"/api/characters/{id}/versions/{armed}/restore", new { });
        Assert.Equal(item, (await _c.Get($"/api/characters/{id}"))["inventory"]![0]!.Int("itemId"));
    }

    // ── Combat ──────────────────────────────────────────────────────────────

    /// <summary>An active fight with the target <paramref name="zones"/> away.</summary>
    private async Task<(Make.Fight Fight, string Attacker, string Target)> Duel(string attacker, int zones = 0)
    {
        var f = await Make.Combat(_c);
        var a = await f.Add(attacker);
        var zone = f.ZoneId;
        for (int x = 1; x <= zones; x++)
            zone = (await _c.Post($"{f.Url}/zones", new { label = $"Z{x}", x, y = 0 })).Str("id");
        var t = (await _c.Post($"{f.Url}/entities/from-character",
            new { characterId = await Make.Character(_c, npc: true), zoneId = zone })).Str("id");
        await _c.Post($"{f.Url}/start");
        return (f, a, t);
    }

    private Task<JsonNode> Attack((Make.Fight Fight, string Attacker, string Target) d, string skill, HttpStatusCode expected = OK,
        int? itemId = null, bool maneuver = false, bool force = false) =>
        _c.Post($"{d.Fight.Url}/entities/{d.Attacker}/attack", new
        {
            ability = new { kind = "skill", name = skill }, targetEntityId = d.Target,
            itemId, maneuver, force, reflexive = true,
        }, expected);

    [Theory]
    [InlineData("Melee Weapons")]
    [InlineData("Ranged Weapons")]
    public async Task Weapon_skills_cannot_attack_unarmed(string skill)
    {
        var duel = await Duel(await Fighter());
        Assert.Equal("weapon", (await Attack(duel, skill, Conflict)).Str("reason"));
        // Refused before the action was spent; maneuvers and GM Force are fine
        Assert.Equal(1, (await duel.Fight.Entity(duel.Attacker))["actionsLeft"]!.Int("standard"));
        await Attack(duel, skill, maneuver: true);
        await Attack(await Duel(await Fighter()), skill, force: true);
    }

    [Fact]
    public async Task Taijutsu_needs_no_weapon() => await Attack(await Duel(await Fighter()), "Taijutsu");

    [Fact]
    public async Task A_weapon_only_works_with_its_own_skill()
    {
        var sword = await Seeded("Sword");
        var duel = await Duel(await Fighter(sword));
        Assert.Equal("weapon", (await Attack(duel, "Ranged Weapons", Conflict)).Str("reason"));
        Assert.Equal("weapon", (await Attack(duel, "Melee Weapons", Conflict, itemId: await Item())).Str("reason")); // not carried
        var r = (await Attack(duel, "Melee Weapons", itemId: sword))["result"]!;
        Assert.Equal((2, "Sword"), (r.Int("weapon"), r.Str("weaponName")));
        Assert.Contains("Melee Weapons (Sword)", r.Str("summary"));
    }

    [Fact]
    public async Task Rating_and_range_come_from_the_chosen_weapon()
    {
        int heavy = await Item(melee: false, ranged: true, rating: 5, range: 1), bow = await Item(melee: false, ranged: true, rating: 1, range: 3);
        var fighter = await Fighter(heavy, bow);
        var duel = await Duel(fighter, zones: 3);
        var p = await duel.Fight.SkillProfile(duel.Attacker, "Ranged Weapons");
        Assert.Equal((5, 3, 2), (p.Int("weapon"), p.Int("range"), p["weapons"]!.AsArray().Count));

        Assert.Equal("range", (await Attack(duel, "Ranged Weapons", Conflict, itemId: heavy)).Str("reason"));
        Assert.Equal(1, (await Attack(duel, "Ranged Weapons"))["result"]!.Int("weapon")); // the one that reaches
        Assert.Equal(5, (await Attack(await Duel(fighter), "Ranged Weapons"))["result"]!.Int("weapon")); // the best
    }
}
