// ---------------------------------------------------------------------------
// KamuiTests.cs
// Kamui "Bend Space" (.claude/docs/known-stunts.md → Kamui): the rules as the
// coordinator settled them. Model tests (merge-aware distance, edge costs,
// mirroring, stale melee) need no HTTP; the rest drive the API.
// Code: Controllers/CombatController.Kamui.cs, Combat/CombatModels.cs
// (EdgeState, EdgeCost, Distance, MergeGroup, RefreshKamui, DropStaleMelee),
// Combat/Rejuvenation.cs (floor), Controllers/CombatController.Healing.cs.
// Not written by the coordinator's list: none; all tests here are new.
// ---------------------------------------------------------------------------

using System.Net;
using System.Text.Json.Nodes;
using FatedToDie.Combat;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

// ── Model rules (no HTTP) ───────────────────────────────────────────────────

public sealed class KamuiRulesTests
{
    private static CombatZone Z(string id, int x, int y) => new()
    {
        Id = id, Label = id, Position = new ZonePosition(x, y),
    };

    private static CombatSession Map(params CombatZone[] zones)
    {
        var s = new CombatSession { Id = "map", Name = "map" };
        s.Zones.AddRange(zones);
        return s;
    }

    private static void Merge(CombatSession s, string a, string b, int delta = -1) =>
        s.KamuiEdges.Add(new KamuiEdge
        {
            Id = Guid.NewGuid().ToString("N"), CasterId = "u", ZoneAId = a, ZoneBId = b, Delta = delta,
        });

    [Fact]
    public void With_no_merges_distance_is_the_old_Manhattan_distance_for_every_pair_on_a_map_with_holes()
    {
        // A map with gaps (no zone at (1,0), (2,2), (0,3)) and walls and raised borders
        var zones = new[] { Z("a", 0, 0), Z("b", 0, 1), Z("c", 1, 1), Z("d", 2, 1), Z("e", 2, 0), Z("f", 3, 3), Z("g", 4, 0) };
        var s = Map(zones);
        s.Zones[1].BorderEast = -1;
        s.Zones[2].BorderAtLeast = 3;
        s.RefreshKamui();
        Assert.False(s.HasMerges);
        foreach (var x in zones)
            foreach (var y in zones)
                Assert.Equal(CombatProfiles.ZoneDistance(x, y), s.Distance(x, y));
    }

    /// <summary>Neither end is merged, but the way between them runs through
    /// three zones that are one.</summary>
    [Fact]
    public void A_merged_group_in_the_middle_shortens_the_distance()
    {
        var s = Map(Z("a", 0, 0), Z("b", 1, 0), Z("c", 2, 0), Z("d", 3, 0), Z("e", 4, 0), Z("f", 0, 1));
        Merge(s, "b", "c");
        Merge(s, "c", "d");
        s.RefreshKamui();
        Assert.Equal(2, s.Distance(s.Zones[0], s.Zones[4]));
        Assert.Equal(2, s.Distance(s.Zones[4], s.Zones[0]));
        Assert.Equal(1, s.Distance(s.Zones[0], s.Zones[5])); // a detour never makes it longer
    }

    [Fact]
    public void A_zone_effect_that_splits_merged_zones_ends_melee_across_them()
    {
        var s = Map(Z("a", 0, 0), Z("b", 1, 0));
        s.Zones[0].EntityIds.Add("x");
        s.Zones[1].EntityIds.Add("y");
        Merge(s, "a", "b");
        s.RefreshKamui();
        s.MeleePairs.Add(new MeleePair { EntityIdA = "x", EntityIdB = "y", DeclaredOnRound = 1 });
        s.RefreshZoneEffects();
        Assert.Single(s.MeleePairs);

        s.ZoneEffects.Add(new ActiveZoneEffect
        {
            Id = "fx", Name = "Spikes", CasterId = "z", ZoneIds = new() { "b" }, ZoneLabel = "b", BorderAtLeast = 4,
        });
        s.RefreshZoneEffects();
        Assert.Empty(s.MeleePairs);
    }

