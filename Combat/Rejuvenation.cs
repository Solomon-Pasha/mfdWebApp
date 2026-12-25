// ---------------------------------------------------------------------------
// Rejuvenation.cs
// The arithmetic of Rapid Rejuvenation (.claude/docs/known-jutsu.md, "Rapid
// Rejuvenation"): a Medical Ninjutsu roll against TN 10 × the target's current
// physical stress. Each step down costs shifts equal to the stress it leaves
// (lowering s → s−1 costs s shifts); the rightmost marked box clears per step.
// Pure, so the rules can be tested without a fight.
// ---------------------------------------------------------------------------

namespace FatedToDie.Combat;

public static class Rejuvenation
{
    /// <summary>The Mild Mental Consequence every recipient gains after the fight.</summary>
    public const string BorrowedEnergy = "Borrowed Energy, Repaid with Interest";

    /// <summary>Target number: 10 × the target's current physical stress.</summary>
    public static int TargetNumber(int physicalStress) => 10 * physicalStress;

    /// <summary>Stress marked on a physical track: the filled boxes.</summary>
    public static int StressOf(bool[] filled) => filled.Count(f => f);

    /// <summary>
    /// Lowers stress with <paramref name="shifts"/> shifts of success.
    /// Cleared holds the boxes now empty; Spent is the shifts used; the rest
    /// are unspent. Stress that costs more than the shifts stays put.
    /// </summary>
    public static (bool[] Filled, int Cleared, int Spent) Apply(bool[] filled, int shifts, int floor = 0)
    {
        var boxes = (bool[])filled.Clone();
        int stress = StressOf(boxes);
        int cleared = 0, spent = 0;
        // Kamui backlash (floor) can't be healed: stop at that count
        while (stress > floor && shifts >= stress)
        {
            shifts -= stress;
            spent += stress;
            int right = Array.FindLastIndex(boxes, b => b);
            boxes[right] = false;
            stress--;
            cleared++;
        }
        return (boxes, cleared, spent);
    }
}
