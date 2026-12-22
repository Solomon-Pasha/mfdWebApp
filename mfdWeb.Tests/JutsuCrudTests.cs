// Jutsu tab: /api/jutsu and its access list. What extreme combat effects do
// when cast is in JutsuEffectTests.cs; here they only have to be stored.

using System.Text.Json;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class JutsuCrudTests(TestApp app)
{
    private readonly HttpClient _c = app.Alice;

    [Fact]
    public async Task Shadow_is_an_element_like_the_others()
    {
        var id = (await _c.Post("/api/jutsu", Make.JutsuBody(Unique("Shadow"), element: "Shadow"), Created)).Int("id");
        Assert.Equal("Shadow", (await _c.Get($"/api/jutsu/{id}")).Str("element"));
        Assert.Contains((await _c.Get("/api/jutsu?element=Shadow")).AsArray(), j => j!.Int("id") == id);
        // Stored as a number: the existing elements must keep theirs
        Assert.Equal(6, (int)FatedToDie.Common.JutsuElement.Shadow);
        Assert.Equal(5, (int)FatedToDie.Common.JutsuElement.Lightning);
    }

    /// <summary>What the Google Sheets import creates for a jutsu the app doesn't know.</summary>
    [Fact]
    public async Task Blank_imported_jutsu_goes_on_a_sheet_but_not_the_combat_board()
    {
        var name = Unique("Blank");
        var made = await _c.Post("/api/jutsu", new { name, element = "Wind", type = "Utility", creatorId = TestApp.AliceId, description = "Blank" }, Created);
        var character = await Make.Character(_c, new() { ["Taijutsu"] = 5 });
        await _c.Post($"/api/characters/{character}/jutsu", new { jutsuId = made.Int("id"), level = 40 }, Created);

        var profile = FatedToDie.Combat.CombatProfiles.ForJutsu(new FatedToDie.Data.JutsuEntity
        {
            Id = made.Int("id"), Name = name, Type = FatedToDie.Common.JutsuType.Utility, Element = FatedToDie.Common.JutsuElement.Wind,
            TagsJson = made.Str("tagsJson"), CpPerLevelJson = made.Str("cpPerLevelJson"),
            StrainPerLevelJson = made.Str("strainPerLevelJson"), FeaturesJson = null,
        }, 40);
        Assert.False(profile.Combat);
        Assert.False(profile.CanAttack);
        Assert.Empty(profile.DefendsAgainst);
    }

    [Fact]
    public async Task Create_read_update_delete()
    {
        var name = Unique("Fireball");
        var id = (await _c.Post("/api/jutsu", Make.JutsuBody(name, type: "Attack", element: "Fire"), Created)).Int("id");
        var read = await _c.Get($"/api/jutsu/{id}");
        Assert.Equal(name, read.Str("name"));
        Assert.Equal("Fire", read.Str("element"));
        Assert.Contains((await _c.Get("/api/jutsu?element=Fire&type=Attack")).AsArray(), j => j!.Int("id") == id);
        Assert.DoesNotContain((await _c.Get("/api/jutsu?element=Water")).AsArray(), j => j!.Int("id") == id);

        await _c.Put($"/api/jutsu/{id}", Make.JutsuBody(name + " II", type: "Block", element: "Water"));
        read = await _c.Get($"/api/jutsu/{id}");
        Assert.Equal(name + " II", read.Str("name"));
        Assert.Equal("Water", read.Str("element"));

        await _c.Delete($"/api/jutsu/{id}");
        await _c.Get($"/api/jutsu/{id}", NotFound);
    }

    [Fact]
    public async Task Refusals()
    {
        var name = Unique("J");
        await _c.Post("/api/jutsu", Make.JutsuBody(name), Created);
        await _c.Post("/api/jutsu", Make.JutsuBody(name), Conflict);
        await _c.Post("/api/jutsu", Make.JutsuBody("  "), BadRequest);
        await _c.Post("/api/jutsu", new { name = Unique("J"), type = "NotAType", element = "Fire" }, BadRequest);
        await _c.Put($"/api/jutsu/{int.MaxValue}", Make.JutsuBody(Unique("J")), NotFound);
        await _c.Delete($"/api/jutsu/{int.MaxValue}", NotFound);
        await app.Anonymous.Get("/api/jutsu", Unauthorized);
    }

    [Fact]
    public async Task Jutsu_on_a_sheet_cannot_be_deleted_until_removed()
    {
        var id = await Make.Jutsu(_c);
        var ch = await Make.Character(_c);
        await _c.Post($"/api/characters/{ch}/jutsu", new { jutsuId = id, level = 1 }, Created);
        await _c.Delete($"/api/jutsu/{id}", Conflict);
        await _c.Delete($"/api/characters/{ch}/jutsu/{id}");
        await _c.Delete($"/api/jutsu/{id}");
    }

    [Fact]
    public async Task Access_grant_and_revoke()
    {
        var id = await Make.Jutsu(_c);
        var url = $"/api/jutsu/{id}/access";
        await _c.Post(url, new { playerId = TestApp.BobId });
        await _c.Post(url, new { playerId = TestApp.BobId }, Conflict);
        await _c.Delete($"{url}/{TestApp.BobId}");
        await _c.Delete($"{url}/{TestApp.BobId}", NotFound);
        await _c.Delete($"{url}/{TestApp.AliceId}", BadRequest); // the creator keeps access
    }

    [Fact]
    public async Task Access_list_shows_who_was_granted()
    {
        var id = await Make.Jutsu(_c);
        await _c.Post($"/api/jutsu/{id}/access", new { playerId = TestApp.BobId });
        Assert.Equal(2, (await _c.Get($"/api/jutsu/{id}/access"))["access"]!.AsArray().Count); // creator + Bob
    }

    [Fact]
    public async Task Five_thousand_effects_and_a_level_120_cost_list_round_trip()
    {
        var features = new { effects = new { buffs = Enumerable.Range(0, 5000).Select(i => Make.Buff("Taijutsu", i)).ToArray() } };
        var cp = Enumerable.Range(1, 120).ToArray();
        var id = await Make.Jutsu(_c, features, cp: cp);

        var read = await _c.Get($"/api/jutsu/{id}");
        using var doc = JsonDocument.Parse(read.Str("featuresJson"));
        Assert.Equal(5000, doc.RootElement.GetProperty("effects").GetProperty("buffs").GetArrayLength());
        Assert.Equal(cp, JsonSerializer.Deserialize<int[]>(read.Str("cpPerLevelJson")));
    }

    [Fact]
    public async Task Canonical_jutsu_cannot_be_deleted()
    {
        var id = (await _c.Get("/api/jutsu")).AsArray().First(j => j!["isCanonical"]!.GetValue<bool>())!.Int("id");
        await _c.Delete($"/api/jutsu/{id}", BadRequest);
    }
}
