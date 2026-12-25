// Handseals and the handsealless advantage, and Substitution (rules.md:
// Weapons and Ninja Hands; Handseals, Sealless Techniques; known-jutsu.md
// "Substitution"). A unit holding a melee weapon can't use a jutsu that needs
// handseals; a handsealless jutsu or a stunt action can. Dice are ±3 each, so
// the border checks are set up to pass or fail whatever the dice say.

using System.Net;
using System.Text.Json.Nodes;
using FatedToDie.Combat;
using FatedToDie.Common;
using FatedToDie.Data;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

// ── Rules, no server ────────────────────────────────────────────────────────

public sealed class HandsealRulesTests
{
    [Fact]
    public void The_preset_key_and_older_labels_both_count_as_handsealless()
    {
        static JutsuAdvantages Adv(CombatProfiles.FeatureRow row) => JutsuAdvantages.From(new[] { row });
        Assert.True(Adv(new() { Key = "Advantage", Preset = "sealless", Label = "Handsealless" }).Handsealless);
        Assert.True(Adv(new() { Key = "Advantage", Label = "Sealless (QM discretion)" }).Handsealless);
        Assert.True(Adv(new() { Key = "Advantage", Label = "Handsealless" }).Handsealless);
        Assert.False(Adv(new() { Key = "Advantage", Label = "Reflexive Casting" }).Handsealless);
        // A disadvantage isn't the advantage
        Assert.False(Adv(new() { Key = "Disadvantage", Label = "Sealless" }).Handsealless);
    }

    [Fact]
    public void Stunt_actions_never_need_handseals_and_other_jutsu_do()
    {
        var plain = new JutsuEntity { Name = "Plain", Type = JutsuType.Attack, CpPerLevelJson = "[]", TagsJson = "[]" };
        var stunt = new JutsuEntity { Name = "Stunt", Type = JutsuType.Utility, CpPerLevelJson = "[]", TagsJson = "[\"stunt:Action\"]" };
        Assert.True(CombatProfiles.ForJutsu(plain, 1).NeedsHandseals);
        Assert.False(CombatProfiles.ForJutsu(stunt, 1).NeedsHandseals);
    }
}

// ── API ─────────────────────────────────────────────────────────────────────

