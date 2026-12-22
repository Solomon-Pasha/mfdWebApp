// ---------------------------------------------------------------------------
// Amounts.cs
// Limits on amounts worked out from user-written formulas (jutsu effects,
// stunt bonuses), so a typo like 1e300 gives a silly number instead of an
// integer overflow that fails every roll. Far above anything a real sheet
// reaches. Mirrored in the frontend's shared/amounts.ts.
// ---------------------------------------------------------------------------

using System.Text.Json.Nodes;

namespace FatedToDie.Common;

public static class Amounts
{
    /// <summary>Largest bonus, penalty, rating… either way.</summary>
    public const int Limit = 1_000_000;

    /// <summary>Most boxes a construct can have: each one is stored and drawn.</summary>
    public const int MaxDurability = 1_000;

    /// <summary>Highest skill rank / jutsu level (MAX_SKILL_LEVEL in jutsuCalc.ts).</summary>
    public const int MaxLevel = 120;

    /// <summary>An already rounded amount as an int within ±<see cref="Limit"/>.</summary>
    public static int Clamp(double v) => (int)Math.Clamp(v, -Limit, Limit);

    /// <summary>A sum that can't overflow, within ±<see cref="Limit"/>.</summary>
    public static int Sum(IEnumerable<int> values) => (int)Math.Clamp(values.Sum(v => (long)v), -Limit, Limit);
}

public static class JsonNulls
{
    /// <summary>Removes null properties and list items, so reading the JSON
    /// falls back to defaults (an empty list, not a null one).</summary>
    public static JsonNode? Strip(JsonNode? node)
    {
        if (node is JsonObject o)
            foreach (var (key, value) in o.ToList())
                if (value is null) o.Remove(key); else Strip(value);
        else if (node is JsonArray a)
            for (int i = a.Count - 1; i >= 0; i--)
                if (a[i] is null) a.RemoveAt(i); else Strip(a[i]);
        return node;
    }
}
