// Social tab: friend codes, requests, unfriending, and what sharing with a
// friend does (Data/Sharing.cs). Each test makes its own players.

using System.Text.Json.Nodes;
using FatedToDie.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static System.Net.HttpStatusCode;
using static FatedToDie.Tests.Http;
using Player = FatedToDie.Tests.TestApp.Player;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class SocialTests(TestApp app)
{
    private const string Requests = "/api/social/requests";

    private static Task<JsonNode> Ask(Player from, string code) => from.Http.Post(Requests, new { code });

    private static async Task Refused(Player from, string code, string reason) =>
        Assert.Equal(reason, (await from.Http.Post(Requests, new { code }, Conflict)).Str("reason"));

    private async Task<(Player A, Player B)> Friends()
    {
        var (a, b) = (await app.NewUser(), await app.NewUser());
        await Ask(a, b.Code);
        await Ask(b, a.Code);
        return (a, b);
    }

    private static JsonArray List(JsonNode n, string key) => n[key]!.AsArray();
    private static string Share(Player friend, string kind, object id) => $"/api/social/friends/{friend.Id}/shares/{kind}/{id}";
    private static async Task<JsonNode> Shares(Player me, Player friend) => await me.Http.Get($"/api/social/friends/{friend.Id}/shares");
    private static Task Give(Player me, Player friend, string kind, object id) =>
        me.Http.Send(HttpMethod.Put, Share(friend, kind, id), null, NoContent);

    private static object SkillBody(string name) => new { name, category = "combat", description = "d" };
    private static async Task<int> Skill(Player p, string name) => (await p.Http.Post("/api/skills", SkillBody(name), Created)).Int("id");
    private static async Task<string> Character(Player p, Dictionary<string, int>? skills = null) =>
        (await p.Http.Post("/api/characters", Make.CharacterBody(skills: skills, owner: p.Id), Created)).Str("id");

    // ── Codes ───────────────────────────────────────────────────────────────

    [Fact]
    public async Task Signup_gives_a_ten_digit_code_that_is_not_a_login()
    {
        var body = new { username = $"u{Guid.NewGuid():N}", passwordHash = new string('a', 64) };
        await app.Anonymous.Post("/api/auth/signup", body);
        using var scope = app.Services.CreateScope();
        var user = await scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>().Users.SingleAsync(u => u.Username == body.username);
        Assert.Matches("^[0-9]{10}$", user.FriendCode);
        await app.Anonymous.Post("/api/auth/login", new { username = user.FriendCode, body.passwordHash }, Unauthorized);
        await app.Anonymous.Get("/api/social", Unauthorized);
    }

    [Fact]
    public async Task Accounts_from_before_get_a_code_and_keep_it()
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>();
        var ids = Enumerable.Range(0, 3).Select(_ => Guid.NewGuid().ToString("N")).ToList();
        foreach (var id in ids)
            db.Users.Add(new UserEntity { Id = id, Username = id, PasswordHash = "unused", CreatedAt = DateTimeOffset.UtcNow });
        await db.SaveChangesAsync();

        async Task<List<string?>> Codes() => await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).OrderBy(u => u.Id).Select(u => u.FriendCode).ToListAsync();
        await FriendCodes.BackfillAsync(db);
        var codes = await Codes();
        Assert.All(codes, c => Assert.Matches("^[0-9]{10}$", c));
        Assert.Equal(3, codes.Distinct().Count());
        await FriendCodes.BackfillAsync(db);
        Assert.Equal(codes, await Codes());
    }

    // ── Requests ────────────────────────────────────────────────────────────

    [Fact]
    public async Task Ask_accept_and_unfriend()
    {
        var (a, b, stranger) = (await app.NewUser(), await app.NewUser(), await app.NewUser());
        Assert.Equal("requested", (await Ask(a, $"{b.Code[..3]} {b.Code[3..6]}-{b.Code[6..]}")).Str("status"));

        // The sender learns nothing but the code they typed; the other sees who asked
        var sent = await a.Http.Get("/api/social");
        Assert.Equal(b.Code, Assert.Single(List(sent, "outgoing"))!.Str("code"));
        Assert.DoesNotContain(b.Id, sent.ToJsonString());
        var request = Assert.Single(List(await b.Http.Get("/api/social"), "incoming"))!;
        Assert.Equal(a.Id, request.Str("username")); // test users are named by id

        var accept = $"{Requests}/{request.Int("id")}/accept";
        await a.Http.Post(accept, null, NotFound);        // not theirs to accept
        await stranger.Http.Post(accept, null, NotFound);
        await stranger.Http.Delete($"{Requests}/{request.Int("id")}", NotFound);
        await b.Http.Post(accept);

        Assert.Equal(b.Id, Assert.Single(List(await a.Http.Get("/api/social"), "friends"))!.Str("id"));
        Assert.Equal(a.Id, Assert.Single(List(await b.Http.Get("/api/social"), "friends"))!.Str("id"));
        await b.Http.Post(accept, null, NotFound);

        await stranger.Http.Delete($"/api/social/friends/{a.Id}", Conflict);
        await b.Http.Delete($"/api/social/friends/{a.Id}");
        Assert.Empty(List(await a.Http.Get("/api/social"), "friends"));
        await b.Http.Delete($"/api/social/friends/{a.Id}", Conflict);
    }

    [Fact]
    public async Task Decline_and_cancel_leave_nothing_behind()
    {
        var (a, b) = (await app.NewUser(), await app.NewUser());
        foreach (var dropper in new[] { a, b })
        {
            await Ask(a, b.Code);
            var id = Assert.Single(List(await a.Http.Get("/api/social"), "outgoing"))!.Int("id");
            await dropper.Http.Delete($"{Requests}/{id}");
            Assert.Empty(List(await b.Http.Get("/api/social"), "incoming"));
            Assert.Empty(List(await a.Http.Get("/api/social"), "friends"));
        }
    }

    [Fact]
    public async Task Refusals()
    {
        var (a, b) = (await app.NewUser(), await app.NewUser());
        await a.Http.Post(Requests, new { code = "12345" }, BadRequest);
        await a.Http.Post(Requests, new { code = "12345abcde" }, BadRequest);
        await a.Http.Post(Requests, new { }, BadRequest);
        await Refused(a, a.Code, "own-code");
        await Ask(a, b.Code);
        await Refused(a, b.Code, "request-pending");
        await Ask(b, a.Code);
        await Refused(a, b.Code, "already-friends");
        await Refused(b, a.Code, "already-friends");
    }

    [Fact]
    public async Task Asking_each_other_makes_friends()
    {
        var (a, b) = (await app.NewUser(), await app.NewUser());
        await Ask(a, b.Code);
        Assert.Equal("friends", (await Ask(b, a.Code)).Str("status"));
        Assert.Single(List(await a.Http.Get("/api/social"), "friends"));
        Assert.Empty(List(await b.Http.Get("/api/social"), "incoming"));
    }

    [Fact]
    public async Task Guessing_codes_is_cut_off()
    {
        var (a, b) = (await app.NewUser(), await app.NewUser());
        using var scope = app.Services.CreateScope();
        var free = await FriendCodes.NewAsync(scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>());
        for (var i = 0; i < FriendCodeGuard.MaxMisses; i++) await Refused(a, free, "unknown-code");
        await Refused(a, b.Code, "too-many-codes"); // even a right one
        await Ask(b, a.Code);                       // others aren't affected
    }

    // ── Sharing ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task Share_and_take_back_each_kind()
    {
        var (a, b) = await Friends();
        var ids = new Dictionary<string, object>
        {
            ["characters"] = await Character(a), ["skills"] = await Skill(a, Unique("S")),
            ["jutsu"] = await Make.Jutsu(a.Http), ["stunts"] = await Make.Stunt(a.Http),
        };
        foreach (var (kind, id) in ids)
        {
            Assert.False(Assert.Single(List((await Shares(a, b))["mine"]!, kind))!["shared"]!.GetValue<bool>());
            Assert.Empty(List((await Shares(b, a))["theirs"]!, kind));
            await Give(a, b, kind, id);
            await Give(a, b, kind, id); // twice is fine
            Assert.True(Assert.Single(List((await Shares(a, b))["mine"]!, kind))!["shared"]!.GetValue<bool>());
            Assert.Equal(id.ToString(), Assert.Single(List((await Shares(b, a))["theirs"]!, kind))!["id"]!.ToString());
            await b.Http.Get($"/api/{kind}/{id}");

            await a.Http.Delete(Share(b, kind, id));
            Assert.Empty(List((await Shares(b, a))["theirs"]!, kind));
        }
        await b.Http.Get($"/api/characters/{ids["characters"]}", Forbidden);
        foreach (var kind in new[] { "skills", "jutsu", "stunts" }) await b.Http.Get($"/api/{kind}/{ids[kind]}", NotFound);
    }

    [Fact]
    public async Task Only_the_owner_shares_and_only_with_friends()
    {
        var (a, b) = await Friends();
        var stranger = await app.NewUser();
        var jutsu = await Make.Jutsu(a.Http);
        var ch = await Character(a);
        var stunt = await Make.Stunt(a.Http);

        await a.Http.Send(HttpMethod.Put, Share(stranger, "jutsu", jutsu), null, Conflict);
        await stranger.Http.Get($"/api/social/friends/{a.Id}/shares", Conflict);
        await b.Http.Send(HttpMethod.Put, Share(a, "jutsu", jutsu), null, NotFound);      // not B's
        await b.Http.Send(HttpMethod.Put, Share(a, "characters", ch), null, NotFound);
        await a.Http.Send(HttpMethod.Put, Share(b, "swords", 1), null, NotFound);
        var canonical = (await a.Http.Get("/api/jutsu")).AsArray().First(j => j!["isCanonical"]!.GetValue<bool>())!.Int("id");
        await a.Http.Send(HttpMethod.Put, Share(b, "jutsu", canonical), null, NotFound);

        // The per-item access routes follow the same rules
        foreach (var url in new[] { $"/api/jutsu/{jutsu}/access", $"/api/characters/{ch}/access", $"/api/stunts/{stunt}/access" })
        {
            Assert.Equal("not-friends", (await a.Http.Post(url, new { playerId = stranger.Id }, Conflict)).Str("reason"));
            await a.Http.Post(url, new { playerId = b.Id });
            await b.Http.Post(url, new { playerId = stranger.Id }, Forbidden);
        }
        await b.Http.Delete($"/api/jutsu/{jutsu}/access/{b.Id}", Forbidden);
    }

    [Fact]
    public async Task Shared_means_use_and_only_the_creator_edits()
    {
        var (a, b) = await Friends();
        var name = Unique("Mine");
        var skill = await Skill(a, name);
        var jutsu = await Make.Jutsu(a.Http);
        var stunt = await Make.Stunt(a.Http);

        // An unshared stunt can't be put on a sheet by its id
        var mine = await Character(b);
        object Sheet() => new { name = "Mine", skills = new Dictionary<string, int> { [name] = 3 }, stunts = new[] { new { stuntId = stunt } } };
        await b.Http.Put($"/api/characters/{mine}", Sheet(), BadRequest);

        await Give(a, b, "skills", skill);
        await Give(a, b, "jutsu", jutsu);
        await Give(a, b, "stunts", stunt);
        await b.Http.Put($"/api/characters/{mine}", Sheet());
        await b.Http.Post($"/api/characters/{mine}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);
        Assert.False((await b.Http.Get($"/api/stunts/{stunt}"))["canEdit"]!.GetValue<bool>());

        await b.Http.Put($"/api/skills/{skill}", SkillBody("Stolen"), Forbidden);
        await b.Http.Put($"/api/jutsu/{jutsu}", Make.JutsuBody("Stolen"), Forbidden);
        await b.Http.Put($"/api/stunts/{stunt}", Make.StuntBody("Stolen"), Forbidden);
        foreach (var url in new[] { $"/api/skills/{skill}", $"/api/jutsu/{jutsu}", $"/api/stunts/{stunt}" })
            await b.Http.Delete(url, Forbidden);
        await app.Admin.Put($"/api/skills/{skill}", SkillBody(name));

        // Taken back: what's on the sheet stays, and saving still works
        await a.Http.Delete(Share(b, "stunts", stunt));
        await b.Http.Put($"/api/characters/{mine}", Sheet());
        Assert.Single(List(await b.Http.Get($"/api/characters/{mine}"), "stunts"));
    }

    [Fact]
    public async Task A_shared_character_brings_its_current_skills_and_jutsu()
    {
        var (a, b) = await Friends();
        var name = Unique("OnSheet");
        var skill = await Skill(a, name);
        var jutsu = await Make.Jutsu(a.Http);
        var ch = await Character(a, new() { [name] = 5, ["Taijutsu"] = 5 });
        async Task<(JsonArray Skills, JsonArray Jutsu)> Theirs()
        {
            var t = (await Shares(b, a))["theirs"]!;
            return (List(t, "skills"), List(t, "jutsu"));
        }

        Assert.Empty((await Theirs()).Skills);
        await Give(a, b, "characters", ch);
        var (skills, none) = await Theirs();
        Assert.Equal(skill, Assert.Single(skills)!.Int("id")); // canonical Taijutsu isn't listed: it's everyone's
        Assert.Single(List(skills[0]!, "via"));
        Assert.Empty(none);

        // The sheet changes, and so does what B has
        await a.Http.Post($"/api/characters/{ch}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);
        await a.Http.Put($"/api/characters/{ch}", new { name = "Changed", skills = new Dictionary<string, int>() });
        var after = await Theirs();
        Assert.Empty(after.Skills);
        Assert.Equal(jutsu, Assert.Single(after.Jutsu)!.Int("id"));

        await a.Http.Delete(Share(b, "characters", ch));
        Assert.Empty((await Theirs()).Jutsu);
    }

    [Fact]
    public async Task Unfriending_ends_shares_both_ways_and_no_others()
    {
        var (a, b) = await Friends();
        var c = await app.NewUser();
        await Ask(a, c.Code);
        await Ask(c, a.Code);
        var stunt = await Make.Stunt(a.Http);
        var theirs = await Make.Stunt(b.Http);
        var (ch, skill, jutsu) = (await Character(a), await Skill(a, Unique("S")), await Make.Jutsu(a.Http));
        await Give(a, b, "characters", ch);
        await Give(a, b, "skills", skill);
        await Give(a, b, "jutsu", jutsu);
        await Give(a, b, "stunts", stunt);
        await Give(a, c, "stunts", stunt);
        await Give(b, a, "stunts", theirs);

        await b.Http.Delete($"/api/social/friends/{a.Id}");
        await b.Http.Get($"/api/characters/{ch}", Forbidden);
        await b.Http.Get($"/api/stunts/{stunt}", NotFound);
        await a.Http.Get($"/api/stunts/{theirs}", NotFound);
        await c.Http.Get($"/api/stunts/{stunt}");
        await a.Http.Get($"/api/stunts/{stunt}"); // the owner keeps their own

        // Friends again: nothing comes back by itself
        await Ask(a, b.Code);
        await Ask(b, a.Code);
        var t = (await Shares(b, a))["theirs"]!;
        foreach (var kind in new[] { "characters", "skills", "jutsu", "stunts" }) Assert.Empty(List(t, kind));
    }

    [Fact]
    public async Task Creator_is_whoever_is_signed_in()
    {
        var b = await app.NewUser();
        var made = await b.Http.Post("/api/jutsu", Make.JutsuBody(Unique("J")), Created); // body claims Alice
        Assert.Equal(b.Id, made.Str("creatorId"));
        Assert.Equal(b.Id, (await b.Http.Post("/api/skills", new { name = Unique("S"), category = "combat", creatorId = TestApp.AliceId }, Created)).Str("creatorId"));
    }

    // ── Who gave it (GrantedById) ───────────────────────────────────────────

    /// <summary>Adds a grant as if <paramref name="from"/> had passed the skill on.</summary>
    private async Task PassOn(int skill, Player from, Player to)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>();
        db.SkillAccess.Add(new SkillAccessEntity { SkillId = skill, PlayerId = to.Id, GrantedById = from.Id, GrantedAt = DateTimeOffset.UtcNow });
        await db.SaveChangesAsync();
    }

    private async Task Befriend(Player x, Player y)
    {
        await Ask(x, y.Code);
        await Ask(y, x.Code);
    }

    [Fact]
    public async Task Losing_access_takes_back_everything_passed_on()
    {
        var (a, b) = await Friends();
        var (c, d) = (await app.NewUser(), await app.NewUser());
        var skill = await Skill(a, Unique("Chain"));
        await Give(a, b, "skills", skill);
        await PassOn(skill, b, c);
        await PassOn(skill, c, d);
        await PassOn(skill, d, c); // C and D hold it from each other too: that isn't enough
        Assert.True(await Sees(d, "skills", skill));

        await a.Http.Delete(Share(b, "skills", skill));
        foreach (var p in new[] { b, c, d }) Assert.False(await Sees(p, "skills", skill));
        Assert.True(await Sees(a, "skills", skill));
    }

    [Fact]
    public async Task A_second_grantor_keeps_the_share_alive()
    {
        var (a, b) = await Friends();
        var c = await app.NewUser();
        await Befriend(a, c);
        var skill = await Skill(a, Unique("Two"));
        await Give(a, b, "skills", skill);
        await PassOn(skill, b, c);
        await Give(a, c, "skills", skill); // C now has it from both
        await a.Http.Delete($"/api/social/friends/{b.Id}");
        Assert.False(await Sees(b, "skills", skill));
        Assert.True(await Sees(c, "skills", skill));

        // The owner taking it back ends it, whoever gave it
        await a.Http.Delete(Share(c, "skills", skill));
        Assert.False(await Sees(c, "skills", skill));
    }

    [Fact]
    public async Task Unfriending_the_one_who_passed_it_on_ends_it()
    {
        var (a, b) = await Friends();
        var c = await app.NewUser();
        await Befriend(b, c);
        var skill = await Skill(a, Unique("Passed"));
        await Give(a, b, "skills", skill);
        await PassOn(skill, b, c);
        Assert.Equal(skill, Assert.Single(List((await Shares(c, b))["theirs"]!, "skills"))!.Int("id"));

        await c.Http.Delete($"/api/social/friends/{b.Id}");
        Assert.False(await Sees(c, "skills", skill));
        Assert.True(await Sees(b, "skills", skill));
    }

    [Fact]
    public async Task Only_the_creator_shares_an_item_and_removals_cascade()
    {
        var (a, b, c) = (await app.NewUser(), await app.NewUser(), await app.NewUser());
        var item = (await a.Http.Post("/api/items", new { name = Unique("Rope"), category = "gear" }, Created)).Int("id");
        var url = $"/api/items/{item}/access";
        await a.Http.Post(url, new { playerId = b.Id });
        var row = List(await a.Http.Get(url), "access").Single(r => r!.Str("playerId") == b.Id)!;
        Assert.Equal(a.Id, row.Str("grantedById"));
        await b.Http.Post(url, new { playerId = c.Id }, Forbidden); // shared with B isn't B's to share
        await b.Http.Delete($"{url}/{b.Id}", Forbidden);

        // One passed on before that rule goes when B's does
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>();
            db.ItemAccess.Add(new ItemAccessEntity { ItemId = item, PlayerId = c.Id, GrantedById = b.Id, GrantedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync();
        }
        await c.Http.Get($"/api/items/{item}");

        await a.Http.Delete($"{url}/{b.Id}");
        Assert.Equal(a.Id, Assert.Single(List(await a.Http.Get(url), "access"))!.Str("playerId"));
    }

    [Fact]
    public async Task An_admins_grant_stands_by_itself()
    {
        var (a, b) = await Friends();
        var ch = await Character(a);
        await app.Admin.Post($"/api/characters/{ch}/access", new { playerId = b.Id });
        var c = await app.NewUser();
        await Befriend(a, c);
        await Give(a, c, "characters", ch);
        await a.Http.Delete(Share(c, "characters", ch)); // runs the clean-up
        await b.Http.Get($"/api/characters/{ch}");
        Assert.True(Assert.Single(List((await Shares(a, b))["mine"]!, "characters"))!["shared"]!.GetValue<bool>());
    }

    [Fact]
    public async Task The_friends_list_counts_shares_and_names_what_is_open_to_all()
    {
        var (a, b) = await Friends();
        async Task Counts(Player me, int given, int received)
        {
            var f = Assert.Single(List(await me.Http.Get("/api/social"), "friends"))!;
            Assert.Equal((given, received), (f.Int("given"), f.Int("received")));
        }
        await Counts(a, 0, 0);
        await Give(a, b, "skills", await Skill(a, Unique("Seen")));
        await Give(a, b, "characters", await Character(a));
        await Give(b, a, "jutsu", await Make.Jutsu(b.Http));
        await Counts(a, 2, 1);
        await Counts(b, 1, 2);

        // Seeded without a creator: everyone has it, though nobody shares it
        Assert.Contains(List((await a.Http.Get("/api/social"))["open"]!, "skills"), s => s!.Str("name") == "Vampiric Dew");
    }

    // ── Hidden skills and jutsu ─────────────────────────────────────────────

    private static async Task<bool> Sees(Player p, string kind, int id)
    {
        var listed = (await p.Http.Get($"/api/{kind}")).AsArray().Any(x => x!.Int("id") == id);
        await p.Http.Get($"/api/{kind}/{id}", listed ? OK : NotFound); // list and lookup agree
        return listed;
    }

    [Fact]
    public async Task Unshared_skills_and_jutsu_are_hidden_and_unusable()
    {
        var (a, b) = await Friends(); // being friends isn't enough
        var name = Unique("Secret");
        var skill = await Skill(a, name);
        var jutsu = await Make.Jutsu(a.Http);
        Assert.False(await Sees(b, "skills", skill));
        Assert.False(await Sees(b, "jutsu", jutsu));
        Assert.True(await Sees(a, "skills", skill));
        Assert.True(await Sees(a, "jutsu", jutsu));
        Assert.Contains((await app.Admin.Get("/api/jutsu")).AsArray(), j => j!.Int("id") == jutsu);

        await b.Http.Put($"/api/skills/{skill}", SkillBody(name), NotFound);
        await b.Http.Delete($"/api/jutsu/{jutsu}", NotFound);
        await b.Http.Get($"/api/jutsu/{jutsu}/access", NotFound);
        await b.Http.Post("/api/characters", Make.CharacterBody(skills: new() { [name] = 1 }, owner: b.Id), BadRequest);
        var mine = await Character(b);
        await b.Http.Put($"/api/characters/{mine}", new { name = "X", skills = new Dictionary<string, int> { [name] = 1 } }, BadRequest);
        await b.Http.Post($"/api/characters/{mine}/jutsu", new { jutsuId = jutsu, level = 1 }, NotFound);
    }

    [Fact]
    public async Task A_shared_character_shows_its_skills_and_jutsu_while_they_are_on_it()
    {
        var (a, b) = await Friends();
        var name = Unique("OnSheet");
        var skill = await Skill(a, name);
        var jutsu = await Make.Jutsu(a.Http);
        var ch = await Character(a, new() { [name] = 5 });
        await a.Http.Post($"/api/characters/{ch}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);
        await Give(a, b, "characters", ch);
        Assert.True(await Sees(b, "skills", skill));
        Assert.True(await Sees(b, "jutsu", jutsu));
        // B can save the shared sheet with them on it
        await b.Http.Put($"/api/characters/{ch}", new { name = "Saved", skills = new Dictionary<string, int> { [name] = 6 } });

        await a.Http.Delete($"/api/characters/{ch}/jutsu/{jutsu}");
        Assert.False(await Sees(b, "jutsu", jutsu));
        await a.Http.Delete(Share(b, "characters", ch));
        Assert.False(await Sees(b, "skills", skill));
    }

    [Fact]
    public async Task What_is_on_your_own_sheet_survives_unfriending()
    {
        var (a, b) = await Friends();
        var name = Unique("Taught");
        var skill = await Skill(a, name);
        var jutsu = await Make.Jutsu(a.Http);
        var spare = await Make.Jutsu(a.Http);
        await Give(a, b, "skills", skill);
        await Give(a, b, "jutsu", jutsu);
        await Give(a, b, "jutsu", spare);
        var mine = await Character(b, new() { [name] = 2 });
        await b.Http.Post($"/api/characters/{mine}/jutsu", new { jutsuId = jutsu, level = 1 }, Created);

        await a.Http.Delete($"/api/social/friends/{b.Id}");
        Assert.True(await Sees(b, "skills", skill));
        Assert.True(await Sees(b, "jutsu", jutsu));
        Assert.False(await Sees(b, "jutsu", spare));
        await b.Http.Put($"/api/characters/{mine}", new { name = "Still", skills = new Dictionary<string, int> { [name] = 3 } });
    }

    [Fact]
    public async Task Seeded_and_creatorless_ones_stay_visible_to_all()
    {
        var stranger = await app.NewUser();
        var skills = (await stranger.Http.Get("/api/skills")).AsArray();
        Assert.Contains(skills, s => s!.Str("name") == "Taijutsu");
        Assert.Contains(skills, s => s!.Str("name") == "Vampiric Dew"); // seeded without a creator, not canonical
        using var scope = app.Services.CreateScope();
        var canonical = await scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>().Jutsu.CountAsync(j => j.IsCanonical);
        Assert.Equal(canonical, (await stranger.Http.Get("/api/jutsu")).AsArray().Count(j => j!["isCanonical"]!.GetValue<bool>()));
    }
}