    [Fact]
    public void A_wall_and_a_merge_give_different_answers_on_both_sides()
    {
        var a = Z("a", 0, 0); var b = Z("b", 1, 0); var c = Z("c", 2, 0); var d = Z("d", 3, 0);
        a.BorderEast = -1; b.BorderWest = -1;              // wall between a and b
        var s = Map(a, b, c, d);
        Merge(s, "c", "d");
        s.RefreshKamui();
        Assert.Null(CombatSession.EdgeCost(a, b));          // wall: no crossing at all
        Assert.Null(CombatSession.EdgeBorder(a, b));
        Assert.Equal(0, CombatSession.EdgeCost(c, d));      // merged: free
        Assert.Equal(-1, CombatSession.EdgeBorder(c, d));
        Assert.Equal(-1, CombatSession.EdgeBorder(d, c));   // both sides agree
        Assert.Equal(0, CombatSession.EdgeCost(d, c));
        // Mirrored onto both zones' sides
        Assert.Equal(-1, c.AdjustEast);
        Assert.Equal(-1, d.AdjustWest);
    }

    [Fact]
    public void Walls_are_never_adjusted_and_a_raised_border_is_stretched_by_the_adjustment()
    {
        var a = Z("a", 0, 0); var b = Z("b", 1, 0);
        a.BorderEast = 2; b.BorderWest = 2;
        var s = Map(a, b);
        Merge(s, "a", "b", +1);
        s.RefreshKamui();
        Assert.Equal(1 + 3, CombatSession.EdgeCost(a, b));  // base 2, stretched to 3
    }

    [Fact]
    public void The_effective_border_is_clamped_at_minus_one_after_zone_effects()
    {
        var a = Z("a", 0, 0); var b = Z("b", 1, 0);
        a.BorderEast = 2; b.BorderWest = 2;
        a.BorderAtLeast = 1; b.BorderAtLeast = 1;          // zone effect: raw = 2
        var s = Map(a, b);
        Merge(s, "a", "b", -3);                             // raw 2 − 3 → clamped to −1
        s.RefreshKamui();
        Assert.Equal(0, CombatSession.EdgeCost(a, b));
    }

    [Fact]
    public void A_chain_of_merged_zones_is_one_zone_for_distance()
    {
        var a = Z("a", 0, 0); var b = Z("b", 1, 0); var c = Z("c", 2, 0); var far = Z("far", 5, 0);
        var s = Map(a, b, c, far);
        Merge(s, "a", "b"); Merge(s, "b", "c");
        s.RefreshKamui();
        Assert.Equal(0, s.Distance(a, c));
        Assert.Equal(3, s.Distance(c, far));                 // c→far is 3 zones: nothing merged there
        Assert.Equal(3, s.Distance(a, far));
        Assert.Equal(new[] { "a", "b", "c" }, s.MergeGroup(a).Select(z => z.Id).OrderBy(x => x).ToArray());
    }

    [Fact]
    public void Distance_through_a_merge_around_a_gap_follows_the_merged_group()
    {
        // Gap at (1,0). Group 1 = a(0,0)+b(0,1); group 2 = e(2,0)+d(2,1). Middle c(1,1) is not merged.
        var a = Z("a", 0, 0); var b = Z("b", 0, 1); var c = Z("c", 1, 1); var d = Z("d", 2, 1); var e = Z("e", 2, 0);
        var s = Map(a, b, c, d, e);
        Assert.Equal(2, s.Distance(a, e));                  // no merges: the gap doesn't matter
        Merge(s, "a", "b"); Merge(s, "d", "e");
        s.RefreshKamui();
        Assert.Equal(2, s.Distance(a, e));                  // b→d is 2 zones, c is in the way
        Merge(s, "c", "d");                                  // now c joins group 2
        s.RefreshKamui();
        Assert.Equal(1, s.Distance(a, e));                  // b(0,1)→c(1,1)→... group 2 includes c: b to c is 1
        Assert.Equal(1, s.Distance(b, c));                   // b and c are in different groups, one apart
    }

