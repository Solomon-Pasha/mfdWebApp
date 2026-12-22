// Several stunt bonuses on one stat (StuntBonusCalc in Models/Stunts.cs):
// the maths on its own, then through a sheet in a combat.

using FatedToDie.Models;
using Xunit;

namespace FatedToDie.Tests;

public sealed class StuntBonusMathsTests
{
    private static readonly Dictionary<string, int> Ranks = new() { ["Taijutsu"] = 40, ["Athletics"] = 20 };
    private static int RankOf(string s) => Ranks.GetValueOrDefault(s);

    private static BonusSubject Taijutsu(int rank = 40) => BonusSubject.Skill("Taijutsu", rank, "combat", new[] { "role:Combat" });

    private static StuntBonusTerm Term(double k, string basis = "flat", string? source = null, bool negative = false,
        string target = "Taijutsu", StuntBonusCap? cap = null) =>
        new() { K = k, Basis = basis, Source = source, Negative = negative, Targets = new() { target }, Cap = cap };

    private static StuntBonusGroup Group(string? stack, params StuntBonusTerm[] terms) => new() { Stack = stack, Terms = terms.ToList() };

    private static int Total(params StuntBonusGroup[] groups) => Total(Taijutsu(), groups);
    private static int Total(BonusSubject on, params StuntBonusGroup[] groups) =>
        StuntBonusCalc.For(on, groups.Select((g, i) => ($"S{i}", new StuntEffect { Bonuses = new() { g } })), RankOf).Sum(p => p.Value);

    [Fact]
    public void Groups_on_the_same_stat_add_up()
    {
        Assert.Equal(6, Total(Group(null, Term(1)), Group(null, Term(2)), Group(null, Term(3))));
        Assert.Equal(1000, Total(Enumerable.Repeat(Group(null, Term(1)), 1000).ToArray()));
        Assert.Equal(3, Total(Group(null, Term(5)), Group(null, Term(2, negative: true))));
    }

    [Fact]
    public void Same_stack_name_keeps_only_the_largest()
    {
        Assert.Equal(5, Total(Group("combat-training", Term(2)), Group("Combat-Training", Term(5)), Group("combat-training", Term(3))));
        Assert.Equal(5 + 1, Total(Group("a", Term(5)), Group("b", Term(1)), Group("a", Term(4))));
    }

    [Fact]
    public void Within_a_group_terms_do_not_add_up()
    {
        Assert.Equal(7, Total(Group(null, Term(7), Term(3))));
        Assert.Equal(3, Total(Group(null, Term(7), Term(3)) with { Pick = "lowest" }));
    }

    [Fact]
    public void Name_category_and_tag_targets_stack_across_groups()
    {
        Assert.Equal(6, Total(Group(null, Term(1)), Group(null, Term(2, target: "category:combat")), Group(null, Term(3, target: "tag:role:Combat"))));
        // ...but one term that names the same stat three ways counts once
        Assert.Equal(4, Total(Group(null, Term(4) with { Targets = new() { "Taijutsu", "category:combat", "tag:role:Combat" } })));
    }

    [Fact]
    public void Conditional_and_other_stats_bonuses_are_left_out() =>
        Assert.Equal(0, Total(Group(null, Term(9)) with { Condition = "in water" }, Group(null, Term(9, target: "Stealth"))));

    [Fact]
    public void An_enormous_negative_cap_allows_nothing() =>
        Assert.Equal(0, Total(Group(null, Term(5, cap: new() { K = -1e300 }))));

    [Fact]
    public void Bonuses_use_base_ranks_so_they_do_not_chain() =>
        // +½ Athletics (20) twice, with Athletics itself boosted: still 10 + 10
        Assert.Equal(20, Total(Group(null, Term(100, target: "Athletics")),
            Group(null, Term(0.5, "level", "Athletics")), Group(null, Term(0.5, "level", "Athletics"))));

    [Theory]
    [InlineData(40, "total", 0)]   // 40 is already over the cap of 20
    [InlineData(15, "total", 5)]   // up to 20
    [InlineData(40, "bonus", 20)]  // the bonus itself ≤ 20
    public void Caps(int rank, string applies, int expected) =>
        Assert.Equal(expected, Total(Taijutsu(rank), Group(null, Term(100, cap: new() { K = 1, Skill = "Athletics", Applies = applies }))));

    [Theory]
    [InlineData(0)]
    [InlineData(-50)]
    public void Zero_or_negative_amounts_give_nothing(double k) => Assert.Equal(0, Total(Group(null, Term(k))));

    [Fact]
    public void Enormous_amount_is_limited() => Assert.Equal(1_000_000, Total(Group(null, Term(1e300))));
}

[Collection("api")]
public sealed class StuntBonusCombatTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private async Task<System.Text.Json.Nodes.JsonNode> ProfileWith(params int[] stuntIds)
    {
        var ch = await Make.Character(_c, new() { ["Taijutsu"] = 30 }, stuntIds.Select(id => new { stuntId = id }).ToArray());
        var f = await Make.Combat(_c);
        return await f.SkillProfile(await f.Add(ch), "Taijutsu");
    }

    [Fact]
    public async Task Twenty_stunts_on_one_stat_add_up_and_leave_the_rank_alone()
    {
        var ids = new List<int>();
        for (int i = 1; i <= 20; i++) ids.Add(await Make.Stunt(_c, new { bonuses = new[] { Make.Flat("Taijutsu", i) } }));
        var p = await ProfileWith(ids.ToArray());
        Assert.Equal(210, p.Int("stuntBonus"));
        Assert.Equal(30, p.Int("rank"));
    }

    /// <summary>The creator's preview (activeStuntEffects) counts it once too.</summary>
    [Fact]
    public async Task Buying_a_repeatable_stunt_three_times_gives_its_bonus_once()
    {
        var id = await Make.Stunt(_c, new { bonuses = new[] { Make.Flat("Taijutsu", 4) } }, tags: new[] { "stunt:Repeatable" });
        Assert.Equal(4, (await ProfileWith(id, id, id)).Int("stuntBonus"));
    }

    [Fact]
    public async Task A_stunt_with_unmet_requirements_gives_nothing()
    {
        var bonuses = new { bonuses = new[] { Make.Flat("Taijutsu", 5) } };
        object Needs(int rank) => new { skills = new[] { new { skill = "Taijutsu", minRank = rank } } };
        var met = await Make.Stunt(_c, bonuses, Needs(30));
        var unmet = await Make.Stunt(_c, bonuses, Needs(31));
        Assert.Equal(5, (await ProfileWith(met, unmet)).Int("stuntBonus"));
    }

    [Fact]
    public async Task Two_enormous_stunts_on_one_stat_do_not_crash()
    {
        var a = await Make.Stunt(_c, new { bonuses = new[] { Make.Flat("Taijutsu", 1e300), Make.Flat("Taijutsu", 1e300) } });
        Assert.True((await ProfileWith(a)).Int("stuntBonus") > 0);
    }
}
