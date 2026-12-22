// ---------------------------------------------------------------------------
// RollBreakdown.cs
// Itemised skill-check totals for the combat log (rules: Skill Checks —
// skill + 4dF + modifiers; Fate Points — invokes; Consequences and Injury —
// penalties; Full Defense; Buff Stacking).
//
// Every number that goes into a roll is added as a RollTerm with a label
// ("Taijutsu", "dice", "Wind Dragon Rush", "Invokes", "Consequences",
// "Full Defense", "Modifier"…). Terms with the same label are summed into
// one group. A term that is a multiple of an Aspect Bonus carries that
// multiple (AbK); a group says "2AB" only if every part is AB-based.
// Format() gives e.g.
//   20 (Taijutsu) + 0 (dice 0 +3 −3 0) + 4 (2AB; Wind Dragon Rush)
//      + 6 (2AB; Invokes) − 5 (1.5AB; Consequences) = 25
// The AB is whichever one the source scales with: invokes, Full Defense
// and consequences use the rolled skill's AB; an "ab" formula on a buff or
// advantage row uses the jutsu's own level.
// ---------------------------------------------------------------------------

using System.Globalization;

namespace FatedToDie.Combat;

/// <summary>One number in a roll. <paramref name="AbK"/> = how many Aspect
/// Bonuses it is (signed), or null if it isn't AB-based.</summary>
public sealed record RollTerm(string Label, int Value, double? AbK = null);

public sealed class RollBreakdown
{
    private readonly List<RollTerm> _terms = new();
    private string? _diceText;

    public IReadOnlyList<RollTerm> Terms => _terms;
    public int Total => Amounts.Sum(_terms.Select(t => t.Value));

    /// <summary>The rolled skill / jutsu rank (always shown, first).</summary>
    public RollBreakdown Base(string name, int rank)
    {
        _terms.Insert(0, new RollTerm(name, rank));
        return this;
    }

    /// <summary>The four Fudge dice (always shown, even when they sum to 0).</summary>
    public RollBreakdown Dice(int[] dice)
    {
        _diceText = string.Join(" ", dice.Select(d => d > 0 ? $"+{d}" : d < 0 ? $"−{-d}" : "0"));
        _terms.Add(new RollTerm("dice", dice.Sum()));
        return this;
    }

    /// <summary>Adds a modifier; zero-valued ones are left out of the log.</summary>
    public RollBreakdown Add(string label, int value, double? abK = null)
    {
        if (value != 0) _terms.Add(new RollTerm(label, value, abK));
        return this;
    }

    public RollBreakdown AddRange(IEnumerable<RollTerm> terms)
    {
        foreach (var t in terms) Add(t.Label, t.Value, t.AbK);
        return this;
    }

    /// <summary>Everything except the base rank and dice (the old single "Modifier").</summary>
    public int ModifierTotal => Amounts.Sum(_terms.Skip(1).Where(t => t.Label != "dice").Select(t => t.Value));

    /// <summary>"20 (Taijutsu) + 4 (2AB; Wind Dragon Rush) − 5 (1.5AB; Consequences) = 19".</summary>
    public string Format()
    {
        var groups = new List<(string Label, int Value, double? AbK)>();
        foreach (var t in _terms)
        {
            int i = groups.FindIndex(g => g.Label == t.Label);
            if (i < 0) { groups.Add((t.Label, t.Value, t.AbK)); continue; }
            var g = groups[i];
            groups[i] = (g.Label, Amounts.Sum(new[] { g.Value, t.Value }), g.AbK is double k && t.AbK is double tk ? k + tk : null);
        }

        var sb = new System.Text.StringBuilder();
        for (int i = 0; i < groups.Count; i++)
        {
            var (label, value, abK) = groups[i];
            if (i == 0) sb.Append(value);
            else sb.Append(value < 0 ? " − " : " + ").Append(Math.Abs(value));

            var desc = label == "dice" && _diceText is not null ? $"dice {_diceText}" : label;
            sb.Append(abK is double k ? $" ({FormatK(Math.Abs(k))}AB; {desc})" : $" ({desc})");
        }
        sb.Append(" = ").Append(Total);
        return sb.ToString();
    }

    private static string FormatK(double k) => k.ToString("0.##", CultureInfo.InvariantCulture);
}