    [Fact]
    public void Stale_melee_ends_when_a_border_rises_again_and_stays_while_merged()
    {
        var a = Z("a", 0, 0); var b = Z("b", 1, 0); var c = Z("c", 2, 0);
        var s = Map(a, b, c);
        a.EntityIds.Add("u"); b.EntityIds.Add("t"); c.EntityIds.Add("v");
        Merge(s, "a", "b");
        s.RefreshKamui();
        s.MeleePairs.Add(new MeleePair { EntityIdA = "u", EntityIdB = "t", DeclaredOnRound = 1 });
        s.MeleePairs.Add(new MeleePair { EntityIdA = "u", EntityIdB = "v", DeclaredOnRound = 1 });
        s.DropStaleMelee();
        Assert.Single(s.MeleePairs);                        // u–v is not merged: ended; u–t stays
        Assert.Equal("t", s.MeleePairs[0].EntityIdB);
        s.KamuiEdges.Clear();
        s.RefreshKamui();
        s.DropStaleMelee();
        Assert.Empty(s.MeleePairs);                         // the border rose again: u–t ends
    }

    [Fact]
    public void Routes_through_a_merge_cost_nothing_and_a_wall_still_blocks_them()
    {
        var a = Z("a", 0, 0); var b = Z("b", 1, 0); var c = Z("c", 2, 0);
        var s = Map(a, b, c);
        Merge(s, "a", "b");
        s.RefreshKamui();
        Assert.Equal(0, s.CheapestMoveCost(a, b));          // into the merged neighbour: free
        Assert.Equal(0, s.JutsuMoveCost(a, b, 1, 0, false)); // same for a movement jutsu
        Assert.Equal(1, s.JutsuMoveCost(a, c, 2, 0, false)); // the merge is no step, b→c is one
        b.BorderEast = -1; c.BorderWest = -1;               // now a wall between b and c
        Assert.Null(s.JutsuMoveCost(a, c, 2, 0, false));
    }
}

// ── API rules ────────────────────────────────────────────────────────────────

