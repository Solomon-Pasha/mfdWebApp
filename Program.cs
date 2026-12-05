// ---------------------------------------------------------------------------
// Program.cs
// ---------------------------------------------------------------------------

using System.Text.Json.Serialization;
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
builder.Services.AddSingleton<FatedToDie.Combat.CombatSessionStore>();


var app = builder.Build();




using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<FatedToDieDbContext>();
    db.Database.Migrate();
    await SkillSeeder.SeedAsync(db);
    await KnownJutsuSeeder.SeedAsync(db);   // insert-only: never overwrites edited jutsu
}

app.UseStaticFiles();
app.UseRouting();

// Session middleware runs before controllers so every request has the
// user attached to HttpContext.Items before any controller action runs.
app.UseMiddleware<SessionMiddleware>();

app.MapControllers();

app.Run();
