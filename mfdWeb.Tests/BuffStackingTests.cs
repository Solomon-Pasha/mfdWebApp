// Buff Stacking (Combat/BuffStacking.cs; rules.md "Buff Stacking"): which
// buffs one roll may use, given the combination stunts the roller owns.
// Dice are not involved: these assert on the chosen set and on the itemised
// roll terms from CombatEntity.BuffTerms.

using FatedToDie.Combat;
using Xunit;

namespace FatedToDie.Tests;

public sealed class BuffStackingTests
{
    private static ActiveBuff Buff(string name, int? jutsuId = null, string caster = "e", params string[] elements) => new()
    {
        Id = $"{caster}-{name}",
        SourceName = name,
        JutsuId = jutsuId,
        CasterId = caster,
        SourceElements = elements.ToList(),
        Skills = new() { "Taijutsu" },
        Bonus = 1,
    };

    private static ComboPart Jutsu(int id, string? element = null, string label = "") => new("jutsu", id, element, label);
    private static ComboPart Element(string element) => new("element", null, element, element);
    private static ComboPart Other(string label) => new("other", null, null, label);

    private static List<(ActiveBuff Buff, int Value)> Cands(params (ActiveBuff b, int v)[] xs) => xs.ToList();

    private static List<string> Names(List<(ActiveBuff Buff, int Value)> set) =>
        set.Select(x => x.Buff.SourceName).OrderBy(n => n).ToList();

    [Fact]
    public void Without_stunts_only_the_strongest_buff_counts()
    {
        var a = Buff("A", 1); var b = Buff("B", 2);
        Assert.Equal(new[] { "A" }, Names(BuffStacking.Choose(Cands((a, 5), (b, 4)), new List<List<ComboPart>>())));
    }

    [Fact]
    public void Two_weaker_buffs_with_a_pair_stunt_beat_one_stronger_buff()
    {
        var a = Buff("A", 1); var b = Buff("B", 2); var c = Buff("C", 3);
        var owned = new List<List<ComboPart>> { new() { Other("A"), Other("B") } };
        var set = BuffStacking.Choose(Cands((a, 3), (b, 3), (c, 5)), owned);
        Assert.Equal(new[] { "A", "B" }, Names(set));
    }

    [Fact]
    public void A_pair_without_its_stunt_does_not_stack()
    {
        var a = Buff("A", 1); var b = Buff("B", 2); var c = Buff("C", 3);
        var owned = new List<List<ComboPart>> { new() { Other("A"), Other("X") } };
        Assert.Equal(new[] { "C" }, Names(BuffStacking.Choose(Cands((a, 3), (b, 3), (c, 5)), owned)));
    }

    [Fact]
    public void Three_buffs_with_all_pairs_and_the_triple_stack()
    {
        var a = Buff("A", 1); var b = Buff("B", 2); var c = Buff("C", 3);
        var owned = new List<List<ComboPart>>
        {
            new() { Other("A"), Other("B") },
            new() { Other("A"), Other("C") },
            new() { Other("B"), Other("C") },
            new() { Other("A"), Other("B"), Other("C") },
        };
        var set = BuffStacking.Choose(Cands((a, 4), (b, 4), (c, 4)), owned);
        Assert.Equal(3, set.Count);
        Assert.Equal(12, set.Sum(x => x.Value));
    }

    [Fact]
    public void Three_buffs_without_the_triple_fall_back_to_the_best_pair()
    {
        var a = Buff("A", 1); var b = Buff("B", 2); var c = Buff("C", 3);
        var owned = new List<List<ComboPart>>
        {
            new() { Other("A"), Other("B") },
            new() { Other("A"), Other("C") },
            new() { Other("B"), Other("C") },
        };
        var set = BuffStacking.Choose(Cands((a, 4), (b, 4), (c, 4)), owned);
        Assert.Equal(2, set.Count);
        Assert.Equal(8, set.Sum(x => x.Value));
    }

    [Fact]
    public void Three_buffs_missing_one_pair_fall_back_to_the_best_allowed_set()
    {
        var a = Buff("A", 1); var b = Buff("B", 2); var c = Buff("C", 3);
        var owned = new List<List<ComboPart>>
        {
            new() { Other("A"), Other("B") },
            new() { Other("A"), Other("C") },
            new() { Other("A"), Other("B"), Other("C") },
        };
        var set = BuffStacking.Choose(Cands((a, 4), (b, 4), (c, 4)), owned);
        Assert.Equal(2, set.Count);
        Assert.Contains(set, x => x.Buff.SourceName == "A");
        Assert.DoesNotContain(set, x => x.Buff.SourceName == "B" && set.Any(y => y.Buff.SourceName == "C"));
    }