[Collection("api")]
public sealed class KamuiTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    /// <summary>The seeded stunt action as its features carry it.</summary>
    private async Task<int> KamuiJutsu() =>
        await Make.Jutsu(_c, new { effects = new { bendSpace = new { uses = 3 } } }, cp: new[] { 25 });

    private sealed record Field(Make.Fight F, string User, string Other, int Jutsu, string O, string A, string B, string C);

    private CombatEntity Unit(string fightId, string entityId) =>
        app.Services.GetRequiredService<CombatSessionStore>().Get(fightId)!.Entities[entityId];

    private CombatSession Live(string fightId) =>
        app.Services.GetRequiredService<CombatSessionStore>().Get(fightId)!;

    private static async Task<string> Zone(Make.Fight f, string label, int x, int y) =>
        (await f.Http.Post($"{f.Url}/zones", new { label, x, y })).Str("id");

    private static Task<JsonNode> Border(Make.Fight f, string zone, string dir, int value, HttpStatusCode s = OK) =>
        f.Http.Put($"{f.Url}/zones/{zone}/border", new { direction = dir, value }, s);

    private static async Task<string> AddAt(Make.Fight f, string zoneId)
    {
        var ch = await Make.Character(f.Http, new() { ["Athletics"] = 20, ["Physique"] = 40, ["Alertness"] = 10, ["Taijutsu"] = 30 });
        return (await f.Http.Post($"{f.Url}/entities/from-character", new { characterId = ch, zoneId })).Str("id");
    }

    /// <summary>User (Alertness 30, first) and Other (Alertness 5) on zone O at
    /// (0,0); zones A (1,0), B (2,0), C (3,0) in a row; started. The user has
    /// the Kamui action learned.</summary>
    private async Task<Field> Start(int userChakra = 60, params int[] extraJutsu)
    {
        var jutsu = await KamuiJutsu();
        var user = await Make.Character(_c, new()
        {
            ["Alertness"] = 30, ["Athletics"] = 20, ["Physique"] = 40, ["Taijutsu"] = 30, ["Chakra Reserves"] = userChakra,
        });
        var other = await Make.Character(_c, new()
        {
            ["Alertness"] = 5, ["Athletics"] = 10, ["Physique"] = 20, ["Taijutsu"] = 10, ["Chakra Reserves"] = 30,
        });
        await _c.Post($"/api/characters/{user}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);
        foreach (var extra in extraJutsu)
            await _c.Post($"/api/characters/{user}/jutsu", new { jutsuId = extra, level = 1 }, Created);
        await _c.Post($"/api/characters/{other}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);
        var f = await Make.Combat(_c);
        var u = await f.Add(user);
        var o = await f.Add(other);
        var a = await Zone(f, "A", 1, 0);
        var b = await Zone(f, "B", 2, 0);
        var c = await Zone(f, "C", 3, 0);
        await f.Http.Post($"{f.Url}/start");
        return new Field(f, u, o, jutsu, f.ZoneId, a, b, c);
    }

    private static object Ability(int jutsu) => new { kind = "jutsu", jutsuId = jutsu };

    private Task<JsonNode> Open(Field d, string who, bool reflexive = false, HttpStatusCode s = OK) =>
        _c.Post($"{d.F.Url}/entities/{who}/kamui/open", new { ability = Ability(d.Jutsu), reflexive }, s);

    private Task<JsonNode> Bend(Field d, string zoneA, string zoneB, int delta, HttpStatusCode s = OK, string? who = null) =>
        _c.Post($"{d.F.Url}/entities/{who ?? d.User}/kamui/bend", new { zoneAId = zoneA, zoneBId = zoneB, delta }, s);

    private Task<JsonNode> Cancel(Field d, string zoneA, string zoneB, bool force = false, HttpStatusCode s = OK, string? who = null) =>
        _c.Post($"{d.F.Url}/entities/{who ?? d.User}/kamui/cancel", new { zoneAId = zoneA, zoneBId = zoneB, force }, s);

    private async Task<JsonNode> Melee(Field d, string a, string b, HttpStatusCode s = OK) =>
        await _c.Post($"{d.F.Url}/melee", new { entityIdA = a, entityIdB = b }, s);

    // ── Opening ──────────────────────────────────────────────────────────────

    [Fact]
    public async Task Opening_costs_25_CP_and_one_stress_and_gives_three_uses()
    {
        var d = await Start();
        var before = Unit(d.F.Id, d.User).ChakraCurrent;
        var r = await Open(d, d.User);
        Assert.Equal(3, r["uses"]!.GetValue<int>());
        var u = Unit(d.F.Id, d.User);
        Assert.Equal(before - 25, u.ChakraCurrent);
        Assert.Equal(1, u.PhysicalStress.Filled.Count(x => x));
        Assert.Equal(1, u.KamuiBacklash);
        Assert.Equal(0, u.KamuiIgnored);
        Assert.Empty(u.PendingStress);
    }

    [Fact]
    public async Task Opening_off_turn_needs_reflexive()
    {
        var d = await Start();
        await Open(d, d.Other, reflexive: false, s: Conflict);
        Assert.Equal(0, Unit(d.F.Id, d.Other).KamuiUses);
        await Open(d, d.Other, reflexive: true);
        Assert.Equal(3, Unit(d.F.Id, d.Other).KamuiUses);
    }

    [Fact]
    public async Task Opening_twice_and_short_chakra_are_refused_and_spend_nothing()
    {
        var d = await Start();
        await Open(d, d.User);
        var chakra = Unit(d.F.Id, d.User).ChakraCurrent;
        var stress = Unit(d.F.Id, d.User).PhysicalStress.Filled.Count(x => x);
        await Open(d, d.User, s: Conflict);
        Assert.Equal(chakra, Unit(d.F.Id, d.User).ChakraCurrent);
        Assert.Equal(stress, Unit(d.F.Id, d.User).PhysicalStress.Filled.Count(x => x));

        var poor = await Start();
        Unit(poor.F.Id, poor.User).ChakraCurrent = 10;     // less than the 25 CP
        await Open(poor, poor.User, s: Conflict);
        Assert.Equal(0, Unit(poor.F.Id, poor.User).KamuiUses);
        Assert.Equal(0, Unit(poor.F.Id, poor.User).KamuiBacklash);
    }

    [Fact]
    public async Task Backlash_that_does_not_fit_is_ignored_with_no_consequence()
    {
        var d = await Start();
        var u = Unit(d.F.Id, d.User);
        for (int i = 0; i < u.PhysicalStress.Filled.Length; i++) u.PhysicalStress.Filled[i] = true;
        await Open(d, d.User);
        Assert.Equal(0, u.KamuiBacklash);
        Assert.Equal(1, u.KamuiIgnored);
        Assert.Empty(u.PendingStress);                       // no pending stress, so no Consequence
        Assert.Contains(Live(d.F.Id).Log, l => l.Text.Contains("ignored"));
    }

    // ── Bending ──────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_stretch_raises_the_border_on_one_edge_next_to_the_user_and_costs_a_use()
    {
        var d = await Start();
        await Open(d, d.User);
        var r = await Bend(d, d.O, d.A, +1);
        Assert.Equal(2, r["uses"]!.GetValue<int>());
        Assert.Equal(1, Live(d.F.Id).Zones.Single(z => z.Id == d.O).AdjustEast);
        Assert.Equal(1, Live(d.F.Id).Zones.Single(z => z.Id == d.A).AdjustWest);   // mirrored
    }

    [Fact]
    public async Task A_compress_merges_two_zones_so_crossing_costs_nothing()
    {
        var d = await Start();
        await Open(d, d.User);
        var before = Unit(d.F.Id, d.User).MovementRemaining;
        await Bend(d, d.O, d.A, -1);
        var move = await _c.Post($"{d.F.Url}/entities/{d.User}/move", new { zoneId = d.A }, OK);
        Assert.Equal(0, move["cost"]!.GetValue<int>());
        Assert.Equal(before, Unit(d.F.Id, d.User).MovementRemaining);
    }

    [Fact]
    public async Task Compressing_a_merged_edge_is_refused_and_spends_no_use()
    {
        var d = await Start();
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);
        await Bend(d, d.O, d.A, -1, s: Conflict);
        Assert.Equal(2, Unit(d.F.Id, d.User).KamuiUses);
    }

    [Fact]
    public async Task A_wall_cannot_be_changed_and_spends_no_use()
    {
        var d = await Start();
        await Border(d.F, d.O, "E", -1);
        await Open(d, d.User);
        await Bend(d, d.O, d.A, +1, s: Conflict);
        await Bend(d, d.O, d.A, -1, s: Conflict);
        Assert.Equal(3, Unit(d.F.Id, d.User).KamuiUses);
    }

    [Fact]
    public async Task An_edge_far_from_the_user_is_refused_and_spends_no_use()
    {
        var d = await Start();
        await Open(d, d.User);
        await Bend(d, d.B, d.C, +1, s: Conflict);            // neither zone is next to the user's zone O
        Assert.Equal(3, Unit(d.F.Id, d.User).KamuiUses);
    }

    [Fact]
    public async Task Uses_run_out_after_three_and_a_fourth_is_refused()
    {
        var d = await Start();
        await Open(d, d.User);
        for (int i = 0; i < 3; i++) await Bend(d, d.O, d.A, +1);
        await Bend(d, d.O, d.A, +1, s: Conflict);
        Assert.Equal(0, Unit(d.F.Id, d.User).KamuiUses);
    }

    [Fact]
    public async Task Bending_while_closed_is_refused()
    {
        var d = await Start();
        await Bend(d, d.O, d.A, +1, s: Conflict);
    }

    [Fact]
    public async Task Uses_expire_at_the_users_next_turn_and_the_changes_stay_for_the_fight()
    {
        var d = await Start();
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);
        await _c.Post($"{d.F.Url}/next-turn");               // → Other's turn: Kamui stays open off-turn
        Assert.Equal(2, Unit(d.F.Id, d.User).KamuiUses);
        await _c.Post($"{d.F.Url}/next-turn");               // → user's turn again: uses lapse
        Assert.Equal(0, Unit(d.F.Id, d.User).KamuiUses);
        await Bend(d, d.O, d.A, +1, s: Conflict);
        Assert.Equal(-1, Live(d.F.Id).Zones.Single(z => z.Id == d.O).AdjustEast);   // compress still in force
    }

    [Fact]
    public async Task Ending_the_round_by_hand_closes_Kamui_for_whoever_acts_next()
    {
        var d = await Start();
        await Open(d, d.User);
        await _c.Post($"{d.F.Url}/end-round");
        var live = Live(d.F.Id);
        Assert.Equal(live.CurrentEntityId == d.User ? 0 : 3, Unit(d.F.Id, d.User).KamuiUses);
        Assert.Equal(d.User, live.CurrentEntityId); // the user goes first, so the case above is the closing one
    }

    // ── Cancelling ───────────────────────────────────────────────────────────

    [Fact]
    public async Task Cancelling_is_free_and_removes_only_the_users_change()
    {
        var d = await Start();
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);
        var chakra = Unit(d.F.Id, d.User).ChakraCurrent;
        var stress = Unit(d.F.Id, d.User).PhysicalStress.Filled.Count(x => x);
        var uses = Unit(d.F.Id, d.User).KamuiUses;
        var r = await Cancel(d, d.O, d.A);
        Assert.Equal(1, r["removed"]!.GetValue<int>());
        Assert.Equal(chakra, Unit(d.F.Id, d.User).ChakraCurrent);
        Assert.Equal(stress, Unit(d.F.Id, d.User).PhysicalStress.Filled.Count(x => x));
        Assert.Equal(uses, Unit(d.F.Id, d.User).KamuiUses);
        Assert.Equal(0, Live(d.F.Id).Zones.Single(z => z.Id == d.O).AdjustEast);
    }

    [Fact]
    public async Task Another_unit_cannot_cancel_the_users_change_but_the_GM_can()
    {
        var d = await Start();
        await Open(d, d.User);
        await Bend(d, d.O, d.A, +1);
        await Cancel(d, d.O, d.A, who: d.Other, s: Conflict);
        await Cancel(d, d.O, d.A, force: true, who: d.Other);
        Assert.Equal(0, Live(d.F.Id).Zones.Single(z => z.Id == d.O).AdjustEast);
    }

    [Fact]
    public async Task Cancelling_a_merge_ends_melee_between_units_that_are_no_longer_together()
    {
        var d = await Start();
        var t = await AddAt(d.F, d.A);
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);
        await Melee(d, d.User, t);
        Assert.Single(Live(d.F.Id).MeleePairs);
        await Cancel(d, d.O, d.A);
        Assert.Empty(Live(d.F.Id).MeleePairs);
    }

    // ── Distance, melee, zones ───────────────────────────────────────────────

    [Fact]
    public async Task A_melee_attack_across_a_merge_is_allowed_and_refused_without_it()
    {
        var d = await Start();
        var t = await AddAt(d.F, d.A);
        var body = new { ability = new { kind = "skill", name = "Taijutsu" }, targetEntityId = t, reflexive = true };
        await _c.Post($"{d.F.Url}/entities/{d.User}/attack", body, Conflict);
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);
        await _c.Post($"{d.F.Url}/entities/{d.User}/attack", body, OK);
    }

    [Fact]
    public async Task A_ranged_jutsu_across_a_merge_reaches_the_zone_beyond()
    {
        var ranged = await Make.Jutsu(_c, null, cp: new[] { 0 }, tags: new[] { "atk:Ranged", "range:1" });
        var d = await Start(extraJutsu: ranged);
        var t = await AddAt(d.F, d.B);                       // two zones from O normally
        var body = new { ability = Ability(ranged), targetEntityId = t, reflexive = true };
        await _c.Post($"{d.F.Url}/entities/{d.User}/attack", body, Conflict);
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);                         // O+A are one zone, so B is one zone away
        await _c.Post($"{d.F.Url}/entities/{d.User}/attack", body, OK);
    }

    [Fact]
    public async Task Units_in_merged_zones_can_engage_in_melee_and_moving_within_the_group_keeps_it()
    {
        var d = await Start();
        var t = await AddAt(d.F, d.A);
        await Melee(d, d.User, t, s: BadRequest);            // different zones, not merged yet
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);
        await Melee(d, d.User, t);
        var move = await _c.Post($"{d.F.Url}/entities/{d.User}/move", new { zoneId = d.A }, OK);
        Assert.Equal(0, move["cost"]!.GetValue<int>());
        Assert.Single(Live(d.F.Id).MeleePairs);             // still in the same zone: melee holds
    }

    [Fact]
    public async Task Leaving_the_merged_group_breaks_melee()
    {
        var d = await Start();
        var t = await AddAt(d.F, d.A);
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);
        await Melee(d, d.User, t);
        await _c.Post($"{d.F.Url}/entities/{d.User}/move", new { zoneId = d.B, force = true }, OK);
        Assert.Empty(Live(d.F.Id).MeleePairs);
    }

    [Fact]
    public async Task A_zone_attack_catches_the_whole_merged_group_and_still_demands_everyone_unless_forced()
    {
        var area = await Make.Jutsu(_c, null, cp: new[] { 0 }, tags: new[] { "atk:Area", "range:2" });
        var d = await Start(extraJutsu: area);
        var t = await AddAt(d.F, d.A);
        await Open(d, d.User);
        await Bend(d, d.O, d.A, -1);                         // O is merged into A's zone
        // "Other" stands on O: part of the zone group, so it's caught and must be named
        var body = (bool force) => new
        {
            ability = Ability(area), zoneId = d.A, effect = 1, force, reflexive = true,
            targets = new[] { new { entityId = t, defence = (object?)null, modifier = 0 } },
        };
        await _c.Post($"{d.F.Url}/entities/{d.User}/area-attack", body(false), Conflict);
        await _c.Post($"{d.F.Url}/entities/{d.User}/area-attack", body(true), OK);
    }

    // ── Healing and the backlash floor ───────────────────────────────────────

    [Fact]
    public async Task Rapid_Rejuvenation_stops_at_the_backlash_and_refuses_when_only_backlash_is_left()
    {
        var jutsu = await Make.Jutsu(_c, new { effects = new { rejuvenate = new { minLevel = 1 } } }, cp: new[] { 0 },
            tags: new[] { "role:Buff", "range:Melee" });
        var healerChar = await Make.Character(_c, new()
        {
            ["Medical Ninjutsu"] = 40, ["Alertness"] = 30, ["Physique"] = 40, ["Taijutsu"] = 20, ["Chakra Reserves"] = 60,
        });
        var patientChar = await Make.Character(_c, new()
        {
            ["Medical Ninjutsu"] = 5, ["Alertness"] = 5, ["Physique"] = 40, ["Taijutsu"] = 5, ["Chakra Reserves"] = 30,
        });
        await _c.Post($"/api/characters/{healerChar}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);
        var f = await Make.Combat(_c);
        var healer = await f.Add(healerChar);
        var patient = await f.Add(patientChar);
        await f.Http.Post($"{f.Url}/start");

        var p = Unit(f.Id, patient);
        for (int i = 0; i < p.PhysicalStress.Filled.Length; i++) p.PhysicalStress.Filled[i] = i < 3;
        p.KamuiBacklash = 2;
        var heal = () => _c.Post($"{f.Url}/entities/{healer}/rejuvenate",
            new { ability = Ability(jutsu), targetEntityId = patient, modifier = 500 });

        var r = await heal();
        Assert.Equal(1, r["cleared"]!.GetValue<int>());      // 3 → 2 and no further
        Assert.Equal(2, r["stress"]!.GetValue<int>());
        Assert.Equal(2, p.PhysicalStress.Filled.Count(x => x));

        var standardBefore = Unit(f.Id, healer).ActionsLeft.Standard;
        await _c.Post($"{f.Url}/entities/{healer}/rejuvenate",
            new { ability = Ability(jutsu), targetEntityId = patient, modifier = 500 }, Conflict);
        Assert.Equal(standardBefore, Unit(f.Id, healer).ActionsLeft.Standard);   // nothing spent
    }

    // ── Casting ──────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_cast_endpoint_refuses_Bend_Space()
    {
        var d = await Start();
        await _c.Post($"{d.F.Url}/entities/{d.User}/cast", new { jutsuId = d.Jutsu, targetEntityId = d.User, effect = 1 }, Conflict);
    }
}
