// Armour (rules.md "Armor"; items.md): worn armour items, what each stops,
// and the −3 per point mobility cost on the gross physical skills. The unit
// tests read ArmorAgainst / ArmourPenalty directly; the API tests cover the
// registry, what a sheet wears, restore, and what a fight picks up. Dice are
// not asserted on: the penalty is an itemised term, so it is checked as one.

using System.Net;
using System.Text.Json.Nodes;
using FatedToDie.Combat;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

// ── Rules, no server ────────────────────────────────────────────────────────

public sealed class ArmourRulesTests
{
    private static CombatEntity Unit(params ActiveArmor[] armors) => new()
    {
        Id = "u", CharacterId = "c", Name = "Unit", Armors = armors.ToList(),
        PhysicalStress = new StressTrack { BoxCount = 2, Filled = new bool[2] },
        MentalStress = new StressTrack { BoxCount = 2, Filled = new bool[2] },
    };

    private static ActiveArmor Armour(string name, int rating, string stops = "Physical", int? itemId = null, bool ablative = false) => new()
    {
        Id = Guid.NewGuid().ToString("N"), SourceName = name, Rating = rating, ItemId = itemId, Ablative = ablative,
        Energy = stops != "Physical", StopsPhysical = stops != "Energy",
    };

    private static AbilityProfile Skill(string name) => new() { Kind = "skill", Name = name };
    private static AbilityProfile Stunt(string levelSkill) => new() { Kind = "jutsu", Name = "Stunt action", LevelSkill = levelSkill };

    [Fact]
    public void Physical_armour_stops_physical_but_not_energy()
    {
        var u = Unit(Armour("Vest", 2, itemId: 1));
        Assert.Equal(2, u.ArmorAgainst(energy: false, piercing: false).Rating);
        Assert.Equal(0, u.ArmorAgainst(energy: true, piercing: false).Rating);
    }

    [Fact]
    public void Energy_only_armour_stops_energy_but_not_physical()
    {
        var u = Unit(Armour("Ward", 2, "Energy", itemId: 1));
        Assert.Equal(0, u.ArmorAgainst(energy: false, piercing: false).Rating);
        Assert.Equal(2, u.ArmorAgainst(energy: true, piercing: false).Rating);
    }

    [Fact]
    public void Both_stops_physical_and_energy()
    {
        var u = Unit(Armour("Suit", 2, "Both", itemId: 1));
        Assert.Equal(2, u.ArmorAgainst(energy: false, piercing: false).Rating);
        Assert.Equal(2, u.ArmorAgainst(energy: true, piercing: false).Rating);
    }

    [Fact]
    public void The_highest_that_stops_the_attack_counts_and_ratings_never_add()
    {
        var u = Unit(Armour("Jutsu", 1), Armour("Vest", 3, itemId: 1), Armour("Ward", 9, "Energy", itemId: 2));
        var (armor, rating) = u.ArmorAgainst(energy: false, piercing: false);
        Assert.Equal(("Vest", 3), (armor!.SourceName, rating));
        // Energy: only the energy-only ward counts (9), halved by piercing
        Assert.Equal(9, u.ArmorAgainst(energy: true, piercing: false).Rating);
        Assert.Equal(4, u.ArmorAgainst(energy: true, piercing: true).Rating);
    }

    [Fact]
    public void Armour_piercing_halves_the_rating_rounded_down()
    {
        var u = Unit(Armour("Vest", 3, itemId: 1));
        Assert.Equal(1, u.ArmorAgainst(energy: false, piercing: true).Rating);
    }

    [Fact]
    public void Only_worn_items_cost_mobility_and_the_highest_counts()
    {
        var u = Unit(Armour("Vest", 2, itemId: 1), Armour("Plate", 1, itemId: 2), Armour("Jutsu", 4));
        var term = u.ArmourPenalty(Skill("Athletics"));
        Assert.NotNull(term);
        Assert.Equal(-6, term!.Value); // −3 × the highest worn rating, not the sum, and not the jutsu's 4
        Assert.Contains("Vest", term.Label);
    }

