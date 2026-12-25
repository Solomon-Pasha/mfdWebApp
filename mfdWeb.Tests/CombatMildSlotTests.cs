// ---------------------------------------------------------------------------
// CombatMildSlotTests.cs
// Mild Consequence slots in a fight (rules: Stress Tracks table — one Mild
// slot per track, plus one more at key skill 60+ and every 20 after). Physical
// slots come from Physique, mental from Resolve. Moderate and Severe stay one
// each per track. Absorb (POST .../absorb) is the only place they are taken.
// ---------------------------------------------------------------------------

using System.Text.Json.Nodes;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class CombatMildSlotTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static Dictionary<string, int> SkillsWith(int physique, int resolve = 10) => new()
        { ["Taijutsu"] = 30, ["Athletics"] = 10, ["Physique"] = physique, ["Resolve"] = resolve, ["Alertness"] = 10, ["Chakra Reserves"] = 20 };

    private static object Mild(string text) => new { severity = "Mild", text };
    private static object Severe(string text) => new { severity = "Severe", text };
    private static object Moderate(string text) => new { severity = "Moderate", text };

    /// <summary>An attack that overflows the target's physical track: 9 stress
    /// (stressCap) against Physique boxes of 4 (59 / 60), 5 (80) or 6 (100).</summary>
    private async Task<(Make.Fight F, string Attacker, string Target, string Pending, int Jutsu)> Overflow(int physique, int resolve = 10, string[]? tags = null, int stressCap = 9)
    {
        var jutsu = await Make.Jutsu(_c, type: "Attack", cp: new[] { 3 }, tags: tags ?? new[] { "atk:Ranged", "range:Zone" });
        var a = (await _c.Post("/api/characters", Make.CharacterBody(skills: SkillsWith(40), aspects: new() { "Fierce" }), Created)).Str("id");
        await _c.Post($"/api/characters/{a}/jutsu", new { jutsuId = jutsu, level = 30 }, Created);
        var t = await Make.Character(_c, SkillsWith(physique, resolve));

        var id = (await _c.Post("/api/combat", new { name = "Mild slots", isCanonical = true }, Created)).Str("id");
        var zone = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var f = new Make.Fight(_c, id, zone);
        var (ea, et) = (await f.Add(a), await f.Add(t));
        await _c.Post($"{f.Url}/start");
        await _c.Post($"{f.Url}/entities/{ea}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = et, effect = 1, attackerModifier = 500,
            stressCap = stressCap, force = true, attackerInvokes = new[] { new { sheetAspect = "Fierce" } },
        });
        var pending = (await f.Entity(et))["pendingStress"]![0]!.Str("id");
        return (f, ea, et, pending, jutsu);
    }

    [Fact]
    public async Task Physique_59_has_one_mild_slot_and_a_second_mild_is_refused()
    {
        var (f, _, t, pending, _) = await Overflow(59);
        var entity = await f.Entity(t);
        Assert.Equal(1, entity["physicalMildSlots"]!.GetValue<int>());
        var refused = await _c.Post($"{f.Url}/entities/{t}/absorb",
            new { pendingId = pending, consequences = new[] { Mild("Bruise"), Mild("Scrape") } }, Conflict);
        Assert.Equal("slot", refused.Str("reason"));
        Assert.Contains("Mild slot", refused.Str("message"));
    }

    [Fact]
    public async Task Physique_60_takes_two_mild_and_refuses_a_third()
    {
        var (f, _, t, pending, _) = await Overflow(60);
        Assert.Equal(2, (await f.Entity(t))["physicalMildSlots"]!.GetValue<int>());
        var refused = await _c.Post($"{f.Url}/entities/{t}/absorb",
            new { pendingId = pending, consequences = new[] { Mild("A"), Mild("B"), Mild("C") } }, Conflict);
        Assert.Equal("slot", refused.Str("reason"));
    }

    [Fact]
    public async Task Physique_80_takes_three_mild_in_one_request()
    {
        var (f, _, t, pending, _) = await Overflow(80);
        Assert.Equal(3, (await f.Entity(t))["physicalMildSlots"]!.GetValue<int>());
        // 9 stress − 3 × 2 = 3, which fits the 5-box track
        await _c.Post($"{f.Url}/entities/{t}/absorb",
            new { pendingId = pending, consequences = new[] { Mild("A"), Mild("B"), Mild("C") } });
        var mild = (await f.Entity(t))["consequences"]!.AsArray()
            .Count(c => c!.Str("severity") == "Mild" && c!.Str("track") == "Physical");
        Assert.Equal(3, mild);
    }

    [Fact]
    public async Task Mental_slots_come_from_resolve_not_physique()
    {
        var (f, _, t, _, _) = await Overflow(59, resolve: 80);
        var entity = await f.Entity(t);
        Assert.Equal(1, entity["physicalMildSlots"]!.GetValue<int>());
        Assert.Equal(3, entity["mentalMildSlots"]!.GetValue<int>());
    }

    [Fact]
    public async Task Mental_overflow_takes_several_mild_on_the_mental_track()
    {
        // Physique 10 (2 boxes, 1 Mild slot) and Resolve 80 (5 boxes, 3 Mild slots)
        var (f, _, t, pending, _) = await Overflow(10, resolve: 80, tags: new[] { "atk:Mental", "range:Zone" });
        var entity = await f.Entity(t);
        Assert.Equal(1, entity["physicalMildSlots"]!.GetValue<int>());
        Assert.Equal(3, entity["mentalMildSlots"]!.GetValue<int>());

        // 9 mental stress − 3 × 2 = 3, which fits the 5-box mental track
        await _c.Post($"{f.Url}/entities/{t}/absorb",
            new { pendingId = pending, consequences = new[] { Mild("A"), Mild("B"), Mild("C") } });
        var consequences = (await f.Entity(t))["consequences"]!.AsArray();
        Assert.Equal(3, consequences.Count(c => c!.Str("severity") == "Mild" && c!.Str("track") == "Mental"));
        Assert.DoesNotContain(consequences, c => c!.Str("track") == "Physical");
    }

    [Fact]
    public async Task Extra_mild_from_the_sheet_only_refuse_a_new_mild()
    {
        // Physique 80 takes three Mild and commits them to the sheet
        var (f1, a, t, pending, jutsu) = await Overflow(80);
        await _c.Post($"{f1.Url}/entities/{t}/absorb",
            new { pendingId = pending, consequences = new[] { Mild("A"), Mild("B"), Mild("C") } });
        await _c.Post($"{f1.Url}/end");
        await _c.Post($"{f1.Url}/commit");
        var charT = (await f1.Entity(t))["characterId"]!.GetValue<string>();
        var charA = (await f1.Entity(a))["characterId"]!.GetValue<string>();

        // Physique drops to 60: two Mild slots, but three Mild on the sheet
        await _c.Put($"/api/characters/{charT}", new { name = "Dropped", isCivilian = false, skills = SkillsWith(60) });

        var id = (await _c.Post("/api/combat", new { name = "Rematch", isCanonical = true }, Created)).Str("id");
        var zone = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var f2 = new Make.Fight(_c, id, zone);
        var (ea, et) = (await f2.Add(charA), await f2.Add(charT));
        await _c.Post($"{f2.Url}/start");
        // stressCap 7 leaves 3 after a Severe (−4), which fits the 4-box track
        await _c.Post($"{f2.Url}/entities/{ea}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = et, effect = 1, attackerModifier = 500,
            stressCap = 7, force = true,
        });
        var pending2 = (await f2.Entity(et))["pendingStress"]![0]!.Str("id");
        Assert.Equal(3, (await f2.Entity(et))["consequences"]!.AsArray().Count(c => c!.Str("severity") == "Mild"));

        // Three Mild are already on the entity, so adding one is refused…
        var refused = await _c.Post($"{f2.Url}/entities/{et}/absorb",
            new { pendingId = pending2, consequences = new[] { Mild("New") } }, Conflict);
        Assert.Equal("slot", refused.Str("reason"));

        // …but a Severe alone works on the same pending
        await _c.Post($"{f2.Url}/entities/{et}/absorb",
            new { pendingId = pending2, consequences = new[] { Severe("Broken Arm") } });
        Assert.Empty((await f2.Entity(et))["pendingStress"]!.AsArray());
    }

    [Fact]
    public async Task Two_moderate_in_one_request_is_a_bad_request()
    {
        var (f, _, t, pending, _) = await Overflow(80);
        await _c.Post($"{f.Url}/entities/{t}/absorb",
            new { pendingId = pending, consequences = new[] { Moderate("A"), Moderate("B") } }, BadRequest);
    }

    [Fact]
    public async Task A_mild_already_on_the_sheet_uses_a_slot_in_the_next_fight()
    {
        // Fight 1 at Physique 60 (2 Mild slots): Severe + Mild fits the 4-box track
        var (f1, a, t, pending, jutsu) = await Overflow(60);
        await _c.Post($"{f1.Url}/entities/{t}/absorb", new { pendingId = pending, consequences = new[] { Severe("Broken Arm"), Mild("Bruise") } });
        await _c.Post($"{f1.Url}/end");
        await _c.Post($"{f1.Url}/commit");

        // Fight 2: the Mild from the sheet takes one of the two slots
        var id = (await _c.Post("/api/combat", new { name = "Rematch", isCanonical = true }, Created)).Str("id");
        var zone = (await _c.Post($"/api/combat/{id}/zones", new { label = "A", x = 0, y = 0 })).Str("id");
        var f2 = new Make.Fight(_c, id, zone);
        var charA = (await f1.Entity(a))["characterId"]!.GetValue<string>();
        var charT = (await f1.Entity(t))["characterId"]!.GetValue<string>();
        var (ea, et) = (await f2.Add(charA), await f2.Add(charT));
        await _c.Post($"{f2.Url}/start");
        await _c.Post($"{f2.Url}/entities/{ea}/attack", new
        {
            ability = new { kind = "jutsu", jutsuId = jutsu }, targetEntityId = et,
            effect = 1, attackerModifier = 500, stressCap = 9, force = true,
        });
        var pending2 = (await f2.Entity(et))["pendingStress"]![0]!.Str("id");
        var refused = await _c.Post($"{f2.Url}/entities/{et}/absorb",
            new { pendingId = pending2, consequences = new[] { Mild("A"), Mild("B") } }, Conflict);
        Assert.Equal("slot", refused.Str("reason"));
    }

    [Fact]
    public async Task Two_mild_saved_from_a_fight_both_reach_the_sheet()
    {
        var (f, _, t, pending, _) = await Overflow(80);
        await _c.Post($"{f.Url}/entities/{t}/absorb", new { pendingId = pending, consequences = new[] { Mild("Bruise"), Mild("Scrape") } });
        await _c.Post($"{f.Url}/end");
        await _c.Post($"{f.Url}/commit");

        var charT = (await f.Entity(t))["characterId"]!.GetValue<string>();
        var sheet = await _c.Get($"/api/characters/{charT}");
        var active = sheet["physicalConsequences"]!["active"]!.AsArray();
        Assert.Equal(2, active.Count(c => c!.Str("severity") == "Mild"));
        Assert.Equal(2, sheet["physicalConsequences"]!["mildUsed"]!.GetValue<int>());
    }
}
