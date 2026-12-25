// Technique Hacking research: the project lifecycle over the API, and the
// plain-text day log. Dice are random, so every roll here is chosen to come
// out the same way whatever the dice are: a TN of 1 against Technique
// Hacking 100 always succeeds, and a TN of 10,000 against rank 0 always fails.

using System.Linq;
using System.Net;
using System.Text.Json.Nodes;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

[Collection("api")]
public sealed class TechHackingTests(TestApp app)
{
    private static object StartBody(string characterId, string name = "Test Project", int tn = 1, int target = 5) => new
    {
        characterId,
        projectName = name,
        element = "None",
        jutsuType = "Utility",
        originalTn = tn,
        completionTarget = target,
        defaultPolicy = "MinimumCompletion",
    };

    private async Task<int> Start(string characterId, string name = "Test Project", int tn = 1, int target = 5)
    {
        var project = await app.Alice.Post("/api/research/projects", StartBody(characterId, name, tn, target), Created);
        return project.Int("id");
    }

    /// <summary>TH 100 against TN 1: success every time, whatever the dice.</summary>
    private Task<JsonNode> WinningDay(int projectId) =>
        app.Alice.Post($"/api/research/projects/{projectId}/days",
            new { techHackingRank = 100, chakraReservesRank = 0 });

    /// <summary>TH 0 against TN 10,000: failure every time, whatever the dice.</summary>
    private async Task FailingDay(int projectId) =>
        await app.Alice.Post($"/api/research/projects/{projectId}/days",
            new { techHackingRank = 0, chakraReservesRank = 0 });

    private Task<int> FailingProject(string characterId, string name = "Failing Project")
        => Start(characterId, name, tn: 10000);

    [Fact]
    public async Task Start_and_read_back()
    {
        var characterId = await Make.Character(app.Alice);
        var id = await Start(characterId, "Read Back");

        var project = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal("Read Back", project.Str("projectName"));
        Assert.Equal("InProgress", project.Str("status"));
        Assert.Equal(1, project.Int("originalTn"));
        Assert.Equal(1, project.Int("currentTn"));
        Assert.Equal(5, project.Int("completionTarget"));
        Assert.Empty(project["days"]!.AsArray());
    }

    [Fact]
    public async Task A_second_active_project_is_refused()
    {
        var characterId = await Make.Character(app.Alice);
        await Start(characterId, "First");

        await app.Alice.Post("/api/research/projects", StartBody(characterId, "Second"), Conflict);
    }

    [Fact]
    public async Task A_successful_day_is_logged_and_progress_matches_it()
    {
        var characterId = await Make.Character(app.Alice);
        var id = await Start(characterId);

        var result = await WinningDay(id);
        var day = result["day"]!;
        Assert.Equal(1, day.Int("dayNumber"));
        Assert.False(day["wasFailure"]!.GetValue<bool>());

        var project = await app.Alice.Get($"/api/research/projects/{id}");
        var days = project["days"]!.AsArray();
        Assert.Single(days);

        // Target 5 is more than one day's shifts can fill, so the project stays in progress,
        // and the stored completion equals what the day bought.
        Assert.Equal("InProgress", project.Str("status"));
        Assert.Equal(day.Int("completionBought"), project.Int("completionProgress"));
        Assert.Equal(1, project.Int("currentTn"));
    }

    [Fact]
    public async Task A_failed_day_blocks_the_project_until_a_flaw_is_entered()
    {
        var characterId = await Make.Character(app.Alice);
        var id = await FailingProject(characterId);

        await FailingDay(id);

        var project = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal("AwaitingFlawInput", project.Str("status"));
        Assert.True(project["days"]!.AsArray()[0]!["wasFailure"]!.GetValue<bool>());

        // While a flaw is awaited, another day is refused.
        await app.Alice.Post($"/api/research/projects/{id}/days",
            new { techHackingRank = 100, chakraReservesRank = 0 }, Conflict);

        // Enter the flaw: the project goes back to in progress and the flaw is logged on the day.
        await app.Alice.Post($"/api/research/projects/{id}/flaw",
            new { flawName = "Bad notes", flawDescription = "Half the seals are wrong.", tnReduction = 0 });

        project = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal("InProgress", project.Str("status"));
        Assert.Equal("Bad notes", project["days"]!.AsArray()[0]!.Str("flawName"));
    }

    [Fact]
    public async Task A_flaw_is_refused_when_none_is_awaited()
    {
        var characterId = await Make.Character(app.Alice);
        var id = await Start(characterId);

        await app.Alice.Post($"/api/research/projects/{id}/flaw",
            new { flawName = "Not needed", tnReduction = 0 }, Conflict);
    }

    [Fact]
    public async Task Abandoning_ends_the_project_and_refuses_more_days()
    {
        var characterId = await Make.Character(app.Alice);
        var id = await Start(characterId);

        await app.Alice.Post($"/api/research/projects/{id}/abandon");

        var project = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal("Abandoned", project.Str("status"));

        await app.Alice.Post($"/api/research/projects/{id}/days",
            new { techHackingRank = 100, chakraReservesRank = 0 }, Conflict);
    }