[Collection("api")]
public sealed class HandsealTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private async Task<int> Named(string name) =>
        (await _c.Get("/api/items")).AsArray().Single(i => i!.Str("name") == name)!.Int("id");

    /// <summary>A character with the physical skills and chakra, carrying the given items.</summary>
    private async Task<string> Fighter(params int[] items) => (await _c.Post("/api/characters", new
    {
        ownerId = TestApp.AliceId, name = Unique("Fighter"), isNpc = false,
        skills = new Dictionary<string, int>
        {
            ["Taijutsu"] = 30, ["Melee Weapons"] = 30, ["Ranged Weapons"] = 30, ["Athletics"] = 30, ["Chakra Reserves"] = 50,
        },
        inventory = items.Select(i => new { itemId = i, quantity = 1 }).ToArray(),
    }, Created)).Str("id");

    /// <summary>A jutsu that needs handseals: effects only, no handsealless advantage.</summary>
    private async Task<int> Handseal(string character)
    {
        var jutsu = await Make.Jutsu(_c, new { effects = new { buffs = new[] { Make.Buff("Taijutsu", 1) } } });
        await Learn(character, jutsu, 1);
        return jutsu;
    }

    private async Task<int> Substitution() =>
        (await _c.Get("/api/jutsu")).AsArray().Single(j => j!.Str("name") == "Substitution")!.Int("id");

    private async Task Learn(string character, int jutsu, int level) =>
        await _c.Post($"/api/characters/{character}/jutsu", new { jutsuId = jutsu, level }, Created);

    /// <summary>A started fight. The attacker and an NPC share the first zone;
    /// <see cref="Far"/> is an empty zone to the east.</summary>
    private sealed record Duel(Make.Fight Fight, string Attacker, string Target, string Far)
    {
        public string Url => Fight.Url;
    }

    private async Task<Duel> Start(string attacker, bool attackerFirst = true)
    {
        var f = await Make.Combat(_c);
        var far = (await _c.Post($"{f.Url}/zones", new { label = "East", x = 1, y = 0 })).Str("id");
        var npc = await Make.Character(_c, npc: true);
        string a = "", t = "";
        if (attackerFirst)
        {
            a = await f.Add(attacker);
            t = await f.Add(npc);
        }
        else
        {
            t = await f.Add(npc);
            a = await f.Add(attacker);
        }
        await _c.Post($"{f.Url}/start");
        return new Duel(f, a, t, far);
    }

    private Task<JsonNode> Melee(Duel d, string skill, int? itemId = null, bool maneuver = false, HttpStatusCode s = OK) =>
        _c.Post($"{d.Url}/entities/{d.Attacker}/attack", new
        {
            ability = new { kind = "skill", name = skill }, targetEntityId = d.Target, itemId, maneuver, reflexive = true,
        }, s);

    private Task<JsonNode> Cast(Duel d, string caster, int jutsu, string? destination = null, HttpStatusCode s = OK, bool force = false) =>
        _c.Post($"{d.Url}/entities/{caster}/cast", new
        {
            jutsuId = jutsu, targetEntityId = caster, effect = 1, reflexive = true, force, destinationZoneId = destination,
        }, s);

    private async Task<JsonNode> Ent(Duel d, string id) => await d.Fight.Entity(id);

    /// <summary>Next turns until it's <paramref name="unit"/>'s turn in round
    /// <paramref name="round"/> or later.</summary>
    private async Task UntilTurnOf(Duel d, string unit, int round)
    {
        for (int i = 0; i < 12; i++)
        {
            var s = await _c.Get(d.Url);
            if (s.Int("round") >= round && s.Str("currentEntityId") == unit) return;
            await _c.Post($"{d.Url}/next-turn", null);
        }
        throw new Xunit.Sdk.XunitException($"never reached {unit}'s turn in round {round}");
    }

    private static string? ZoneOf(JsonNode session, string entity) =>
        session["zones"]!.AsArray().FirstOrDefault(z => z!["entityIds"]!.AsArray().Any(x => x!.GetValue<string>() == entity))?.Str("id");

    // ── Holding ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_melee_attack_puts_the_weapon_in_hand_and_throwing_it_empties_the_hand()
    {
        var kunai = await Named("Kunai");
        var d = await Start(await Fighter(kunai));
        Assert.Null((await Ent(d, d.Attacker))["held"]);

        await Melee(d, "Melee Weapons", kunai);
        Assert.Equal("Kunai", (await Ent(d, d.Attacker))["held"]!.Str("name"));

        // Throwing the held kunai empties the hand (a new round, for the Standard action)
        await UntilTurnOf(d, d.Attacker, 2);
        await _c.Post($"{d.Url}/entities/{d.Attacker}/attack", new
        {
            ability = new { kind = "skill", name = "Ranged Weapons" }, targetEntityId = d.Target, itemId = kunai, reflexive = true,
        });
        Assert.Null((await Ent(d, d.Attacker))["held"]);
    }

    [Fact]
    public async Task A_sword_fills_the_hand_too()
    {
        var sword = await Named("Sword");
        var d = await Start(await Fighter(sword));
        await Melee(d, "Melee Weapons", sword);
        Assert.Equal("Sword", (await Ent(d, d.Attacker))["held"]!.Str("name"));
    }

    [Fact]
    public async Task Taijutsu_and_maneuvers_leave_the_hand_alone()
    {
        var kunai = await Named("Kunai");
        var d = await Start(await Fighter(kunai));
        await Melee(d, "Taijutsu");
        Assert.Null((await Ent(d, d.Attacker))["held"]);
        await UntilTurnOf(d, d.Attacker, 2);
        await Melee(d, "Melee Weapons", kunai, maneuver: true);
        Assert.Null((await Ent(d, d.Attacker))["held"]);
    }

    [Fact]
    public async Task A_held_weapon_blocks_a_handseal_jutsu_and_nothing_is_spent()
    {
        var kunai = await Named("Kunai");
        var character = await Fighter(kunai);
        var d = await Start(character);
        await Melee(d, "Melee Weapons", kunai);
        var jutsu = await Handseal(character);
        var before = await Ent(d, d.Attacker);
        var refusal = await Cast(d, d.Attacker, jutsu, s: Conflict);
        Assert.Equal("handseals", refusal.Str("reason"));
        Assert.Contains("Kunai", refusal.Str("message"));
        var after = await Ent(d, d.Attacker);
        Assert.Equal(before["chakraCurrent"]!.GetValue<int>(), after["chakraCurrent"]!.GetValue<int>());
        Assert.Equal(before["actionsLeft"]!.ToJsonString(), after["actionsLeft"]!.ToJsonString());
    }

    [Fact]
    public async Task Gm_force_skips_the_handseal_check()
    {
        var kunai = await Named("Kunai");
        var character = await Fighter(kunai);
        var d = await Start(character);
        await Melee(d, "Melee Weapons", kunai);
        await UntilTurnOf(d, d.Attacker, 2); // a Standard action to spend
        await Cast(d, d.Attacker, await Handseal(character), force: true);
    }

    [Fact]
    public async Task Drop_is_free_off_turn_and_the_kunai_is_still_carried()
    {
        var kunai = await Named("Kunai");
        var character = await Fighter(kunai);
        var d = await Start(character);
        await Melee(d, "Melee Weapons", kunai);
        await UntilTurnOf(d, d.Target, 1); // the NPC's turn: the attacker is off turn
        var dropped = await _c.Post($"{d.Url}/entities/{d.Attacker}/drop", null);
        Assert.Null(dropped["held"]);
        Assert.Contains("drops Kunai", (await _c.Get(d.Url))["log"]!.ToJsonString());
        Assert.Equal(kunai, (await _c.Get($"/api/characters/{character}"))["inventory"]![0]!.Int("itemId"));
        await _c.Post($"{d.Url}/entities/{d.Attacker}/drop", null, Conflict); // nothing left to drop
    }

    [Fact]
    public async Task After_a_drop_a_handseal_jutsu_casts_again()
    {
        var kunai = await Named("Kunai");
        var character = await Fighter(kunai);
        var d = await Start(character);
        await Melee(d, "Melee Weapons", kunai);
        await _c.Post($"{d.Url}/entities/{d.Attacker}/drop", null);
        await UntilTurnOf(d, d.Attacker, 2); // a new round refills the Standard action
        await Cast(d, d.Attacker, await Handseal(character));
    }

    [Fact]
    public async Task A_new_fight_starts_with_empty_hands()
    {
        var kunai = await Named("Kunai");
        var character = await Fighter(kunai);
        var first = await Start(character);
        await Melee(first, "Melee Weapons", kunai);
        Assert.NotNull((await Ent(first, first.Attacker))["held"]);
        var second = await Start(character);
        Assert.Null((await Ent(second, second.Attacker))["held"]);
    }

    [Fact]
    public async Task Substitution_works_while_holding_a_weapon()
    {
        var kunai = await Named("Kunai");
        var character = await Fighter(kunai);
        var d = await Start(character);
        await Melee(d, "Melee Weapons", kunai);
        var sub = await Substitution();
        await Learn(character, sub, 1);
        await Cast(d, d.Attacker, sub, destination: d.Far);
        Assert.Equal(d.Far, ZoneOf(await _c.Get(d.Url), d.Attacker));
    }

    // ── Every other path that casts a jutsu ─────────────────────────────────

    private void Hold(Duel d, string unit) =>
        app.Services.GetRequiredService<CombatSessionStore>().Get(d.Fight.Id)!.Entities[unit].Held = new HeldWeapon(1, "Kunai");

    private Task<int> AttackJutsu(object? effects = null) => Make.Jutsu(_c,
        new { effects }, type: "Attack", tags: new[] { "role:Combat", "atk:Melee", "range:Melee" });

    [Fact]
    public async Task Attacks_maneuvers_defences_and_object_attacks_with_a_jutsu_are_refused_while_holding()
    {
        var character = await Fighter();
        var jutsu = await AttackJutsu();
        var guard = await Make.Jutsu(_c, tags: new[] { "role:Defensive", "def:Melee" });
        await Learn(character, jutsu, 5);
        await Learn(character, guard, 5);
        var trick = await Make.Jutsu(_c, type: "Maneuver", tags: new[] { "role:Maneuver", "atk:Melee", "range:Melee" });
        await Learn(character, trick, 5);
        var d = await Start(character);
        var obj = (await _c.Post($"{d.Url}/objects", new { name = "Crate", zoneId = d.Fight.ZoneId, durability = 5 }))
            ["constructs"]![0]!.Str("id");
        Hold(d, d.Attacker);
        var ability = new { kind = "jutsu", jutsuId = jutsu };

        async Task Refused(string path, object body) =>
            Assert.Equal("handseals", (await _c.Post($"{d.Url}/{path}", body, Conflict)).Str("reason"));

        await Refused($"entities/{d.Attacker}/attack", new { ability, targetEntityId = d.Target, reflexive = true });
        await Refused($"entities/{d.Attacker}/attack", new { ability = new { kind = "jutsu", jutsuId = trick }, targetEntityId = d.Target, reflexive = true, maneuver = true, aspectText = "Dazed" });
        await Refused($"entities/{d.Attacker}/attack-object", new { ability, constructId = obj, reflexive = true });
        var other = await d.Fight.Add(await Fighter());
        await Refused($"entities/{other}/attack", new
        {
            ability = new { kind = "skill", name = "Taijutsu" }, targetEntityId = d.Attacker, reflexive = true,
            defence = new { kind = "jutsu", jutsuId = guard },
        });
    }

    [Fact]
    public async Task Area_attacks_and_healing_are_refused_while_holding()
    {
        var character = await Fighter();
        var area = await Make.Jutsu(_c, cp: new[] { 0 }, tags: new[] { "atk:Area", "range:2" });
        var heal = await Make.Jutsu(_c, new { effects = new { rejuvenate = new { minLevel = 1 } } }, tags: new[] { "role:Buff", "range:Melee" });
        await Learn(character, area, 5);
        await Learn(character, heal, 5);
        await _c.Put($"/api/characters/{character}", new
        {
            ownerId = TestApp.AliceId, name = Unique("Medic"), isNpc = false,
            skills = new Dictionary<string, int> { ["Medical Ninjutsu"] = 30, ["Chakra Reserves"] = 50 },
        });
        var d = await Start(character);
        Hold(d, d.Attacker);
        Assert.Equal("handseals", (await _c.Post($"{d.Url}/entities/{d.Attacker}/area-attack", new
        {
            ability = new { kind = "jutsu", jutsuId = area }, zoneId = d.Fight.ZoneId, reflexive = true,
            targets = new[] { new { entityId = d.Target } },
        }, Conflict)).Str("reason"));
        Assert.Equal("handseals", (await _c.Post($"{d.Url}/entities/{d.Attacker}/rejuvenate", new
        {
            ability = new { kind = "jutsu", jutsuId = heal }, targetEntityId = d.Target,
        }, Conflict)).Str("reason"));
    }

    [Fact]
    public async Task A_persistent_jutsu_that_is_up_can_be_used_while_holding_but_not_cast_first()
    {
        var character = await Fighter();
        var jutsu = await AttackJutsu(new { construct = new { kind = "persistent" } });
        await Learn(character, jutsu, 5);
        var d = await Start(character);
        var body = new { ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = d.Target, reflexive = true, force = false };

        Hold(d, d.Attacker);
        Assert.Equal("handseals", (await _c.Post($"{d.Url}/entities/{d.Attacker}/attack", body, Conflict)).Str("reason"));
        await _c.Post($"{d.Url}/entities/{d.Attacker}/drop", null);
        await _c.Post($"{d.Url}/entities/{d.Attacker}/attack", body);

        Hold(d, d.Attacker);
        await UntilTurnOf(d, d.Attacker, 2);
        await _c.Post($"{d.Url}/entities/{d.Attacker}/attack", body);
    }

    // ── Substitution ────────────────────────────────────────────────────────

    [Fact]
    public async Task The_seeded_row_costs_70_strain_and_14_cp_at_effect_1()
    {
        var row = (await _c.Get("/api/jutsu")).AsArray().Single(j => j!.Str("name") == "Substitution")!;
        Assert.Equal(14, JsonNode.Parse(row.Str("cpPerLevelJson"))!.AsArray()[0]!.GetValue<int>());
        Assert.Equal(70, JsonNode.Parse(row.Str("strainPerLevelJson"))!.AsArray()[0]!.GetValue<int>());
    }

    [Fact]
    public async Task Substitution_moves_the_user_off_turn_for_a_supplemental()
    {
        var character = await Fighter();
        var d = await Start(character, attackerFirst: false); // the NPC acts first
        var sub = await Substitution();
        await Learn(character, sub, 1);
        var before = (await Ent(d, d.Attacker))["actionsLeft"]!.Int("supplemental");
        await Cast(d, d.Attacker, sub, destination: d.Far);
        Assert.Equal(d.Far, ZoneOf(await _c.Get(d.Url), d.Attacker));
        Assert.Equal(before - 1, (await Ent(d, d.Attacker))["actionsLeft"]!.Int("supplemental"));
    }

    [Fact]
    public async Task Substitution_is_refused_through_a_wall_with_nothing_spent()
    {
        var character = await Fighter();
        var d = await Start(character);
        var sub = await Substitution();
        await Learn(character, sub, 1);
        await _c.Put($"{d.Url}/zones/{d.Fight.ZoneId}/border", new { direction = "E", value = -1 });
        var before = await Ent(d, d.Attacker);
        Assert.Equal("move", (await Cast(d, d.Attacker, sub, destination: d.Far, s: Conflict)).Str("reason"));
        var after = await Ent(d, d.Attacker);
        Assert.Equal(before["chakraCurrent"]!.GetValue<int>(), after["chakraCurrent"]!.GetValue<int>());
        Assert.Equal(before["actionsLeft"]!.ToJsonString(), after["actionsLeft"]!.ToJsonString());
    }

    [Fact]
    public async Task Substitution_is_refused_into_a_full_zone()
    {
        var character = await Fighter();
        var d = await Start(character);
        var sub = await Substitution();
        await Learn(character, sub, 1);
        var guard = await Make.Character(_c, npc: true);
        for (int i = 0; i < 16; i++) // fill the zone to the east: a zone holds 16
            await _c.Post($"{d.Url}/entities/from-character", new { characterId = guard, zoneId = d.Far });
        Assert.Equal("move", (await Cast(d, d.Attacker, sub, destination: d.Far, s: Conflict)).Str("reason"));
    }

    [Fact]
    public async Task Across_a_border_a_high_level_check_gets_through()
    {
        var character = await Fighter();
        var d = await Start(character);
        var sub = await Substitution();
        await Learn(character, sub, 90); // total ≈ 90 ± 12, an SDC of 7+ against a border of 1
        await _c.Put($"{d.Url}/zones/{d.Fight.ZoneId}/border", new { direction = "E", value = 1 });
        await Cast(d, d.Attacker, sub, destination: d.Far);
        Assert.Equal(d.Far, ZoneOf(await _c.Get(d.Url), d.Attacker));
    }

    [Fact]
    public async Task Across_a_border_a_low_level_check_fails_and_the_user_stays_put_with_the_cost_spent()
    {
        var character = await Fighter();
        var d = await Start(character);
        var sub = await Substitution();
        await Learn(character, sub, 1); // total ≈ 1 ± 12, an SDC of at most 1 against a border of 9
        await _c.Put($"{d.Url}/zones/{d.Fight.ZoneId}/border", new { direction = "E", value = 9 });
        var before = await Ent(d, d.Attacker);
        await Cast(d, d.Attacker, sub, destination: d.Far);
        var after = await Ent(d, d.Attacker);
        Assert.Equal(d.Fight.ZoneId, ZoneOf(await _c.Get(d.Url), d.Attacker));
        Assert.Equal(before["chakraCurrent"]!.GetValue<int>() - 14, after["chakraCurrent"]!.GetValue<int>());
        Assert.Equal(before["actionsLeft"]!.Int("supplemental") - 1, after["actionsLeft"]!.Int("supplemental"));
        Assert.Contains("stays put", (await _c.Get(d.Url))["log"]!.ToJsonString());
    }

    [Fact]
    public async Task After_a_use_every_roll_is_minus_two_until_the_next_turn_and_it_does_not_double()
    {
        var character = await Fighter();
        var d = await Start(character);
        var sub = await Substitution();
        await Learn(character, sub, 1);
        await _c.Put($"{d.Url}/zones/{d.Fight.ZoneId}/border", new { direction = "E", value = 9 }); // stays put
        await Cast(d, d.Attacker, sub, destination: d.Far);
        await Cast(d, d.Attacker, sub, destination: d.Far);

        var buffs = (await Ent(d, d.Attacker))["buffs"]!.AsArray()
            .Where(b => b!.Str("sourceName") == "Substitution (off balance)").ToList();
        Assert.Single(buffs);
        Assert.Equal(-2, buffs[0]!.Int("bonus"));

        // A Taijutsu attack on the NPC in the same zone rolls with −2, itemised
        var roll = (await Melee(d, "Taijutsu"))["result"]!["attacker"]!;
        Assert.Equal(-2, roll.Int("modifier"));
        Assert.Contains("off balance", roll.Str("buff"));
    }

    [Fact]
    public async Task The_off_balance_survives_another_unit_leaving_mid_turn_and_ends_at_the_users_next_turn()
    {
        var character = await Fighter();
        var d = await Start(character); // the attacker acts first, so it is on turn
        var sub = await Substitution();
        await Learn(character, sub, 1);
        await _c.Put($"{d.Url}/zones/{d.Fight.ZoneId}/border", new { direction = "E", value = 9 });
        await Cast(d, d.Attacker, sub, destination: d.Far);

        await _c.Delete($"{d.Url}/entities/{d.Target}");
        Assert.Contains(
            (await Ent(d, d.Attacker))["buffs"]!.AsArray(), b => b!.Str("sourceName") == "Substitution (off balance)");

        await UntilTurnOf(d, d.Attacker, 2);
        Assert.DoesNotContain(
            (await Ent(d, d.Attacker))["buffs"]!.AsArray(), b => b!.Str("sourceName") == "Substitution (off balance)");
    }
}
