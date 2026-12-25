// ---------------------------------------------------------------------------
// Program.cs
// Startup: JSON options, SQLite, auth filters, combat store, migrations +
// seeding, then the HTTP pipeline.
//
// HTTPS: every plain-HTTP request is redirected to HTTPS, and outside
// Development the browser is told via HSTS to never use HTTP for this host
// again. Passwords are hashed in the browser (features/auth/passwordHash.ts), but a
// captured hash can still be replayed to log in here, so TLS is what
// actually protects logins and the session cookie. Behind a reverse proxy
// that terminates TLS, X-Forwarded-Proto tells us the original request was
// HTTPS so we don't redirect forever (trusts loopback proxies by default).
// ---------------------------------------------------------------------------

using System.Text.Json.Serialization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Data;
using FatedToDie.Middleware;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
        options.JsonSerializerOptions.ReferenceHandler =
            System.Text.Json.Serialization.ReferenceHandler.IgnoreCycles;
    });

var connectionString =
    builder.Configuration.GetConnectionString("FatedToDie")
    ?? "Data Source=fatedtodie.db";

builder.Services.AddDbContext<FatedToDieDbContext>(options =>
    options.UseSqlite(connectionString));

// Register auth filters so controllers can use [ServiceFilter(typeof(...))]
builder.Services.AddScoped<RequireAuthFilter>();
builder.Services.AddScoped<RequireAdminFilter>();
builder.Services.AddScoped<CharacterAccessFilter>();
builder.Services.AddSingleton<FatedToDie.Combat.CombatSessionStore>();
builder.Services.AddSingleton<FriendCodeGuard>();
// Google Sheets import: redirects are followed by hand so only Google's hosts are reached.
builder.Services.AddHttpClient(FatedToDie.Controllers.SheetImportController.ClientName)
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });

builder.Services.Configure<ForwardedHeadersOptions>(options =>
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto);
builder.Services.AddHsts(options =>
{
    options.MaxAge = TimeSpan.FromDays(365);
    options.IncludeSubDomains = true;
});


var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>();
    db.Database.Migrate();
    await SkillSeeder.SeedAsync(db);
    await KnownJutsuSeeder.SeedAsync(db);   // insert-only: never overwrites edited jutsu
    await KnownStuntSeeder.SeedAsync(db);   // insert-only; after jutsu so prerequisites can link them
    await ItemSeeder.SeedAsync(db);         // insert-only: common weapons
    await FriendCodes.BackfillAsync(db);    // accounts from before the Social tab
}

app.UseForwardedHeaders();
// HSTS is skipped in Development: browsers would remember it for localhost
// and force HTTPS onto every other local project too.
if (!app.Environment.IsDevelopment())
    app.UseHsts();
app.UseHttpsRedirection();

app.UseStaticFiles();
app.UseRouting();

// Session middleware runs before controllers so every request has the
// user attached to HttpContext.Items before any controller action runs.
app.UseMiddleware<SessionMiddleware>();

app.MapControllers();

app.Run();
