// ---------------------------------------------------------------------------
// InvokeTests.cs
// What invoking aspects costs (rules: Fate Points; Using Aspects in Combat):
// free tags cost no Fate Points and never give any back, however many go on
// one roll (e.g. Strength of the Storm); past the tags held it's 1 FP each.
// ---------------------------------------------------------------------------

using Xunit;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class InvokeTests(TestApp app)
{
    [Theory]
    [InlineData(8, 1, 0)]
    [InlineData(8, 2, 0)]
    [InlineData(8, 3, 0)]
    [InlineData(8, 4, 0)]
    [InlineData(2, 2, 0)]
    [InlineData(1, 3, 2)]
    public async Task Free_tags_neither_cost_nor_give_fate_points(int held, int used, int fpSpent)
    {
        var c = app.Alice;
        var jutsu = await Make.Jutsu(c, new
        {
            effects = new { powerUp = new { aspect = "Storm", tags = new { kind = "flat", k = held }, maxPerRoll = 4, skills = new[] { "Taijutsu" } } },
        });
        var skills = new Dictionary<string, int> { ["Taijutsu"] = 30, ["Chakra Reserves"] = 30 };
        var sheet = await Make.Character(c, skills);
        await c.Post($"/api/characters/{sheet}/jutsu", new { jutsuId = jutsu, level = 30 }, System.Net.HttpStatusCode.Created);
        var f = await Make.Combat(c);
        var roller = await f.Add(sheet);
        var target = await f.Add(await Make.Character(c, skills));
        await f.Cast(roller, jutsu);
        await c.Post($"{f.Url}/start");

        var before = await f.Entity(roller);
        var aspect = before["temporaryAspects"]![0]!.Str("id");
        await c.Post($"{f.Url}/entities/{roller}/attack", new
        {
            ability = new { kind = "skill", name = "Taijutsu" }, targetEntityId = target, reflexive = true,
            attackerInvokes = Enumerable.Repeat(new { aspectId = aspect }, used),
        });

        var after = await f.Entity(roller);
        Assert.Equal(before.Int("fatePoints") - fpSpent, after.Int("fatePoints"));
        Assert.Equal(Math.Max(0, held - used), (int?)after["temporaryAspects"]![0]!["tags"]![roller] ?? 0);
    }

    /// <summary>A Maneuver-type self power-up (Strength of the Storm) is cast,
    /// not rolled to hit its user, and refills even after every tag is spent.</summary>
    [Fact]
    public async Task Power_ups_are_cast_at_the_chosen_effect_and_refill_each_round()
    {
        var c = app.Alice;
        var jutsu = await Make.Jutsu(c, new
        {
            effects = new { powerUp = new { aspect = "Storm", tags = new { kind = "effect", k = 1 }, maxPerRoll = 4, skills = new[] { "Taijutsu" }, refresh = "round" } },
        }, type: "Maneuver", cp: new[] { 1, 2, 3, 4 });
        var sheet = await Make.Character(c, new() { ["Taijutsu"] = 30, ["Chakra Reserves"] = 30 });
        await c.Post($"/api/characters/{sheet}/jutsu", new { jutsuId = jutsu, level = 30 }, System.Net.HttpStatusCode.Created);
        var f = await Make.Combat(c);
        var unit = await f.Add(sheet);
        var target = await f.Add(await Make.Character(c));

        var profile = (await c.Get($"{f.Url}/entities/{unit}/abilities"))["jutsu"]!.AsArray().Single(j => j!.Int("jutsuId") == jutsu)!["profile"]!;
        Assert.False((bool)profile["canManeuver"]!);
        Assert.False((bool)profile["canAttack"]!);

        // Before combat, at Effect 2 of 4
        await f.Cast(unit, jutsu, effect: 2);
        var before = await f.Entity(unit);
        Assert.Equal(before.Int("chakraMax") - 2, before.Int("chakraCurrent"));
        var aspect = before["temporaryAspects"]![0]!.Str("id");
        await c.Post($"{f.Url}/start");

        for (int round = 0; round < 3; round++)
        {
            Assert.Equal(2, (int?)(await f.Entity(unit))["temporaryAspects"]![0]!["tags"]![unit]);
            await c.Post($"{f.Url}/entities/{unit}/attack", new
            {
                ability = new { kind = "skill", name = "Taijutsu" }, targetEntityId = target, reflexive = true,
                attackerInvokes = new[] { new { aspectId = aspect }, new { aspectId = aspect } },
            });
            Assert.Null((await f.Entity(unit))["temporaryAspects"]![0]!["tags"]![unit]);
            await c.Post($"{f.Url}/end-round");
        }
    }

    [Fact]
    public async Task Zone_aspect_tags_refill_after_the_last_one_is_spent()
    {
        var c = app.Alice;
        var jutsu = await Make.Jutsu(c, new
        {
            effects = new { zone = new { zones = new { kind = "flat", k = 1 }, aspect = "Mist", tags = new { kind = "flat", k = 1 }, refresh = "round" } },
        });
        var sheet = await Make.Character(c, new() { ["Taijutsu"] = 30, ["Chakra Reserves"] = 30 });
        await c.Post($"/api/characters/{sheet}/jutsu", new { jutsuId = jutsu, level = 30 }, System.Net.HttpStatusCode.Created);
        var f = await Make.Combat(c);
        var unit = await f.Add(sheet);
        var target = await f.Add(await Make.Character(c));
        await f.Cast(unit, jutsu);
        await c.Post($"{f.Url}/start");
        async Task<System.Text.Json.Nodes.JsonNode> Mist() => (await c.Get(f.Url))["zones"]![0]!["zoneAspects"]![0]!;

        await c.Post($"{f.Url}/entities/{unit}/attack", new
        {
            ability = new { kind = "skill", name = "Taijutsu" }, targetEntityId = target, reflexive = true,
            attackerInvokes = new[] { new { aspectId = (await Mist()).Str("id") } },
        });
        Assert.Null((await Mist())["tags"]![unit]);
        await c.Post($"{f.Url}/end-round");
        Assert.Equal(1, (int?)(await Mist())["tags"]![unit]);
    }
}