    [Fact]
    public void Jutsu_armour_alone_costs_no_mobility()
    {
        Assert.Null(Unit(Armour("Jutsu", 4)).ArmourPenalty(Skill("Taijutsu")));
    }

    [Theory]
    [InlineData("Athletics")]
    [InlineData("Taijutsu")]
    [InlineData("Melee Weapons")]
    [InlineData("Ranged Weapons")]
    public void The_four_physical_skills_pay_the_penalty(string skill) =>
        Assert.Equal(-6, Unit(Armour("Vest", 2, itemId: 1)).ArmourPenalty(Skill(skill))!.Value);

    [Fact]
    public void Other_skills_do_not_pay_it()
    {
        var u = Unit(Armour("Vest", 2, itemId: 1));
        Assert.Null(u.ArmourPenalty(Skill("Alertness")));
        Assert.Null(u.ArmourPenalty(Skill("Resolve")));
    }

    [Fact]
    public void A_stunt_action_pays_when_its_level_follows_a_physical_skill()
    {
        var u = Unit(Armour("Vest", 1, itemId: 1));
        Assert.Equal(-3, u.ArmourPenalty(Stunt("Athletics"))!.Value);
        Assert.Null(u.ArmourPenalty(Stunt("Chakra Reserves")));
        Assert.Null(u.ArmourPenalty(new AbilityProfile { Kind = "jutsu", Name = "Ordinary jutsu" }));
    }
}

// ── API ─────────────────────────────────────────────────────────────────────

