// Stunts tab: /api/stunts — CRUD, visibility, access, requirement and
// combination rules (rules: Stunts; Buff Stacking).

using System.Net;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class StuntCrudTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private async Task Refused(object body, string reason) =>
        Assert.Equal(reason, (await _c.Post("/api/stunts", body, Conflict)).Str("reason"));

    [Fact]
    public async Task Create_read_update_delete()
    {
        var name = Unique("Stunt");
        var id = (await _c.Post("/api/stunts", Make.StuntBody(name, 25), Created)).Int("id");
        Assert.Equal(25, (await _c.Get($"/api/stunts/{id}")).Int("xpCost"));
        Assert.Contains((await _c.Get("/api/stunts")).AsArray(), s => s!.Int("id") == id);

        await _c.Put($"/api/stunts/{id}", Make.StuntBody(name + " II", 0));
        var read = await _c.Get($"/api/stunts/{id}");
        Assert.Equal(name + " II", read.Str("name"));
        Assert.Equal(0, read.Int("xpCost"));

        await _c.Delete($"/api/stunts/{id}");
        await _c.Get($"/api/stunts/{id}", NotFound);
    }

    [Fact]
    public async Task Others_see_it_only_once_granted()
    {
        var id = await Make.Stunt(_c);
        await app.Bob.Get($"/api/stunts/{id}", NotFound);
        await app.Admin.Get($"/api/stunts/{id}");
        await _c.Post($"/api/stunts/{id}/access", new { playerId = TestApp.BobId });
        await app.Bob.Get($"/api/stunts/{id}");
        Assert.Contains(TestApp.BobId, (await _c.Get($"/api/stunts/{id}/access")).ToJsonString());
        await _c.Delete($"/api/stunts/{id}/access/{TestApp.BobId}");
        await app.Bob.Get($"/api/stunts/{id}", NotFound);
        await app.Anonymous.Get("/api/stunts", Unauthorized);
    }

    [Fact]
    public async Task Name_and_cost_refusals()
    {
        var name = Unique("Stunt");
        await _c.Post("/api/stunts", Make.StuntBody(name), Created);
        await Refused(Make.StuntBody(name), "name-taken");
        await Refused(Make.StuntBody(Unique("S"), -1), "negative-cost");
        await Refused(Make.StuntBody(Unique("S"), int.MinValue), "negative-cost");
        await _c.Post("/api/stunts", Make.StuntBody(" "), BadRequest);
        await _c.Post("/api/stunts", Make.StuntBody(Unique("S"), int.MaxValue), Created);
    }

    [Fact]
    public async Task Five_hundred_bonuses_to_one_skill_round_trip()
    {
        var effect = new { bonuses = Enumerable.Range(1, 500).Select(i => Make.Flat("Taijutsu", i)).ToArray() };
        var id = await Make.Stunt(_c, effect);
        Assert.Equal(500, (await _c.Get($"/api/stunts/{id}"))["effect"]!["bonuses"]!.AsArray().Count);
    }

    [Fact]
    public async Task Requirement_cycles_are_refused()
    {
        object Needs(int id) => new { stunts = new[] { new { stuntId = id, name = "x" } } };
        var a = await Make.Stunt(_c);
        var b = await Make.Stunt(_c, prerequisites: Needs(a));
        var c = await Make.Stunt(_c, prerequisites: Needs(b));
        foreach (var target in new[] { a, b, c }) // itself, direct, transitive
        {
            var r = await _c.Put($"/api/stunts/{a}", Make.StuntBody(Unique("S"), prerequisites: Needs(target)), Conflict);
            Assert.Equal("prerequisite-cycle", r.Str("reason"));
        }
        Assert.Equal("stunt-required", (await _c.Delete($"/api/stunts/{a}", Conflict))!.Str("reason"));
        await Refused(Make.StuntBody(Unique("S"), prerequisites: Needs(int.MaxValue)), "unknown-prerequisite");
    }

    [Theory]
    [InlineData(1, 100, "combination-too-small")]
    [InlineData(2, 100, null)]
    [InlineData(2, 99, "combination-cost")]
    [InlineData(3, 200, null)]
    [InlineData(4, 200, "combination-too-large")]
    [InlineData(50, 200, "combination-too-large")]
    public async Task Combination_stunt_limits(int parts, int xp, string? reason)
    {
        var combines = Enumerable.Range(0, parts).Select(i => new { kind = "other", label = $"Part {i}" }).ToArray();
        var body = Make.StuntBody(Unique("S"), xp, new { combines });
        if (reason is null) await _c.Post("/api/stunts", body, Created);
        else await Refused(body, reason);
    }

    [Fact]
    public async Task Combination_cannot_use_one_element_twice()
    {
        var combines = new[] { new { kind = "element", element = "Fire", label = "a" }, new { kind = "element", element = "Fire", label = "b" } };
        await Refused(Make.StuntBody(Unique("S"), 100, new { combines }), "combination-same-element");
    }

    [Fact]
    public async Task Stunt_on_a_sheet_cannot_be_deleted()
    {
        var id = await Make.Stunt(_c);
        await Make.Character(_c, stunts: new[] { new { stuntId = id } });
        Assert.Equal("stunt-in-use", (await _c.Delete($"/api/stunts/{id}", Conflict))!.Str("reason"));
    }

    [Fact]
    public async Task Malformed_effect_is_a_400_not_a_crash() =>
        await _c.Post("/api/stunts", Make.StuntBody(Unique("S"), effect: new { bonuses = "not a list" }), BadRequest);

    [Fact]
    public async Task Nulls_inside_an_effect_do_not_break_the_sheets_that_have_it()
    {
        var id = await Make.Stunt(_c, new { bonuses = new object?[] { null, new { terms = (object?)null }, Make.Flat("Taijutsu", 2) } });
        var ch = await Make.Character(_c, new() { ["Taijutsu"] = 30 }, new[] { new { stuntId = id } });
        var f = await Make.Combat(_c);
        Assert.Equal(2, (await f.SkillProfile(await f.Add(ch), "Taijutsu")).Int("stuntBonus"));
    }
}
