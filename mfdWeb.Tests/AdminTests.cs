// Admin screen and research projects: the parts with a list to read.

using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class AdminTests(TestApp app)
{
    [Fact]
    public async Task Only_admins_get_in()
    {
        await app.Alice.Get("/api/admin/users", Forbidden);
        await app.Anonymous.Get("/api/admin/users", Unauthorized);
    }

    [Fact]
    public async Task Admin_lists_users() => await app.Admin.Get("/api/admin/users");

    [Fact]
    public async Task Research_projects_list()
    {
        await app.Alice.Get("/api/research/projects");
        await app.Anonymous.Get("/api/research/projects", Unauthorized);
    }
}
