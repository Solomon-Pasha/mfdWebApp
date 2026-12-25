// Characters tab: sheets, known jutsu, access and version history / branches.
// There is no endpoint that deletes a character, so that part isn't covered.

using System.Text.Json.Nodes;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class CharacterCrudTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    private static int Rank(JsonNode sheet, string skill) => sheet["skills"]![skill]!.Int("rank");

    [Fact]
    public async Task Create_read_update()
    {
        var name = Unique("Kei");
        var id = (await _c.Post("/api/characters", Make.CharacterBody(name, new() { ["Taijutsu"] = 30, ["Physique"] = 40 }), Created)).Str("id");
        var read = await _c.Get($"/api/characters/{id}");
        Assert.Equal(name, read.Str("name"));
        Assert.Equal(30, Rank(read, "Taijutsu"));
        Assert.Contains((await _c.Get("/api/characters")).AsArray(), x => x!.Str("id") == id);

        await _c.Put($"/api/characters/{id}", new { name = name + " II", skills = new Dictionary<string, int> { ["Stealth"] = 10 } });
        read = await _c.Get($"/api/characters/{id}");
        Assert.Equal(name + " II", read.Str("name"));
        Assert.Equal(10, Rank(read, "Stealth"));
        Assert.False(read["skills"]!.AsObject().ContainsKey("Taijutsu"));
    }

    [Fact]
    public async Task Refusals()
    {
        await _c.Post("/api/characters", Make.CharacterBody(" "), BadRequest);
        await _c.Post("/api/characters", Make.CharacterBody(skills: new() { ["No Such Skill"] = 1 }), BadRequest);
        await _c.Post("/api/characters", Make.CharacterBody(stunts: new[] { new { stuntId = int.MaxValue } }), BadRequest);
        await _c.Get("/api/characters/nope", NotFound);
        await _c.Put("/api/characters/nope", new { name = "x", skills = new { } }, NotFound);
        var id = await Make.Character(_c);
        await _c.Put($"/api/characters/{id}", new { name = "x", branch = "other", skills = new { } }, Conflict);
    }

    [Theory]
    [InlineData(1, 2)]
    [InlineData(19, 2)]
    [InlineData(20, 3)]
    [InlineData(40, 4)]
    [InlineData(59, 4)]
    [InlineData(60, 4)]
    [InlineData(79, 4)]
    [InlineData(80, 5)]
    [InlineData(100, 6)]
    [InlineData(120, 7)]
    public async Task Physique_sets_the_stress_boxes(int physique, int boxes)
    {
        var id = await Make.Character(_c, new() { ["Physique"] = physique });
        Assert.Equal(boxes, (await _c.Get($"/api/characters/{id}"))["physicalStress"]!["boxes"]!.AsArray().Count);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(121)]
    [InlineData(int.MaxValue)]
    public async Task Skill_levels_outside_0_to_120_are_refused(int rank) =>
        await _c.Post("/api/characters", Make.CharacterBody(skills: new() { ["Taijutsu"] = rank }), BadRequest);

    [Theory]
    [InlineData(0)]
    [InlineData(120)]
    public async Task Skill_levels_0_and_120_are_accepted(int rank) => await Make.Character(_c, new() { ["Taijutsu"] = rank });

    [Fact]
    public async Task Needs_a_login()
    {
        var id = await Make.Character(_c);
        foreach (var url in new[] { "", $"/{id}", $"/{id}/jutsu", $"/{id}/access" })
            await app.Anonymous.Get("/api/characters" + url, Unauthorized);
        await app.Anonymous.Post("/api/characters", Make.CharacterBody(), Unauthorized);
        await app.Anonymous.Put($"/api/characters/{id}", new { name = "x", skills = new { } }, Unauthorized);
    }

    [Fact]
    public async Task A_stunt_counts_once_unless_repeatable()
    {
        var once = await Make.Stunt(_c);
        var many = await Make.Stunt(_c, tags: new[] { "stunt:Repeatable" });
        var entries = Enumerable.Repeat(new { stuntId = once }, 5).Concat(Enumerable.Repeat(new { stuntId = many }, 5));
        var id = await Make.Character(_c, stunts: entries.ToArray());
        var ids = (await _c.Get($"/api/characters/{id}"))["stunts"]!.AsArray().Select(s => s!.Int("stuntId")).ToList();
        Assert.Equal(1, ids.Count(x => x == once));
        Assert.Equal(5, ids.Count(x => x == many));
    }

    [Fact]
    public async Task Known_jutsu_create_read_update_delete()
    {
        var ch = await Make.Character(_c);
        var jutsu = await Make.Jutsu(_c);
        var url = $"/api/characters/{ch}/jutsu";
        await _c.Post(url, new { jutsuId = jutsu, level = 0 }, BadRequest);
        await _c.Post(url, new { jutsuId = jutsu, level = 1 }, Created);
        await _c.Post(url, new { jutsuId = jutsu, level = 2 }, Conflict);
        await _c.Put($"{url}/{jutsu}", new { level = 120 });
        Assert.Equal(120, Assert.Single((await _c.Get(url)).AsArray())!.Int("level"));
        await _c.Put($"{url}/{jutsu}", new { level = -5 }, BadRequest);
        await _c.Put($"{url}/{jutsu}", new { level = 121 }, BadRequest);
        await _c.Delete($"{url}/{jutsu}");
        await _c.Delete($"{url}/{jutsu}", NotFound);
        Assert.Empty((await _c.Get(url)).AsArray());
    }

    [Fact]
    public async Task Only_owner_shared_players_and_admins_open_a_sheet()
    {
        var ch = await Make.Character(_c, new() { ["Taijutsu"] = 10 });
        var jutsu = await Make.Jutsu(_c);
        var url = $"/api/characters/{ch}";
        var edit = new { name = "Edited", skills = new Dictionary<string, int> { ["Taijutsu"] = 11 } };
        async Task<bool> BobCanOpen() => (await app.Bob.Get("/api/characters")).AsArray().Single(x => x!.Str("id") == ch)!["canOpen"]!.GetValue<bool>();

        // A stranger sees the name in the list and nothing else
        Assert.False(await BobCanOpen());
        await app.Bob.Get(url, Forbidden);
        await app.Bob.Put(url, edit, Forbidden);
        await app.Bob.Get($"{url}/jutsu", Forbidden);
        await app.Bob.Post($"{url}/jutsu", new { jutsuId = jutsu, level = 1 }, Forbidden);
        await app.Bob.Delete($"{url}/jutsu/{jutsu}", Forbidden);
        await app.Bob.Get($"{url}/access", Forbidden);
        await app.Bob.Post($"{url}/access", new { playerId = TestApp.BobId }, Forbidden); // can't let himself in
        Assert.Equal(10, Rank(await _c.Get(url), "Taijutsu"));

        // Shared: read and edit, but not share it further
        await _c.Post($"{url}/access", new { playerId = TestApp.BobId });
        Assert.True(await BobCanOpen());
        await app.Bob.Put(url, edit);
        Assert.Equal(11, Rank(await app.Bob.Get(url), "Taijutsu"));
        await app.Bob.Post($"{url}/jutsu", new { jutsuId = jutsu, level = 1 }, NotFound); // Alice's own, not shared
        await _c.Post($"/api/jutsu/{jutsu}/access", new { playerId = TestApp.BobId });
        await app.Bob.Post($"{url}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);
        await app.Bob.Post($"{url}/access", new { playerId = "someone" }, Forbidden);
        await app.Bob.Delete($"{url}/access/{TestApp.BobId}", Forbidden);

        await app.Admin.Put(url, edit);
        await app.Admin.Delete($"{url}/access/{TestApp.BobId}");
        await app.Bob.Get(url, Forbidden);
    }

    [Fact]
    public async Task Players_create_characters_only_for_themselves()
    {
        await app.Bob.Post("/api/characters", Make.CharacterBody(owner: TestApp.AliceId), Forbidden);
        await app.Admin.Post("/api/characters", Make.CharacterBody(owner: TestApp.AliceId), Created);
    }

    [Fact]
    public async Task Others_characters_can_still_join_a_fight()
    {
        var ch = await Make.Character(_c, new() { ["Taijutsu"] = 10 });
        var f = await Make.Combat(app.Bob);
        Assert.Equal(10, (await f.SkillProfile(await f.Add(ch), "Taijutsu")).Int("rank"));
    }

    [Fact]
    public async Task Access_controls_who_sees_the_history()
    {
        var ch = await Make.Character(_c);
        await app.Bob.Get($"/api/characters/{ch}/versions", Forbidden);
        await _c.Post($"/api/characters/{ch}/access", new { playerId = TestApp.BobId });
        await _c.Post($"/api/characters/{ch}/access", new { playerId = TestApp.BobId }, Conflict);
        await app.Bob.Get($"/api/characters/{ch}/versions");
        await _c.Delete($"/api/characters/{ch}/access/{TestApp.BobId}");
        await _c.Delete($"/api/characters/{ch}/access/{TestApp.AliceId}", BadRequest);
        await app.Bob.Get($"/api/characters/{ch}/versions", Forbidden);
    }

    [Fact]
    public async Task Access_list_shows_who_was_granted()
    {
        var ch = await Make.Character(_c);
        await _c.Post($"/api/characters/{ch}/access", new { playerId = TestApp.BobId });
        Assert.Contains((await _c.Get($"/api/characters/{ch}/access")).AsArray(), a => a!.Str("playerId") == TestApp.BobId);
    }

    [Fact]
    public async Task Versions_and_branches_create_switch_restore_delete()
    {
        var ch = await Make.Character(_c, new() { ["Taijutsu"] = 10 });
        var url = $"/api/characters/{ch}";
        Task Save(int rank) => _c.Put(url, new { name = "Kei", skills = new Dictionary<string, int> { ["Taijutsu"] = rank } });

        var v1 = await _c.Post($"{url}/versions", new { message = "start" });
        Assert.True((await _c.Post($"{url}/versions", new { message = "again" }))["unchanged"]!.GetValue<bool>());

        var log = await _c.Post($"{url}/branches", new { name = "combat-build", fromVersionId = v1.Str("versionId") });
        Assert.Equal("combat-build", log.Str("activeBranch"));
        await Save(50);
        await _c.Post($"{url}/versions", new { message = "stronger" });

        await _c.Post($"{url}/branches/main/checkout");
        Assert.Equal(10, Rank(await _c.Get(url), "Taijutsu"));
        await _c.Post($"{url}/branches/combat-build/checkout");
        Assert.Equal(50, Rank(await _c.Get(url), "Taijutsu"));

        await _c.Delete($"{url}/branches/main", Conflict);
        await _c.Delete($"{url}/branches/combat-build", Conflict); // active
        await _c.Post($"{url}/versions/{v1.Str("versionId")}/restore", new { });
        Assert.Equal(10, Rank(await _c.Get(url), "Taijutsu"));
        await _c.Post($"{url}/branches/main/checkout");
        await _c.Delete($"{url}/branches/combat-build", OK);
        Assert.Single((await _c.Get($"{url}/versions"))["branches"]!.AsArray());
    }

    [Theory]
    [InlineData("")]
    [InlineData("has space")]
    [InlineData("main")]
    public async Task Bad_branch_names_are_refused(string name)
    {
        var ch = await Make.Character(_c);
        var v = await _c.Post($"/api/characters/{ch}/versions", new { });
        await _c.Post($"/api/characters/{ch}/branches", new { name, fromVersionId = v.Str("versionId") }, Conflict);
    }
}
