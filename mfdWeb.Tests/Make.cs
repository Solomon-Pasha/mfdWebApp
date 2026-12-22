// ---------------------------------------------------------------------------
// Make.cs
// Builders for the things tests create through the API.
// ---------------------------------------------------------------------------

using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using static FatedToDie.Tests.Http;

namespace FatedToDie.Tests;

public static class Make
{
    public static object CharacterBody(string? name = null, Dictionary<string, int>? skills = null, object? stunts = null,
        bool npc = false, List<string>? aspects = null, string owner = TestApp.AliceId) => new
    {
        ownerId = owner, name = name ?? Unique("Ninja"), isNpc = npc, skills = skills ?? new(), stunts, aspects,
    };

    public static async Task<string> Character(HttpClient c, Dictionary<string, int>? skills = null, object? stunts = null, bool npc = false)
        => (await c.Post("/api/characters", CharacterBody(skills: skills, stunts: stunts, npc: npc), HttpStatusCode.Created)).Str("id");

    public static object JutsuBody(string name, object? features = null, string type = "Utility", string element = "None",
        int[]? cp = null, string[]? tags = null, object? prerequisites = null, string? rawFeatures = null) => new
    {
        name, type, element, description = "test",
        strainPerLevelJson = JsonSerializer.Serialize((cp ?? new[] { 1 }).Select(x => x * 5)),
        cpPerLevelJson = JsonSerializer.Serialize(cp ?? new[] { 1 }),
        featuresJson = rawFeatures ?? JsonSerializer.Serialize(features ?? new { }),
        tagsJson = JsonSerializer.Serialize(tags ?? Array.Empty<string>()),
        prerequisites, creatorId = TestApp.AliceId,
    };

    public static async Task<int> Jutsu(HttpClient c, object? features = null, string type = "Utility", string element = "None",
        int[]? cp = null, string[]? tags = null, string? rawFeatures = null)
        => (await c.Post("/api/jutsu", JutsuBody(Unique("Jutsu"), features, type, element, cp, tags, rawFeatures: rawFeatures),
            HttpStatusCode.Created)).Int("id");

    public static object StuntBody(string name, int xp = 10, object? effect = null, object? prerequisites = null,
        string category = "General", string[]? tags = null) => new
    {
        name, description = "test", category, xpCost = xp, effect, prerequisites, tags = tags ?? Array.Empty<string>(),
    };

    public static async Task<int> Stunt(HttpClient c, object? effect = null, object? prerequisites = null, string[]? tags = null, int xp = 10)
        => (await c.Post("/api/stunts", StuntBody(Unique("Stunt"), xp, effect, prerequisites, tags: tags), HttpStatusCode.Created)).Int("id");

    /// <summary>A passive flat bonus group to one target.</summary>
    public static object Flat(string target, double k, bool negative = false, string? stack = null, string? condition = null) => new
    {
        pick = "highest", stack, condition,
        terms = new[] { new { negative, k, basis = "flat", targets = new[] { target }, round = "down" } },
    };

    public static object Buff(string skill, double k, string kind = "flat", bool negative = false) => new
    {
        skills = new[] { skill }, negative, formula = new { kind, k, round = "up" }, who = "target",
    };

    public sealed record Fight(HttpClient Http, string Id, string ZoneId)
    {
        public string Url => $"/api/combat/{Id}";

        public async Task<string> Add(string characterId) =>
            (await Http.Post($"{Url}/entities/from-character", new { characterId, zoneId = ZoneId })).Str("id");

        public async Task<JsonNode> Entity(string id) => (await Http.Get(Url))["entities"]![id]!;

        public Task<JsonNode> Cast(string caster, int jutsuId, HttpStatusCode s = HttpStatusCode.OK, int effect = 1, string? target = null) =>
            Http.Post($"{Url}/entities/{caster}/cast", new { jutsuId, targetEntityId = target ?? caster, effect }, s);

        public async Task<JsonNode> SkillProfile(string entity, string skill) =>
            (await Http.Get($"{Url}/entities/{entity}/abilities"))["skills"]!.AsArray().Single(x => x!.Str("name") == skill)!["profile"]!;
    }

    public static async Task<Fight> Combat(HttpClient c)
    {
        var id = (await c.Post("/api/combat", new { name = Unique("Fight") }, HttpStatusCode.Created)).Str("id");
        var zone = (await c.Post($"/api/combat/{id}/zones", new { label = "Clearing", x = 0, y = 0 })).Str("id");
        return new Fight(c, id, zone);
    }
}
