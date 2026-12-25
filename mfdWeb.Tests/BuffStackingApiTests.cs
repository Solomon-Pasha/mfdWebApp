// Buff Stacking through the real API (Combat/BuffStacking.cs): two buffs cast
// on Athletics, and a Sprint roll whose modifier shows what stacked. Dice are
// random, so only the modifier (the buff terms) is asserted.

using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class BuffStackingApiTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    /// <summary>A character who knows two Athletics-buff jutsu (+3 each), with
    /// an optional combination stunt on the sheet, cast both on one unit and
    /// sprints; returns the modifier of that sprint.</summary>
    private async Task<int> SprintModifier(bool ownsCombination)
    {
        var j1 = await Make.Jutsu(_c, new { effects = new { buffs = new[] { Make.Buff("Athletics", 3) } } });
        var j2 = await Make.Jutsu(_c, new { effects = new { buffs = new[] { Make.Buff("Athletics", 3) } } });
        var stunts = ownsCombination
            ? new object[]
            {
                new { stuntId = await Make.Stunt(_c, new
                {
                    combines = new object[]
                    {
                        new { kind = "jutsu", jutsuId = j1, label = "first" },
                        new { kind = "jutsu", jutsuId = j2, label = "second" },
                    },
                }, xp: 100, tags: new[] { "stunt:Combination" }) },
            }
            : null;
        var ch = await Make.Character(_c, new() { ["Athletics"] = 30, ["Chakra Reserves"] = 50 }, stunts);
        await _c.Post($"/api/characters/{ch}/jutsu", new { jutsuId = j1, level = 10 }, Created);
        await _c.Post($"/api/characters/{ch}/jutsu", new { jutsuId = j2, level = 10 }, Created);

        var f = await Make.Combat(_c);
        var unit = await f.Add(ch);
        await f.Cast(unit, j1);
        await f.Cast(unit, j2);
        // Casting in Setup spends no action; the lone unit then has its turn to sprint
        await _c.Post($"{f.Url}/start");
        var sprint = await _c.Post($"{f.Url}/entities/{unit}/sprint", new { });
        return sprint["sprints"]!.AsArray().Last()!.Int("modifier");
    }

    [Fact]
    public async Task Without_the_combination_stunt_only_the_strongest_buff_counts() =>
        Assert.Equal(3, await SprintModifier(ownsCombination: false));

    [Fact]
    public async Task With_the_combination_stunt_both_buffs_stack() =>
        Assert.Equal(6, await SprintModifier(ownsCombination: true));

    /// <summary>The board previews rolls from the unit, so its stunts must be
    /// there before anything is rolled.</summary>
    [Fact]
    public async Task A_unit_has_its_combinations_as_soon_as_it_joins()
    {
        var stunt = await Make.Stunt(_c, new
        {
            combines = new object[] { new { kind = "element", element = "Fire", label = "Fire" }, new { kind = "other", label = "Macerators" } },
        }, xp: 100, tags: new[] { "stunt:Combination" });
        var ch = await Make.Character(_c, new() { ["Athletics"] = 30 }, new object[] { new { stuntId = stunt } });
        var f = await Make.Combat(_c);
        var unit = await f.Add(ch);
        var parts = Assert.Single((await f.Entity(unit))["ownedCombinations"]!.AsArray())!.AsArray();
        Assert.Equal(new[] { "Fire", "Macerators" }, parts.Select(p => p!.Str("label")));
    }
}
