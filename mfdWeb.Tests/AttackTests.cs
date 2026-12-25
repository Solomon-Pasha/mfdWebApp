// ---------------------------------------------------------------------------
// AttackTests.cs
// What a hit, a miss and a maneuver do (rules: Attack; Maneuver; Armor; Full
// Defense). Every case runs through both /attack and /area-attack, which must
// follow the same rules (CombatController.Rolls.cs). Dice are random, so big
// modifiers decide hit or miss and the amounts are checked against the
// shifts the server reports.
// ---------------------------------------------------------------------------

using System.Text.Json.Nodes;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class AttackTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private sealed record Duel(Make.Fight Fight, string Attacker, string Target, int Jutsu);

    /// <summary>One target's side of either endpoint's answer, plus the attack roll.</summary>
    private sealed record Outcome(JsonNode Attack, JsonNode Hit, int Weapon, string Log);

    private static object Adv(string preset) => new { key = "Advantage", label = preset, preset };

    /// <summary>An attacker with an area jutsu (level 30, Effect 1–2) and a
    /// target wearing Armor 3.</summary>
    private async Task<Duel> Start(string type = "Attack", string[]? tags = null, bool ablative = false, params object[] rows)
    {
        var jutsu = await Make.Jutsu(_c, new { rows }, type, cp: new[] { 1, 2 }, tags: tags ?? new[] { "atk:Area", "range:Zone" });
        var armor = await Make.Jutsu(_c, new { effects = new { armor = new { rating = new { kind = "flat", k = 3 }, ablative } } });
        var skills = new Dictionary<string, int> { ["Taijutsu"] = 30, ["Athletics"] = 20, ["Stealth"] = 30, ["Alertness"] = 10, ["Physique"] = 100, ["Chakra Reserves"] = 30 };
        var a = (await _c.Post("/api/characters", Make.CharacterBody(skills: skills, aspects: new() { "Fierce" }), Created)).Str("id");
        var t = await Make.Character(_c, skills);
        await _c.Post($"/api/characters/{a}/jutsu", new { jutsuId = jutsu, level = 30 }, Created);
        await _c.Post($"/api/characters/{t}/jutsu", new { jutsuId = armor, level = 10 }, Created);
        var f = await Make.Combat(_c);
        var d = new Duel(f, await f.Add(a), await f.Add(t), jutsu);
        await f.Cast(d.Target, armor);
        await _c.Post($"{f.Url}/start");
        return d;
    }

    private async Task<Outcome> Use(Duel d, bool area, int modifier, bool maneuver = false, int? cap = null, string? text = null,
        string? defence = null, int defenceModifier = 0, bool invoke = false)
    {
        var ability = new { kind = "jutsu", jutsuId = d.Jutsu };
        var def = defence is null ? null : new { kind = "skill", name = defence };
        var invokes = invoke ? new[] { new { sheetAspect = "Fierce" } } : null;
        var url = $"{d.Fight.Url}/entities/{d.Attacker}/{(area ? "area-attack" : "attack")}";
        var r = (await _c.Post(url, area
            ? new
            {
                ability, effect = 2, maneuver, attackerModifier = modifier, stressCap = cap, aspectText = text, force = true,
                attackerInvokes = invokes, targets = new[] { new { entityId = d.Target, defence = def, modifier = defenceModifier } },
            }
            : new
            {
                ability, effect = 2, maneuver, attackerModifier = modifier, stressCap = cap, aspectText = text, force = true,
                attackerInvokes = invokes, targetEntityId = d.Target, defence = def, defenderModifier = defenceModifier,
            }))["result"]!;
        return new Outcome(r["attacker"]!, area ? r["targets"]![0]! : r, r.Int("weapon"), r.Str("summary"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Hit_deals_shifts_plus_effect_less_armor(bool area)
    {
        var d = await Start();
        var o = await Use(d, area, modifier: -18); // 0–24 over: at most 7 stress
        Assert.True((bool)o.Hit["hit"]!);
        Assert.Equal(2, o.Weapon);
        int stress = o.Hit.Int("shifts") + 2 - 3;
        Assert.Equal((3, stress, Box(stress)), (o.Hit.Int("armorBlocked"), o.Hit.Int("stressToTarget"), (int?)o.Hit["targetBox"]));
        Assert.Contains(stress == 0 ? "takes no stress" : $"takes {stress} physical stress", o.Log);
        Assert.Contains("absorbs 3", o.Log);
        Assert.Null(o.Hit["defender"]);
        Assert.Equal(298, (await d.Fight.Entity(d.Attacker)).Int("chakraCurrent"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Stress_past_the_track_waits_for_consequences(bool area)
    {
        var d = await Start();
        var o = await Use(d, area, modifier: 500);
        Assert.True((bool)o.Hit["targetOverflow"]!);
        Assert.Null(o.Hit["targetBox"]);
        var pending = Assert.Single((await d.Fight.Entity(d.Target))["pendingStress"]!.AsArray())!;
        Assert.Equal((o.Hit.Int("stressToTarget"), d.Attacker), (pending.Int("amount"), pending.Str("fromEntityId")));
        Assert.Contains("consequences needed", o.Log);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Pulled_punches_cap_the_stress_after_armor(bool area)
    {
        var o = await Use(await Start(), area, modifier: 40, cap: 2);
        Assert.Equal((3, 2), (o.Hit.Int("armorBlocked"), o.Hit.Int("stressToTarget")));
        o = await Use(await Start(), area, modifier: 40, cap: 0);
        Assert.Equal(0, o.Hit.Int("stressToTarget"));
        Assert.Null(o.Hit["targetBox"]);
        Assert.False((bool)o.Hit["targetOverflow"]!);
        Assert.Contains("takes no stress", o.Log);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Ablative_armor_breaks_when_it_is_used_up(bool area)
    {
        var d = await Start(ablative: true);
        await Use(d, area, modifier: 40);
        Assert.Empty((await d.Fight.Entity(d.Target))["armors"]!.AsArray());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Rolls_list_every_modifier(bool area)
    {
        var d = await Start(rows: Adv("attack-ab"));
        await _c.Post($"{d.Fight.Url}/next-turn");
        await _c.Post($"{d.Fight.Url}/entities/{d.Target}/full-defense");
        Assert.True((bool)(await d.Fight.Entity(d.Target))["isFullDefense"]!);
        var o = await Use(d, area, modifier: 40, defence: "Athletics", defenceModifier: -5, invoke: true);

        // Attack: level 30, AB 4 from the advantage row, AB 4 from the invoke, 40
        Assert.Matches(@"^30 \(.*\) [+−] \d+ \(dice .*\) \+ 4 \(1AB; \+AB\) \+ 4 \(1AB; Invokes\) \+ 40 \(Modifier\) = \d+$", o.Attack.Str("breakdown"));
        Assert.Equal(48, o.Attack.Int("modifier"));
        Assert.Equal(30 + 48 + Dice(o.Attack), o.Attack.Int("total"));
        Assert.Equal("+AB +4", o.Attack.Str("buff"));
        Assert.Contains("Fierce", Assert.Single(o.Attack["invokes"]!.AsArray())!.GetValue<string>());

        // Defence: Athletics 20, AB 3 from Full Defense, −5
        var def = o.Hit["defender"]!;
        Assert.Matches(@"^20 \(Athletics\) [+−] \d+ \(dice .*\) \+ 3 \(1AB; Full Defense\) − 5 \(Modifier\) = -?\d+$", def.Str("breakdown"));
        Assert.Equal((-2, 20 - 2 + Dice(def)), (def.Int("modifier"), def.Int("total")));
        Assert.Null(def["buff"]);

        int diff = o.Attack.Int("total") - def.Int("total");
        Assert.Equal(Math.Max(1, (diff + 2) / 3), o.Hit.Int("shifts"));
    }

    /// <summary>The box a hit marks on a fresh track (Physique 100: 6 boxes).</summary>
    private static int? Box(int stress) => stress is > 0 and <= 6 ? stress : null;

    private static int Dice(JsonNode roll) => roll["dice"]!.AsArray().Sum(x => (int)x!);

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Miss_does_nothing(bool area)
    {
        var d = await Start(rows: Adv("creates-aspect"));
        var o = await Use(d, area, modifier: -100, defence: "Athletics");
        Assert.False((bool)o.Hit["hit"]!);
        Assert.Equal(0, o.Hit.Int("stressToTarget"));
        Assert.Null(o.Hit["aspect"]);
        Assert.Contains("avoids it", o.Log);
        Assert.Empty((await d.Fight.Entity(d.Target))["temporaryAspects"]!.AsArray());
    }

    [Theory]
    [InlineData(false, null)]
    [InlineData(true, null)]
    [InlineData(false, " Stuck in mud ")]
    [InlineData(true, " Stuck in mud ")]
    public async Task Maneuver_places_an_aspect_with_effect_tags(bool area, string? text)
    {
        var d = await Start("Maneuver", rows: Adv("multi-tag-3"));
        var o = await Use(d, area, modifier: 40, maneuver: true, text: text);
        Assert.Equal(0, o.Weapon);
        Assert.Equal(0, o.Hit.Int("stressToTarget"));
        var aspect = Assert.Single((await d.Fight.Entity(d.Target))["temporaryAspects"]!.AsArray())!;
        Assert.Equal(2, aspect["tags"]!.Int(d.Attacker));
        Assert.False((bool)aspect["isFragile"]!);
        if (text is not null) Assert.Equal("Stuck in mud", aspect.Str("text"));
        else Assert.StartsWith("Jutsu", aspect.Str("text"));
        Assert.Equal(aspect.Str("id"), o.Hit["aspect"]!.Str("id"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Ambush_leaves_the_target_flat_footed(bool area)
    {
        var d = await Start("Maneuver", new[] { "atk:Ambush", "atk:Area", "range:Zone" });
        await Use(d, area, modifier: 40, maneuver: true);
        var aspect = Assert.Single((await d.Fight.Entity(d.Target))["temporaryAspects"]!.AsArray())!;
        Assert.Equal("Flat-Footed", aspect.Str("text"));
        Assert.True((bool)aspect["isFragile"]!);
        Assert.True((bool)aspect["clearsOnOwnTurn"]!);
    }

    // ── Flat-Footed and the turn pointer (rules: Ambushes; Initiative) ───────

    private async Task<string?> Current(Duel d) =>
        (await _c.Get(d.Fight.Url))["currentEntityId"]?.GetValue<string>();

    /// <summary>Moves the turn on until the given entity has it.</summary>
    private async Task NextUntil(Duel d, string who)
    {
        for (int i = 0; i < 8 && await Current(d) != who; i++)
            await _c.Post($"{d.Fight.Url}/next-turn");
        Assert.Equal(who, await Current(d));
    }

    private async Task<JsonArray> Aspects(Duel d, string entity) =>
        (await d.Fight.Entity(entity))["temporaryAspects"]!.AsArray();

    private async Task<string> LogText(Duel d) =>
        string.Join("\n", (await _c.Get(d.Fight.Url))["log"]!.AsArray().Select(x => x!.Str("text")));

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Flat_footed_goes_when_the_target_gets_its_own_turn(bool area)
    {
        var d = await Start("Maneuver", new[] { "atk:Ambush", "atk:Area", "range:Zone" });
        await NextUntil(d, d.Attacker);
        await Use(d, area, modifier: 40, maneuver: true);
        Assert.Single(await Aspects(d, d.Target));

        await NextUntil(d, d.Target);
        Assert.Empty(await Aspects(d, d.Target));
        Assert.Contains("Flat-Footed fades from", await LogText(d));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Flat_footed_stays_while_others_act_first(bool area)
    {
        var d = await Start("Maneuver", new[] { "atk:Ambush", "atk:Area", "range:Zone" });
        await d.Fight.Add(await Make.Character(_c));
        await NextUntil(d, d.Attacker);
        await Use(d, area, modifier: 40, maneuver: true);

        for (int i = 0; i < 8 && await Current(d) != d.Target; i++)
        {
            Assert.Single(await Aspects(d, d.Target));
            await _c.Post($"{d.Fight.Url}/next-turn");
        }
        Assert.Equal(d.Target, await Current(d));
        Assert.Empty(await Aspects(d, d.Target));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Renamed_ambush_aspect_clears_on_the_target_turn(bool area)
    {
        var d = await Start("Maneuver", new[] { "atk:Ambush", "atk:Area", "range:Zone" });
        await NextUntil(d, d.Attacker);
        await Use(d, area, modifier: 40, maneuver: true, text: "Stuck in mud");
        Assert.Equal("Stuck in mud", (await Aspects(d, d.Target)).Single()!.Str("text"));

        await NextUntil(d, d.Target);
        Assert.Empty(await Aspects(d, d.Target));
    }

    [Fact]
    public async Task Ordinary_fragile_aspect_is_not_cleared_by_the_turn()
    {
        var d = await Start();
        await _c.Post($"{d.Fight.Url}/entities/{d.Target}/aspects",
            new { text = "Soaked", isFragile = true, tags = new Dictionary<string, int>() });
        await NextUntil(d, d.Attacker);
        await NextUntil(d, d.Target);
        Assert.Equal("Soaked", (await Aspects(d, d.Target)).Single()!.Str("text"));

        await _c.Post($"{d.Fight.Url}/end-round");
        Assert.Empty(await Aspects(d, d.Target));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Flat_footed_is_gone_after_the_round_wraps(bool area)
    {
        var d = await Start("Maneuver", new[] { "atk:Ambush", "atk:Area", "range:Zone" });
        await NextUntil(d, d.Attacker);
        await Use(d, area, modifier: 40, maneuver: true);
        int round = (await _c.Get(d.Fight.Url))["round"]!.GetValue<int>();

        await NextUntil(d, d.Target);
        await _c.Post($"{d.Fight.Url}/next-turn"); // attacker's turn ends; round wraps
        Assert.Equal(d.Attacker, await Current(d));
        Assert.Equal(round + 1, (await _c.Get(d.Fight.Url))["round"]!.GetValue<int>());
        Assert.Empty(await Aspects(d, d.Target)); // already cleared on the target's turn
    }

    [Fact]
    public async Task Flat_footed_clears_when_the_turn_lands_on_its_target_after_the_actor_leaves()
    {
        var d = await Start("Maneuver", new[] { "atk:Ambush", "atk:Area", "range:Zone" });
        await NextUntil(d, d.Attacker);
        await Use(d, area: false, modifier: 40, maneuver: true);

        var removed = await _c.DeleteAsync($"{d.Fight.Url}/entities/{d.Attacker}");
        Assert.Equal(System.Net.HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal(d.Target, await Current(d));
        Assert.Empty(await Aspects(d, d.Target));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Creates_Aspect_and_no_stress_rows_work(bool area)
    {
        var d = await Start(rows: new[] { Adv("creates-aspect"), new { key = "Disadvantage", label = "x", preset = "no-stress" } });
        var o = await Use(d, area, modifier: 40, text: "Soaked");
        Assert.Equal((0, 0), (o.Hit.Int("stressToTarget"), o.Hit.Int("armorBlocked")));
        var aspect = Assert.Single((await d.Fight.Entity(d.Target))["temporaryAspects"]!.AsArray())!;
        Assert.Equal(("Soaked", 1), (aspect.Str("text"), aspect["tags"]!.Int(d.Attacker)));
        Assert.Contains("Soaked", o.Log);
    }

    /// <summary>Single attacks only: a melee defence that wins hurts the
    /// attacker, whose armor helps.</summary>
    [Fact]
    public async Task Counterattack_deals_the_shifts_less_the_attackers_armor()
    {
        var d = await Start();
        var r = (await _c.Post($"{d.Fight.Url}/entities/{d.Target}/attack", new
        {
            ability = new { kind = "skill", name = "Taijutsu" }, targetEntityId = d.Attacker, force = true,
            defence = new { kind = "skill", name = "Taijutsu" }, attackerModifier = -40,
        }))["result"]!;
        Assert.False((bool)r["hit"]!);
        int counter = r.Int("shifts") - 3;
        Assert.Equal((3, counter, Box(counter)), (r.Int("armorBlocked"), r.Int("stressToAttacker"), (int?)r["attackerBox"]));
        Assert.Equal(0, r.Int("stressToTarget"));
        Assert.Contains($"takes {counter} physical stress" + (Box(counter) is null ? ", more than the track holds" : $" (box {counter})"), r.Str("summary"));
    }
}
