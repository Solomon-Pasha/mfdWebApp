// Skills tab: create / read / update / delete on /api/skills, refusals, edges.

using System.Net;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class SkillCrudTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static object Body(string name, double cost = 1, object? prerequisites = null) => new
    {
        name, category = "combat", costMultiplier = cost, requiresSpecialization = false, description = "d",
        tagsJson = "[\"role:Combat\"]", prerequisites,
    };

    private async Task<int> Create(string name) => (await _c.Post("/api/skills", Body(name), Created)).Int("id");

    [Fact]
    public async Task Create_read_update_delete()
    {
        var name = Unique("Skill");
        var id = await Create(name);
        Assert.Equal(name, (await _c.Get($"/api/skills/{id}")).Str("name"));
        Assert.Contains((await _c.Get("/api/skills")).AsArray(), s => s!.Int("id") == id);

        var renamed = Unique("Renamed");
        await _c.Put($"/api/skills/{id}", Body(renamed, 2));
        var read = await _c.Get($"/api/skills/{id}");
        Assert.Equal(renamed, read.Str("name"));
        Assert.Equal(2, read["costMultiplier"]!.GetValue<double>());

        await _c.Delete($"/api/skills/{id}");
        await _c.Get($"/api/skills/{id}", NotFound);
    }

    [Fact]
    public async Task Needs_a_login() => await app.Anonymous.Get("/api/skills", Unauthorized);

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Blank_name_is_refused(string name) => await _c.Post("/api/skills", Body(name), BadRequest);

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(-1e300)]
    public async Task Cost_must_be_positive(double cost) => await _c.Post("/api/skills", Body(Unique("S"), cost), BadRequest);

    [Theory]
    [InlineData(0.001)]
    [InlineData(1e300)]
    public async Task Extreme_costs_round_trip(double cost)
    {
        var s = await _c.Post("/api/skills", Body(Unique("S"), cost), Created);
        Assert.Equal(cost, (await _c.Get($"/api/skills/{s.Int("id")}"))["costMultiplier"]!.GetValue<double>());
    }

    [Theory]
    [InlineData(1.5, 83)]   // 10 × 11 / 2 × 1.5 = 82.5
    [InlineData(4, 220)]
    [InlineData(1e300, int.MaxValue)]
    public async Task Custom_multiplier_counts_in_the_saved_xp(double cost, int xp)
    {
        var name = Unique("Custom");
        // Exactly what the character creator's "Create and add" sends
        await _c.Post("/api/skills", new { name, category = "knowledge", costMultiplier = cost, requiresSpecialization = false, description = "", tagsJson = "[]" }, Created);
        var id = await Make.Character(_c, new() { [name] = 10 });
        Assert.Equal(xp, (await _c.Get($"/api/characters/{id}")).Int("totalXp"));
    }

    [Theory]
    [InlineData("Athletics", "combat")]
    [InlineData("Cracking", "physical")]
    [InlineData("Craftsmanship", "physical")]
    [InlineData("Examination", "physical")]
    public async Task Canonical_categories(string name, string category) =>
        Assert.Equal(category, (await _c.Get("/api/skills")).AsArray().Single(s => s!.Str("name") == name)!.Str("category"));

    [Fact]
    public async Task Long_unicode_name_round_trips()
    {
        var name = Unique("影分身の術 🌀 \"'<b>") + new string('x', 5000);
        var id = await Create(name);
        Assert.Equal(name, (await _c.Get($"/api/skills/{id}")).Str("name"));
    }

    [Fact]
    public async Task Duplicate_name_is_refused_on_create_and_rename()
    {
        var a = Unique("A");
        await Create(a);
        var b = await Create(Unique("B"));
        await _c.Post("/api/skills", Body(a), Conflict);
        await _c.Put($"/api/skills/{b}", Body(a), Conflict);
    }

    [Fact]
    public async Task Canonical_skills_are_read_only()
    {
        var id = (await _c.Get("/api/skills")).AsArray().Single(s => s!.Str("name") == "Taijutsu")!.Int("id");
        await _c.Put($"/api/skills/{id}", Body("Taijutsu"), BadRequest);
        await _c.Delete($"/api/skills/{id}", BadRequest);
        await _c.Get($"/api/skills/{id}");
    }

    [Fact]
    public async Task Skill_on_a_sheet_cannot_be_deleted()
    {
        var name = Unique("Used");
        var id = await Create(name);
        await Make.Character(_c, new() { [name] = 5 });
        await _c.Delete($"/api/skills/{id}", Conflict);
    }

    [Fact]
    public async Task Unknown_id_is_404()
    {
        await _c.Get($"/api/skills/{int.MaxValue}", NotFound);
        await _c.Put($"/api/skills/{int.MaxValue}", Body(Unique("S")), NotFound);
        await _c.Delete($"/api/skills/{int.MaxValue}", NotFound);
    }

    [Theory]
    [InlineData(0, Created)]
    [InlineData(120, Created)]
    [InlineData(121, BadRequest)]
    [InlineData(-1, BadRequest)]
    public async Task Required_rank_must_be_0_to_120(int rank, HttpStatusCode expected) =>
        await _c.Post("/api/skills", Body(Unique("S"), 1, new { skills = new[] { new { skill = "Taijutsu", minRank = rank } } }), expected);

    [Fact]
    public async Task Unknown_stunt_requirement_is_refused() =>
        await _c.Post("/api/skills", Body(Unique("S"), 1, new { stunts = new[] { new { stuntId = int.MaxValue, name = "x" } } }), Conflict);
}
