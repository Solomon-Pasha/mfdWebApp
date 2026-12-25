// Extreme combat effects on jutsu, cast for real in a combat
// (Combat/JutsuEffects.cs; rules: Buff Stacking — the strongest buff plus
// every debuff applies).

using FatedToDie.Combat;
using FatedToDie.Common;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class JutsuEffectTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    /// <summary>A fight with one unit (Taijutsu 30, plenty of CP) that knows
    /// a jutsu with these effects.</summary>
    private async Task<(Make.Fight Fight, string Unit, int Jutsu)> Setup(object? effects, string? raw = null, int[]? cp = null, int level = 10)
    {
        var jutsu = await Make.Jutsu(_c, new { effects }, rawFeatures: raw, cp: cp);
        var ch = await Make.Character(_c, new() { ["Taijutsu"] = 30, ["Chakra Reserves"] = 50 });
        await _c.Post($"/api/characters/{ch}/jutsu", new { jutsuId = jutsu, level }, Created);
        var f = await Make.Combat(_c);
        return (f, await f.Add(ch), jutsu);
    }

    private static CombatEntity Holder(IEnumerable<int> bonuses) => new()
    {
        Id = "e", CharacterId = "c", Name = "n",
        PhysicalStress = new StressTrack { BoxCount = 2, Filled = new bool[2] },
        MentalStress = new StressTrack { BoxCount = 2, Filled = new bool[2] },
        Buffs = bonuses.Select((b, i) => new ActiveBuff
        {
            Id = $"{i}", SourceName = $"J{i}", CasterId = "e", Skills = new() { "Taijutsu" }, Bonus = b,
        }).ToList(),
    };

    private static readonly AbilityProfile Taijutsu = CombatProfiles.ForSkill("Taijutsu", 30, new[] { "atk:Melee", "def:Melee" });

    private static int Total(CombatEntity e) => Amounts.Sum(e.BuffTerms(Taijutsu).Select(t => t.Value));

    [Fact]
    public async Task A_thousand_buffs_all_land_and_recasting_replaces_them()
    {
        var (f, unit, jutsu) = await Setup(new { buffs = Enumerable.Range(1, 1000).Select(i => Make.Buff("Taijutsu", i)).ToArray() });
        await f.Cast(unit, jutsu);
        await f.Cast(unit, jutsu);
        Assert.Equal(1000, (await f.Entity(unit))["buffs"]!.AsArray().Count);
    }

    [Fact]
    public void Of_many_buffs_the_strongest_counts_but_every_debuff_does()
    {
        Assert.Equal(1000, Total(Holder(Enumerable.Range(1, 1000))));
        Assert.Equal(-500, Total(Holder(Enumerable.Repeat(-1, 500))));
        Assert.Equal(10 - 6, Total(Holder(new[] { 10, 9, -2, -4, 0 })));
        Assert.Equal(0, Total(Holder(Array.Empty<int>())));
    }

    [Fact]
    public void Two_enormous_debuffs_do_not_overflow() =>
        Assert.True(Total(Holder(new[] { -int.MaxValue, -int.MaxValue })) < 0);

    [Theory]
    [InlineData("flat", 0, 0)]
    [InlineData("flat", -5, -5)]
    [InlineData("flat", 1e300, 1000000)]   // Amounts.Limit
    [InlineData("flat", -1e300, -1000000)]
    [InlineData("flat", 0.1, 1)]
    [InlineData("level", 0, 0)]       // never divides by zero
    [InlineData("level", 3, 40)]      // 120 / 3
    [InlineData("ab", 2, 26)]         // 2 × AB 13
    [InlineData("effect", 1000000, 1000000)]
    [InlineData("unknown", 1, 13)]    // falls back to k × Effect
    public void Formula_edges_at_level_120(string kind, double k, int expected) =>
        Assert.Equal(expected, new EffectFormula { Kind = kind, K = k }.Eval(effect: 13, level: 120));

    [Theory]
    [InlineData(1e300, false)]
    [InlineData(1e300, true)]
    [InlineData(-1e300, false)]
    public async Task Casting_an_enormous_amount_does_not_crash(double k, bool negative)
    {
        var (f, unit, jutsu) = await Setup(new { buffs = new[] { Make.Buff("Taijutsu", k, negative: negative) } });
        await f.Cast(unit, jutsu);
        Assert.Single((await f.Entity(unit))["buffs"]!.AsArray());
    }

    [Fact]
    public async Task Casting_an_enormous_negative_debuff_does_not_crash()
    {
        var (f, unit, jutsu) = await Setup(new { buffs = new[] { Make.Buff("Taijutsu", -1e300, negative: true) } });
        await f.Cast(unit, jutsu);
    }

    [Fact]
    public async Task An_enormous_barrier_does_not_crash()
    {
        var (f, unit, jutsu) = await Setup(new { construct = new { kind = "barrier", durability = new { kind = "flat", k = 1e300 } } });
        await f.Cast(unit, jutsu);
        Assert.Equal(1000, (await _c.Get(f.Url))["constructs"]![0]!.Int("durability")); // Amounts.MaxDurability
    }

    [Fact]
    public async Task Rolling_under_thousands_of_enormous_debuffs_works()
    {
        var (f, unit, jutsu) = await Setup(new
        {
            buffs = Enumerable.Repeat(Make.Buff("Athletics", 1e300, negative: true), 3000).ToArray(),
        }, level: 10);
        await f.Cast(unit, jutsu);
        await _c.Post($"{f.Url}/start");
        await _c.Post($"{f.Url}/entities/{unit}/sprint", new { });
    }

    [Fact]
    public async Task Every_kind_of_effect_at_once()
    {
        object N(int k) => new { kind = "flat", k };
        var (f, unit, jutsu) = await Setup(new
        {
            buffs = new[] { Make.Buff("Taijutsu", 5), Make.Buff("group:physical", 3, negative: true) },
            powerUp = new { aspect = "Power of the Pangolin", tags = N(7), maxPerRoll = 4 },
            armor = new { rating = N(9), ablative = true },
            initiative = N(11),
            zone = new { aspect = "Mist", border = N(3), buffs = new[] { Make.Buff("Stealth", 2) } },
            construct = new { kind = "barrier", durability = N(4) },
        });
        await f.Cast(unit, jutsu);

        var e = await f.Entity(unit);
        Assert.Equal(3, e["buffs"]!.AsArray().Count); // two cast, one from the zone
        Assert.Equal(9, Assert.Single(e["armors"]!.AsArray())!.Int("rating"));
        Assert.Equal(7, Assert.Single(e["temporaryAspects"]!.AsArray())!["tags"]!.Int(unit));
        Assert.Single(e["initiativeBonuses"]!.AsArray());
        var s = await _c.Get(f.Url);
        Assert.Single(s["zoneEffects"]!.AsArray());
        Assert.Equal(4, Assert.Single(s["constructs"]!.AsArray())!.Int("durability"));

        await _c.Post($"{f.Url}/entities/{unit}/dispel/{jutsu}");
        Assert.Empty((await f.Entity(unit))["buffs"]!.AsArray());
        Assert.Empty((await _c.Get(f.Url))["constructs"]!.AsArray());
    }

    [Theory]
    [InlineData("")]
    [InlineData("{}")]
    [InlineData("not json")]
    [InlineData("{\"effects\":{\"buffs\":\"nope\"}}")]
    public async Task Broken_or_empty_effects_are_refused_not_a_crash(string raw)
    {
        var (f, unit, jutsu) = await Setup(null, raw);
        await f.Cast(unit, jutsu, Conflict);
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("{\"effects\":{\"buffs\":null}}")]
    public async Task Other_broken_effects_are_refused_not_a_crash(string raw)
    {
        var (f, unit, jutsu) = await Setup(null, raw);
        await f.Cast(unit, jutsu, Conflict);
    }

    [Fact]
    public async Task Effect_is_clamped_to_the_costed_levels_and_paid_for()
    {
        // Level 120 has AB 13, but only three levels are costed: 1, 2 and 7 CP
        var (f, unit, jutsu) = await Setup(new { buffs = new[] { Make.Buff("Taijutsu", 1, "effect") } }, cp: new[] { 1, 2, 7 }, level: 120);
        await f.Cast(unit, jutsu, effect: int.MaxValue);
        var e = await f.Entity(unit);
        Assert.Equal(3, e["buffs"]![0]!.Int("bonus"));
        Assert.Equal(e.Int("chakraMax") - 7, e.Int("chakraCurrent"));
    }

    [Fact]
    public async Task Too_little_chakra_is_refused_and_leaves_nothing_behind()
    {
        var (f, unit, jutsu) = await Setup(new { buffs = new[] { Make.Buff("Taijutsu", 1) } }, cp: new[] { int.MaxValue });
        Assert.Equal("chakra", (await f.Cast(unit, jutsu, Conflict)).Str("reason"));
        Assert.Empty((await f.Entity(unit))["buffs"]!.AsArray());
    }

    /// <summary>The skills panel loads this answer; one jutsu the server can't
    /// write (a duration of "An hour" once) emptied the whole panel.</summary>
    [Fact]
    public async Task A_unit_with_every_seeded_jutsu_loads_its_abilities()
    {
        var c = app.Alice;
        var character = await Make.Character(c);
        var seeded = (await c.Get("/api/jutsu")).AsArray()
            .Where(j => j!["isCanonical"]!.GetValue<bool>()).Select(j => j!.Int("id")).ToList();
        foreach (var id in seeded)
            await c.Post($"/api/characters/{character}/jutsu", new { jutsuId = id, level = 20 }, Created);
        var f = await Make.Combat(c);
        var unit = await f.Add(character);
        var abilities = await c.Get($"{f.Url}/entities/{unit}/abilities");
        Assert.Equal(seeded.Count, abilities["jutsu"]!.AsArray().Count);
        // The panel leaves out what isn't a combat ability, and with it the only
        // way to use these two
        foreach (var name in new[] { "Rapid Rejuvenation", "Kamui: Bend Space" })
            Assert.True(abilities["jutsu"]!.AsArray().Single(j => j!.Str("name") == name)!["profile"]!["combat"]!.GetValue<bool>(), name);
    }
}
