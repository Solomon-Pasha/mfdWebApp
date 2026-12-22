// ---------------------------------------------------------------------------
// KnownBug.cs
// Marks tests that describe the right behaviour but fail today because of a
// bug in the app. They are skipped (with the reason) so the suite stays green
// for everything else. To run them:  MFD_KNOWN_BUGS=1 dotnet test mfdWeb.Tests
// When a bug is fixed, change the attribute back to [Fact] / [Theory].
// ---------------------------------------------------------------------------

using Xunit;

namespace FatedToDie.Tests;

public static class KnownBugs
{
    public static string? SkipReason(string bug) =>
        Environment.GetEnvironmentVariable("MFD_KNOWN_BUGS") == "1" ? null : "Known bug: " + bug;
}

public sealed class KnownBugFactAttribute : FactAttribute
{
    public KnownBugFactAttribute(string bug) => Skip = KnownBugs.SkipReason(bug);
}

public sealed class KnownBugTheoryAttribute : TheoryAttribute
{
    public KnownBugTheoryAttribute(string bug) => Skip = KnownBugs.SkipReason(bug);
}