    [Fact]
    public void Two_buffs_of_one_element_never_stack_even_with_a_stunt()
    {
        var a = Buff("Fire A", 1, "e", "Fire"); var b = Buff("Fire B", 2, "e", "Fire");
        var owned = new List<List<ComboPart>> { new() { Other("Fire A"), Other("Fire B") } };
        Assert.Single(BuffStacking.Choose(Cands((a, 5), (b, 5)), owned));
    }

    [Fact]
    public void An_element_part_covers_any_jutsu_of_that_element()
    {
        var water = Buff("Water Whip", 1, "e", "Water"); var boots = Buff("Rocket Boots", 2, "e");
        var owned = new List<List<ComboPart>> { new() { Element("Water"), Other("Rocket Boots") } };
        Assert.Equal(2, BuffStacking.Choose(Cands((water, 6), (boots, 4)), owned).Count);
    }

    [Fact]
    public void An_elemental_jutsu_part_covers_other_jutsu_of_its_element()
    {
        var lightning = Buff("Overdrive", 9, "e", "Lightning");
        var pkh = Buff("Pantokrator's Hammer", 3, "e");
        var owned = new List<List<ComboPart>> { new() { Jutsu(1, "Lightning"), Other("Pantokrator's Hammer") } };
        Assert.Equal(2, BuffStacking.Choose(Cands((lightning, 6), (pkh, 4)), owned).Count);
    }

    [Fact]
    public void A_non_elemental_jutsu_part_covers_only_itself()
    {
        var other = Buff("Jutsu Eight", 8, "e");
        var shield = Buff("Shield", null, "e");
        var owned = new List<List<ComboPart>> { new() { Jutsu(7), Other("Shield") } };
        Assert.Equal(new[] { "Jutsu Eight" }, Names(BuffStacking.Choose(Cands((other, 5), (shield, 3)), owned)));

        var same = Buff("Jutsu Seven", 7, "e");
        Assert.Equal(2, BuffStacking.Choose(Cands((same, 3), (shield, 3)), owned).Count);
    }

    [Fact]
    public void Buffs_from_one_jutsu_count_once()
    {
        var first = Buff("Jutsu One", 1); var second = Buff("Jutsu One", 1);
        var z = Buff("Zed", 2);
        var owned = new List<List<ComboPart>> { new() { Jutsu(1), Other("Zed") } };
        var set = BuffStacking.Choose(Cands((first, 5), (second, 4), (z, 3)), owned);
        Assert.Equal(2, set.Count);
        Assert.Equal(8, set.Sum(x => x.Value));
    }

    [Fact]
    public void Ties_prefer_fewer_buffs()
    {
        // A + B = 6 with the pair stunt, C alone = 6: the single buff wins
        var a = Buff("A", 1); var b = Buff("B", 2); var c = Buff("C", 3);
        var owned = new List<List<ComboPart>> { new() { Other("A"), Other("B") } };
        Assert.Equal(new[] { "C" }, Names(BuffStacking.Choose(Cands((a, 4), (b, 2), (c, 6)), owned)));
    }

    [Fact]
    public void Buffs_of_zero_or_less_are_not_candidates()
    {
        var a = Buff("A", 1);
        Assert.Empty(BuffStacking.Choose(Cands((a, 0)), new List<List<ComboPart>>()));
    }

    private static CombatEntity Holder(string id, List<ActiveBuff> buffs, List<List<ComboPart>>? owned = null) => new()
    {
        Id = id, CharacterId = "c", Name = id,
        PhysicalStress = new StressTrack { BoxCount = 2, Filled = new bool[2] },
        MentalStress = new StressTrack { BoxCount = 2, Filled = new bool[2] },
        Buffs = buffs,
        OwnedCombinations = owned ?? new(),
    };

    private static readonly AbilityProfile Taijutsu = CombatProfiles.ForSkill("Taijutsu", 30, new[] { "atk:Melee", "def:Melee" });

    [Fact]
    public void BuffTerms_gives_each_chosen_buff_its_own_term_and_every_debuff_applies()
    {
        var a = Buff("A", 1); var b = Buff("B", 2);
        var debuff = Buff("Weak", 3); debuff.Bonus = -2;
        var owner = Holder("owner", new() { a, b, debuff }, new() { new() { Other("A"), Other("B") } });
        var terms = owner.BuffTerms(Taijutsu);
        Assert.Equal(new[] { "A", "B", "Weak" }, terms.Select(t => t.Label).OrderBy(l => l).ToArray());
        Assert.Equal(1 + 1 - 2, terms.Sum(t => t.Value));
    }

    [Fact]
    public void The_target_owning_the_stunt_helps_its_own_defence_but_not_the_attackers_roll()
    {
        var a = Buff("A", 1); var b = Buff("B", 2);
        var attacker = Holder("attacker", new() { a, b });
        var defender = Holder("defender", new() { a, b }, new() { new() { Other("A"), Other("B") } });
        Assert.Single(attacker.BuffTerms(Taijutsu));
        Assert.Equal(2, defender.BuffTerms(Taijutsu).Count);
    }
}