[Collection("api")]
public sealed class ArmourApiTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static object Body(string name, string category = "Armor", int rating = 2, string? stops = "Physical", bool ablative = false,
        bool melee = false, bool ranged = false, int weaponRating = 0) =>
        new { name, category, armorRating = rating, armorStops = stops, ablative, melee, ranged, weaponRating, range = 2 };

    private async Task<int> Armour(int rating = 2, string stops = "Physical", bool ablative = false) =>
        (await _c.Post("/api/items", Body(Unique("Armour"), rating: rating, stops: stops, ablative: ablative), Created)).Int("id");

    private async Task<int> Gear() => (await _c.Post("/api/items", new { name = Unique("Pack"), category = "Gear" }, Created)).Int("id");

    private static object Sheet(string name, object? inventory, bool npc = false) =>
        new { ownerId = TestApp.AliceId, name, isNpc = npc, skills = new Dictionary<string, int> { ["Taijutsu"] = 30, ["Athletics"] = 30 }, inventory };

    private async Task<string> Wearer(params (int Item, bool Worn)[] items) => (await _c.Post("/api/characters",
        Sheet(Unique("Wearer"), items.Select(i => new { itemId = i.Item, quantity = 1, worn = i.Worn }).ToArray()), Created)).Str("id");

    private async Task<JsonNode> Inventory(string id) => (await _c.Get($"/api/characters/{id}"))["inventory"]!;

    // ── Registry ────────────────────────────────────────────────────────────

    [Fact]
    public async Task Armour_fields_are_validated_and_cleared_on_other_categories()
    {
        await _c.Post("/api/items", Body(Unique("A"), stops: "Spaceship"), BadRequest);
        await _c.Post("/api/items", Body(Unique("A"), stops: null), BadRequest);
        foreach (var rating in new[] { -1, 101 })
            await _c.Post("/api/items", Body(Unique("A"), rating: rating), BadRequest);

        // Armour clears the weapon fields
        var armour = (await _c.Post("/api/items", Body(Unique("A"), melee: true, ranged: true, weaponRating: 3), Created));
        Assert.Equal((false, false, 0), (armour.Bool("melee"), armour.Bool("ranged"), armour.Int("weaponRating")));
        Assert.Equal(("Physical", 2), (armour.Str("armorStops"), armour.Int("armorRating")));

        // Anything else clears the armour fields
        var gear = await _c.Post("/api/items", new { name = Unique("G"), category = "Gear", armorRating = 3, armorStops = "Both", ablative = true }, Created);
        Assert.Equal((0, "Physical", false), (gear.Int("armorRating"), gear.Str("armorStops"), gear.Bool("ablative")));
    }

    // ── What a sheet carries ───────────────────────────────────────────────

    [Fact]
    public async Task Only_armour_can_be_worn_and_carrying_is_not_wearing()
    {
        var armour = await Armour();
        var pack = await Gear();
        var id = await Wearer((armour, true), (pack, true)); // the pack is asked to be worn, too
        var rows = (await Inventory(id)).AsArray();
        Assert.True(rows.Single(r => r!.Int("itemId") == armour)!.Bool("worn"));
        Assert.Null(rows.Single(r => r!.Int("itemId") == pack)!["worn"]); // left out, not false

        var carried = await Wearer((await Armour(), false));
        Assert.Null((await Inventory(carried))[0]!["worn"]); // carried only: stored as before
    }

    [Fact]
    public async Task Worn_armour_survives_a_version_restore()
    {
        var armour = await Armour();
        var id = await Wearer((armour, true));
        await _c.Post($"/api/characters/{id}/versions", new { message = "armoured" });
        var worn = (await _c.Get($"/api/characters/{id}/versions"))["versions"]!.AsArray()[0]!.Str("id");
        await _c.Put($"/api/characters/{id}", new { name = "Stripped", skills = new { }, inventory = new[] { new { itemId = armour, quantity = 1, worn = false } } });
        await _c.Post($"/api/characters/{id}/versions", new { message = "stripped" });
        Assert.Null((await Inventory(id))[0]!["worn"]);

        await _c.Post($"/api/characters/{id}/versions/{worn}/restore", new { });
        Assert.True((await Inventory(id))[0]!.Bool("worn"));
    }

    // ── Fights ──────────────────────────────────────────────────────────────

    /// <summary>An active fight: <paramref name="wearer"/> attacks an NPC in the same zone.</summary>
    private async Task<(Make.Fight Fight, string Attacker, string Target)> Duel(string wearer, bool npc = false)
    {
        var f = await Make.Combat(_c);
        var a = await f.Add(wearer);
        var t = (await _c.Post($"{f.Url}/entities/from-character",
            new { characterId = await Make.Character(_c, npc: true), zoneId = f.ZoneId })).Str("id");
        await _c.Post($"{f.Url}/start");
        return (f, a, t);
    }

    [Fact]
    public async Task Worn_armour_goes_into_the_fight_and_carried_armour_does_not()
    {
        var armour = await Armour(rating: 2);
        var worn = await Wearer((armour, true));
        var carried = await Wearer((armour, false));
        var duel = await Duel(worn);
        var armours = (await duel.Fight.Entity(duel.Attacker))["armors"]!.AsArray();
        Assert.Single(armours);
        Assert.Equal((armour, 2), (armours[0]!.Int("itemId"), armours[0]!.Int("rating")));

        var f = await Make.Combat(_c);
        var none = (await f.Add(carried));
        Assert.Empty((await f.Entity(none))["armors"]!.AsArray());
    }

    [Fact]
    public async Task Npc_copies_wear_their_armour_too()
    {
        var npc = (await _c.Post("/api/characters", Sheet(Unique("Guard"), new[] { new { itemId = await Armour(), quantity = 1, worn = true } }, npc: true), Created)).Str("id");
        var f = await Make.Combat(_c);
        var first = await f.Add(npc);
        Assert.Single((await f.Entity(first))["armors"]!.AsArray());
    }

    [Fact]
    public async Task A_worn_suit_costs_minus_three_per_point_on_the_attack_roll_and_is_itemised()
    {
        var armour = await Armour(rating: 2);
        var duel = await Duel(await Wearer((armour, true)));
        var result = await _c.Post($"{duel.Fight.Url}/entities/{duel.Attacker}/attack", new
        {
            ability = new { kind = "skill", name = "Taijutsu" }, targetEntityId = duel.Target, reflexive = true,
        }, OK);
        var roll = result["result"]!["attacker"]!;
        Assert.Equal(-6, roll.Int("modifier"));
        Assert.Contains("(armour 2)", roll.Str("breakdown"));
    }

    [Fact]
    public async Task A_sprint_pays_for_worn_armour()
    {
        var duel = await Duel(await Wearer((await Armour(rating: 2), true)));
        var e = await _c.Post($"{duel.Fight.Url}/entities/{duel.Attacker}/sprint", new { });
        Assert.Equal(-6, e["sprints"]!.AsArray().Last()!.Int("modifier"));
    }

    /// <summary>A stunt action rolled at Taijutsu's level pays; an ordinary jutsu doesn't.</summary>
    [Theory]
    [InlineData("Taijutsu", -6)]
    [InlineData(null, 0)]
    public async Task A_jutsu_pays_only_when_its_level_follows_a_physical_skill(string? levelSkill, int expected)
    {
        var jutsu = await Make.Jutsu(_c, new { levelSkill }, "Attack", cp: new[] { 0 }, tags: new[] { "atk:Melee" });
        var wearer = await Wearer((await Armour(rating: 2), true));
        await _c.Post($"/api/characters/{wearer}/jutsu", new { jutsuId = jutsu, level = 20 }, Created);
        var duel = await Duel(wearer);
        var r = await _c.Post($"{duel.Fight.Url}/entities/{duel.Attacker}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = duel.Target, effect = 1, force = true,
        });
        Assert.Equal(expected, r["result"]!["attacker"]!.Int("modifier"));
    }

    /// <summary>Hits a wearer in a new fight with a sure physical or fire
    /// attack; the stress its armour took off, and the fight.</summary>
    private async Task<(int Blocked, Make.Fight Fight, string Wearer)> Hit(string wearer, string element)
    {
        var jutsu = await Make.Jutsu(_c, null, "Attack", element, tags: new[] { "atk:Ranged", "range:2" });
        var attacker = await Make.Character(_c, new() { ["Taijutsu"] = 30, ["Alertness"] = 30, ["Chakra Reserves"] = 30 });
        await _c.Post($"/api/characters/{attacker}/jutsu", new { jutsuId = jutsu, level = 30 }, Created);
        var f = await Make.Combat(_c);
        var (a, t) = (await f.Add(attacker), await f.Add(wearer));
        await _c.Post($"{f.Url}/start");
        var r = await _c.Post($"{f.Url}/entities/{a}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = t, effect = 1, attackerModifier = 60, force = true,
        });
        return (r["result"]!.Int("armorBlocked"), f, t);
    }

    [Theory]
    [InlineData("Physical", "None", 2)]
    [InlineData("Physical", "Fire", 0)]
    [InlineData("Energy", "None", 0)]
    [InlineData("Energy", "Fire", 2)]
    [InlineData("Both", "Fire", 2)]
    public async Task In_a_fight_armour_stops_only_its_kind_of_attack(string stops, string element, int blocked) =>
        Assert.Equal(blocked, (await Hit(await Wearer((await Armour(2, stops), true)), element)).Blocked);

    [Fact]
    public async Task Ablative_armour_is_used_up_for_one_fight_only()
    {
        var wearer = await Wearer((await Armour(2, ablative: true), true));
        var hit = await Hit(wearer, "None");
        Assert.Equal(2, hit.Blocked);
        Assert.Empty((await hit.Fight.Entity(hit.Wearer))["armors"]!.AsArray()); // gone, and its penalty with it

        var next = await Make.Combat(_c);
        var again = await next.Entity(await next.Add(wearer));
        Assert.Equal(2, again["armors"]!.AsArray().Single()!.Int("rating"));
    }

    /// <summary>Version hashes are taken over this JSON, so a sheet from
    /// before armour must still be written exactly the same.</summary>
    [Fact]
    public void Unworn_items_are_stored_exactly_as_before_armour() =>
        Assert.Equal("""{"ItemId":3,"Name":"Kunai","Quantity":2,"Note":null}""",
            System.Text.Json.JsonSerializer.Serialize(new FatedToDie.Models.CharacterItem { ItemId = 3, Name = "Kunai", Quantity = 2 }));
}

internal static class ArmourJson
{
    /// <summary>A boolean field; a missing one reads as false.</summary>
    public static bool Bool(this JsonNode n, string key) => n[key]?.GetValue<bool>() ?? false;
}
