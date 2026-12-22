// POST /api/import/google-sheet: which addresses are accepted, where redirects
// may go, and what each Google answer turns into. FakeGoogle stands in for
// Google (wired up in TestApp), keyed by the sheet id in the address.

using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Xunit;
using static System.Net.HttpStatusCode;

namespace FatedToDie.Tests;

public sealed class FakeGoogle : HttpMessageHandler
{
    public static string Id(string kind) => kind.PadRight(30, 'x');

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var uri = request.RequestUri!.AbsoluteUri;
        HttpResponseMessage Content(string text, string type)
        {
            var r = new HttpResponseMessage(OK) { Content = new ByteArrayContent(Encoding.UTF8.GetBytes(text)) };
            r.Content.Headers.ContentType = new MediaTypeHeaderValue(type);
            return r;
        }
        HttpResponseMessage Redirect(string to) => new(TemporaryRedirect) { Headers = { Location = new Uri(to) } };

        return Task.FromResult(uri switch
        {
            _ when uri.StartsWith("https://doc-01-sheets.googleusercontent.com/") => Content("Skills,Level\nŌ,5\n" + uri, "text/csv"),
            _ when !uri.StartsWith("https://docs.google.com/spreadsheets/d/") => throw new InvalidOperationException("Fetched " + uri),
            _ when uri.Contains(Id("good")) => Redirect("https://doc-01-sheets.googleusercontent.com/x?" + request.RequestUri.Query.TrimStart('?')),
            _ when uri.Contains(Id("private")) => Redirect("https://accounts.google.com/ServiceLogin"),
            _ when uri.Contains(Id("evil")) => Redirect("https://googleusercontent.com.example.org/"),
            _ when uri.Contains(Id("plain")) => Redirect("http://doc-01-sheets.googleusercontent.com/"),
            _ when uri.Contains(Id("loop")) => Redirect(uri),
            _ when uri.Contains(Id("html")) => Content("<html>", "text/html"),
            _ when uri.Contains(Id("huge")) => Content(new string('x', 5_000_001), "text/csv"),
            _ when uri.Contains(Id("down")) => new HttpResponseMessage(ServiceUnavailable),
            _ when uri.Contains(Id("offline")) => throw new HttpRequestException("offline"),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
    }
}

[Collection("api")]
public sealed class SheetImportTests(TestApp app)
{
    private static string Url(string kind, string tail = "/edit?gid=42#gid=42") =>
        $"https://docs.google.com/spreadsheets/d/{FakeGoogle.Id(kind)}{tail}";

    private Task<System.Text.Json.Nodes.JsonNode?> Import(string? url, HttpStatusCode expected) =>
        app.Alice.Send(HttpMethod.Post, "/api/import/google-sheet", new { url }, expected);

    [Theory]
    [InlineData("/edit?gid=42#gid=42", "gid=42")]
    [InlineData("/edit#gid=7", "gid=7")]
    [InlineData("", "format=csv")]
    public async Task Returns_the_tab_as_csv(string tail, string asked)
    {
        var csv = (await Import(Url("good", tail), OK))!.Str("csv");
        Assert.StartsWith("Skills,Level\nŌ,5\n", csv);
        Assert.EndsWith(asked, csv);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not a link")]
    [InlineData("http://localhost:5211/api/skills")]
    [InlineData("https://example.org/https://docs.google.com/spreadsheets/d/goodxxxxxxxxxxxxxxxxxxxxxxxxxx")]
    [InlineData("https://docs.google.com.example.org/spreadsheets/d/goodxxxxxxxxxxxxxxxxxxxxxxxxxx")]
    [InlineData("https://docs.google.com/document/d/goodxxxxxxxxxxxxxxxxxxxxxxxxxx/edit")]
    public async Task Other_addresses_are_refused(string? url) => await Import(url, BadRequest);

    [Theory]
    [InlineData("private", BadRequest)]
    [InlineData("evil", BadRequest)]
    [InlineData("plain", BadRequest)]
    [InlineData("html", BadRequest)]
    [InlineData("huge", BadRequest)]
    [InlineData("missing", BadRequest)]
    [InlineData("loop", BadGateway)]
    [InlineData("down", BadGateway)]
    [InlineData("offline", BadGateway)]
    public async Task Problems_are_explained(string kind, HttpStatusCode expected) =>
        Assert.NotEmpty((await Import(Url(kind), expected))!.Str("message"));

    [Fact]
    public async Task Needs_a_login() =>
        await app.Anonymous.Send(HttpMethod.Post, "/api/import/google-sheet", new { url = Url("good") }, Unauthorized);
}