    [Fact]
    public async Task The_log_is_a_text_download_with_one_line_per_day()
    {
        var characterId = await Make.Character(app.Alice);
        var id = await FailingProject(characterId, "Log Test");

        await FailingDay(id);
        await app.Alice.Post($"/api/research/projects/{id}/flaw",
            new { flawName = "Bad notes", flawDescription = "Wrong seal.", tnReduction = 0 });
        await FailingDay(id);

        var response = await app.Alice.GetAsync($"/api/research/projects/{id}/log");
        Assert.Equal(OK, response.StatusCode);
        Assert.Equal("text/plain; charset=utf-8", response.Content.Headers.ContentType!.ToString());

        var disposition = response.Content.Headers.ContentDisposition!;
        Assert.Equal("Log-Test-research-log.txt", disposition.FileName?.Trim('"'));

        var text = await response.Content.ReadAsStringAsync();
        var lines = text.Split('\n');
        Assert.Equal(2, lines.Count(l => l.StartsWith("Day ")));
        Assert.Contains("Day 1:", text);
        Assert.Contains("Day 2:", text);
        Assert.Contains("Flaw: Bad notes", text);
        Assert.Contains("Flaw: not entered yet", text);
    }

    [Fact]
    public async Task The_log_of_a_new_project_says_no_days_were_rolled()
    {
        var characterId = await Make.Character(app.Alice);
        var id = await Start(characterId);

        var response = await app.Alice.GetAsync($"/api/research/projects/{id}/log");
        var text = await response.Content.ReadAsStringAsync();
        Assert.Contains("(No research days have been rolled yet.)", text);
        Assert.DoesNotContain("Day ", text);
    }

    [Fact]
    public async Task Two_flaws_work_out_the_target_from_the_original_numbers()
    {
        // The rules' example (target 20, TN 40, two flaws of 10) scaled up by 100 so the
        // failing rolls are certain: target 2000, TN 4000, two flaws of 1000. Working from
        // the original numbers gives 1500 after the first flaw and 1000 after the second.
        // Compounding would give 1500 then 750.
        var characterId = await Make.Character(app.Alice);
        var id = await Start(characterId, "Compounding", tn: 4000, target: 2000);

        await FailingDay(id);
        var first = await app.Alice.Post($"/api/research/projects/{id}/flaw",
            new { flawName = "First", tnReduction = 1000 });
        Assert.Equal(3000, first.Int("newTn"));
        Assert.Equal(1500, first.Int("newCompletionTarget"));

        var afterFirst = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal(2000, afterFirst.Int("originalCompletionTarget"));

        await FailingDay(id);
        var second = await app.Alice.Post($"/api/research/projects/{id}/flaw",
            new { flawName = "Second", tnReduction = 1000 });
        Assert.Equal(2000, second.Int("newTn"));
        Assert.Equal(1000, second.Int("newCompletionTarget"));

        var project = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal(1000, project.Int("completionTarget"));
        Assert.Equal(2000, project.Int("originalCompletionTarget"));
        Assert.Equal(4000, project.Int("originalTn"));

        var response = await app.Alice.GetAsync($"/api/research/projects/{id}/log");
        var text = await response.Content.ReadAsStringAsync();
        Assert.Contains("Completion 0/1000 (original 2000)", text);
    }

    [Fact]
    public async Task A_flaw_below_the_progress_still_leaves_one_point_to_go()
    {
        // TN 100, target 20. Five successful days (TH 200 against TN 100 always succeeds,
        // and CR AB 1 caps each day at one shift, so each buys one Completion) leave
        // progress at 5. A 90-point flaw would cut the target to floor(20 * 10 / 100) = 2,
        // but it must stay one point above the progress: 6.
        var characterId = await Make.Character(app.Alice);
        var id = await Start(characterId, "Floor", tn: 100, target: 20);
        for (int i = 0; i < 5; i++)
            await app.Alice.Post($"/api/research/projects/{id}/days",
                new { techHackingRank = 200, chakraReservesRank = 0 });

        var before = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal(5, before.Int("completionProgress"));

        await FailingDay(id);
        var flaw = await app.Alice.Post($"/api/research/projects/{id}/flaw",
            new { flawName = "Big", tnReduction = 90 });
        Assert.Equal(10, flaw.Int("newTn"));
        Assert.Equal(6, flaw.Int("newCompletionTarget"));

        var project = await app.Alice.Get($"/api/research/projects/{id}");
        Assert.Equal(6, project.Int("completionTarget"));
        Assert.Equal(20, project.Int("originalCompletionTarget"));
        Assert.Equal("InProgress", project.Str("status"));
    }

    [Fact]
    public async Task Unknown_projects_are_404()
    {
        await app.Alice.Get("/api/research/projects/999999", NotFound);
        await app.Alice.Get("/api/research/projects/999999/log", NotFound);
    }

    [Fact]
    public async Task Anonymous_callers_are_refused()
    {
        await app.Anonymous.Get("/api/research/projects/1", Unauthorized);
        await app.Anonymous.Get("/api/research/projects/1/log", Unauthorized);
    }
}
