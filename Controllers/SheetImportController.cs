// ---------------------------------------------------------------------------
// SheetImportController.cs
// POST /api/import/google-sheet { url } → { csv }
// Downloads one tab of a Google Sheet as CSV for the character creator's
// "Import from Google Sheets" panel. The browser can't fetch it itself
// (Google's export doesn't reliably allow other origins). Reading the sheet's
// layout and matching names to the registry happens in the client
// (features/characters/lib/sheetImport.ts); nothing is saved here.
//
// The address the user typed is never fetched: only the sheet id and tab id
// are taken from it, and redirects are followed only to Google's own hosts,
// so this endpoint can't be used to reach other servers.
// ---------------------------------------------------------------------------

using System.Text;
using System.Text.RegularExpressions;
using FatedToDie.Middleware;
using Microsoft.AspNetCore.Mvc;

namespace FatedToDie.Controllers;

[ServiceFilter(typeof(RequireAuthFilter))]
[ApiController]
[Route("api/import")]
public sealed partial class SheetImportController(IHttpClientFactory clients) : ControllerBase
{
    /// <summary>Named HttpClient; registered in Program.cs with auto-redirect off.</summary>
    public const string ClientName = "google-sheets";

    private const int MaxBytes = 5_000_000;
    private const int MaxRedirects = 5;

    [GeneratedRegex(@"^https://docs\.google\.com/spreadsheets/(?:u/\d+/)?d/([A-Za-z0-9_-]{20,100})(?:[/?#]|$)")]
    private static partial Regex SheetUrl();

    [GeneratedRegex(@"[?&#]gid=(\d{1,12})")]
    private static partial Regex Gid();

    [HttpPost("google-sheet")]
    public async Task<IActionResult> GoogleSheet([FromBody] SheetImportRequest request, CancellationToken cancellationToken)
    {
        var typed = request.Url?.Trim() ?? "";
        var id = SheetUrl().Match(typed);
        if (!id.Success)
            return BadRequest(new { message = "That isn't a Google Sheets address. Copy it from the browser while the sheet is open: https://docs.google.com/spreadsheets/d/…" });

        var gid = Gid().Match(typed);
        var url = new Uri($"https://docs.google.com/spreadsheets/d/{id.Groups[1].Value}/export?format=csv"
            + (gid.Success ? $"&gid={gid.Groups[1].Value}" : "")); // no gid = the first tab

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        try
        {
            var client = clients.CreateClient(ClientName);
            for (var hop = 0; hop <= MaxRedirects; hop++)
            {
                using var res = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, timeout.Token);

                if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is { } location)
                {
                    url = new Uri(url, location);
                    // A private sheet redirects to the sign-in page.
                    if (!IsSheetHost(url)) return NotShared();
                    continue;
                }
                if ((int)res.StatusCode is 401 or 403) return NotShared();
                if ((int)res.StatusCode is 400 or 404)
                    return BadRequest(new { message = "Google couldn't find that sheet or tab. Open the tab you want and copy the address again." });
                if (!res.IsSuccessStatusCode)
                    return Unavailable($"Google answered with an error ({(int)res.StatusCode}). Try again in a moment.");
                if (res.Content.Headers.ContentType?.MediaType != "text/csv") return NotShared();

                var csv = await ReadLimited(res.Content, timeout.Token);
                return csv is null
                    ? BadRequest(new { message = "That tab is too large to import (over 5 MB)." })
                    : Ok(new { csv });
            }
            return Unavailable("Google kept redirecting the request. Try again in a moment.");
        }
        catch (Exception e) when (e is HttpRequestException or IOException
            || e is OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            return Unavailable("Couldn't reach Google Sheets. Check the server's internet connection and try again.");
        }
    }

    private static bool IsSheetHost(Uri u) => u.Scheme == Uri.UriSchemeHttps && u.IsDefaultPort
        && (u.Host == "docs.google.com" || u.Host.EndsWith(".googleusercontent.com", StringComparison.Ordinal));

    private static async Task<string?> ReadLimited(HttpContent content, CancellationToken ct)
    {
        await using var stream = await content.ReadAsStreamAsync(ct);
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await stream.ReadAsync(chunk, ct)) > 0)
        {
            if (buffer.Length + read > MaxBytes) return null;
            buffer.Write(chunk, 0, read);
        }
        return Encoding.UTF8.GetString(buffer.GetBuffer(), 0, (int)buffer.Length);
    }

    private BadRequestObjectResult NotShared() => BadRequest(new
    {
        message = "That sheet isn't public. In Google Sheets choose Share and set general access to “Anyone with the link”, then try again.",
    });

    private ObjectResult Unavailable(string message) => StatusCode(StatusCodes.Status502BadGateway, new { message });
}

public sealed record SheetImportRequest
{
    public string? Url { get; init; }
}
