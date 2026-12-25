// ---------------------------------------------------------------------------
// TestApp.cs
// Runs the real API in memory (migrations, seeders, auth, JSON options) on a
// throwaway SQLite file in the temp folder, deleted afterwards. The developer
// database (fatedtodie.db) is never opened: the connection string is
// overridden twice and checked before any test runs.
//
// Users are inserted straight into that database: an admin, Alice and Bob
// (who are friends, so they can share). NewUser() adds a stranger.
// All HTTP test classes share one app (collection "api"), so tests use
// Unique() names and never count rows in a whole table.
// ---------------------------------------------------------------------------

using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using FatedToDie.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace FatedToDie.Tests;

[CollectionDefinition("api")]
public sealed class ApiCollection : ICollectionFixture<TestApp> { }

public sealed class TestApp : WebApplicationFactory<Program>
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"mfd-test-{Guid.NewGuid():N}.db");

    public const string AdminId = "test-admin", AliceId = "test-alice", BobId = "test-bob";

    public HttpClient Admin { get; }
    public HttpClient Alice { get; }
    public HttpClient Bob { get; }
    public HttpClient Anonymous { get; }

    public TestApp()
    {
        using (var scope = Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>();
            if (db.Database.GetDbConnection().DataSource != _dbPath)
                throw new InvalidOperationException("Tests must run on the temporary database.");
            foreach (var (id, admin) in new[] { (AdminId, true), (AliceId, false), (BobId, false) })
            {
                AddUser(db, id, admin);
            }
            db.Friendships.Add(new FriendshipEntity
            {
                UserAId = AliceId, UserBId = BobId, RequestedById = AliceId, Accepted = true, CreatedAt = DateTimeOffset.UtcNow,
            });
            db.SaveChanges();
        }
        Admin = ClientFor(AdminId);
        Alice = ClientFor(AliceId);
        Bob = ClientFor(BobId);
        Anonymous = ClientFor(null);
    }

    private static void AddUser(FatedToDieDbContext db, string id, bool admin)
    {
        db.Users.Add(new UserEntity
        {
            Id = id, Username = id, PasswordHash = "unused", IsAdmin = admin, CreatedAt = DateTimeOffset.UtcNow,
            FriendCode = FriendCodes.NewAsync(db).Result,
        });
        db.Sessions.Add(new SessionEntity
        {
            Id = "session-" + id, UserId = id, CreatedAt = DateTimeOffset.UtcNow,
            ExpiresAt = DateTimeOffset.UtcNow.AddHours(1),
        });
    }

    public sealed record Player(string Id, string Code, HttpClient Http);

    /// <summary>A signed-in player with no friends and nothing of their own.</summary>
    public async Task<Player> NewUser()
    {
        var id = $"p{Guid.NewGuid():N}";
        using var scope = Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>();
        AddUser(db, id, false);
        await db.SaveChangesAsync();
        var http = ClientFor(id);
        return new Player(id, (await http.Get("/api/social")).Str("code"), http);
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("ConnectionStrings:FatedToDie", $"Data Source={_dbPath}");
        builder.UseSetting("Logging:LogLevel:Default", "None");
        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<DbContextOptions<FatedToDieDbContext>>();
            services.AddDbContext<FatedToDieDbContext>(o => o.UseSqlite($"Data Source={_dbPath}"));
            // Never call the real Google from tests (SheetImportTests).
            services.AddHttpClient(FatedToDie.Controllers.SheetImportController.ClientName)
                .ConfigurePrimaryHttpMessageHandler(() => new FakeGoogle());
        });
    }

    private HttpClient ClientFor(string? userId)
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"), HandleCookies = false, AllowAutoRedirect = false,
        });
        if (userId is not null)
            client.DefaultRequestHeaders.Add("Cookie", $"mfd_session=session-{userId}");
        return client;
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        SqliteConnection.ClearAllPools();
        foreach (var f in new[] { _dbPath, _dbPath + "-wal", _dbPath + "-shm" })
            if (File.Exists(f)) File.Delete(f);
    }
}

/// <summary>Short HTTP helpers: send, check the status, return the JSON.</summary>
public static class Http
{
    public static string Unique(string prefix) => $"{prefix} {Guid.NewGuid():N}";

    public static async Task<JsonNode?> Send(this HttpClient c, HttpMethod method, string url, object? body,
        HttpStatusCode expected)
    {
        using var req = new HttpRequestMessage(method, url);
        if (body is not null) req.Content = JsonContent.Create(body);
        using var res = await c.SendAsync(req);
        var text = await res.Content.ReadAsStringAsync();
        Assert.True(res.StatusCode == expected,
            $"{method} {url}: expected {(int)expected}, got {(int)res.StatusCode}: {text[..Math.Min(600, text.Length)]}");
        if (text.Length == 0) return null;
        try { return JsonNode.Parse(text); } catch (JsonException) { return null; }
    }

    public static async Task<JsonNode> Get(this HttpClient c, string url) => (await c.Send(HttpMethod.Get, url, null, HttpStatusCode.OK))!;
    public static Task<JsonNode?> Get(this HttpClient c, string url, HttpStatusCode s) => c.Send(HttpMethod.Get, url, null, s);
    public static async Task<JsonNode> Post(this HttpClient c, string url, object? body = null, HttpStatusCode s = HttpStatusCode.OK)
        => (await c.Send(HttpMethod.Post, url, body, s))!;
    public static async Task<JsonNode> Put(this HttpClient c, string url, object body, HttpStatusCode s = HttpStatusCode.OK)
        => (await c.Send(HttpMethod.Put, url, body, s))!;
    public static Task<JsonNode?> Delete(this HttpClient c, string url, HttpStatusCode s = HttpStatusCode.NoContent, object? body = null)
        => c.Send(HttpMethod.Delete, url, body, s);

    public static string Str(this JsonNode n, string key) => n[key]!.GetValue<string>();
    public static int Int(this JsonNode n, string key) => n[key]!.GetValue<int>();
}
