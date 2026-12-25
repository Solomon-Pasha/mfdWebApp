// ---------------------------------------------------------------------------
// TechHackingEngine.cs
// Pure logic for Technique Hacking research resolution. No EF Core
// dependencies — takes plain data in, returns results. The controller
// handles all DB reads/writes; this class handles only the rules.
//
// Key rules encoded (from the post-10156 rules document):
// - Character rolls: BaseScore + ElementBonus + 4dF
// - TN rolls: CurrentTN + 4dF  (contested — TN also rolls dice)
// - Shifts = (CharTotal - TNTotal) / 3, rounded up
// - Usable shifts capped at CR AB (Chakra Reserves Aspect Bonus)
// - Failure (raw shifts <= 0) → project blocked, GM must input flaw
// - Allocation: must buy >= 1 Completion per day if possible; rest
//   per policy or player override
// - Refinement cost escalates: first 3 at 1 shift, next 3 at 2, etc.
// - Post-completion: up to TH AB additional days, Refinement only
// ---------------------------------------------------------------------------

namespace FatedToDie.Engine;

public static class DiceRoller
{
    private static readonly Random _rng = Random.Shared;

    /// <summary>
    /// Rolls 4 Fate dice (each -1, 0, or +1) and returns their sum.
    /// Range: -4 to +4.
    /// </summary>
    public static int Roll4dF()
    {
        int total = 0;
        for (int i = 0; i < 4; i++)
            total += _rng.Next(3) - 1; // 0→-1, 1→0, 2→+1
        return total;
    }
}

public record DayRollInputs(
    int TechHackingRank,
    int ElementBonus,
    int ChakraReservesRank,       // for CR AB cap
    int CurrentTn,
    bool IsPostCompletion,
    int TechHackingRankForAbCap   // TH rank for post-completion AB days limit check
);

public record DayRollResult(
    int CharacterBaseScore,
    int ElementBonus,
    int CharacterDiceResult,
    int CharacterTotal,
    int TnAtRoll,
    int TnDiceResult,
    int TnTotal,
    int RawShifts,          // raw difference / 3
    int UsableShifts,       // capped by CR AB
    bool IsFailure
);

public record AllocationResult(
    int CompletionBought,
    int RefinementBought,
    int ShiftsWasted       // shifts that couldn't be spent
);

// AllocationPolicy is defined in FatedToDie.Common/SharedEnums.cs
// and available via GlobalUsings.cs — no local definition needed here.

public static class TechHackingEngine
{
    // ------------------------------------------------------------------
    // Aspect Bonus helper (the formula lives in Models/Skills.cs)
    // ------------------------------------------------------------------

    public static int AspectBonusForRank(int rank) => FatedToDie.Models.Skills.AspectBonusForRank(rank);

    // ------------------------------------------------------------------
    // Rolling
    // ------------------------------------------------------------------

    public static DayRollResult ResolveRoll(DayRollInputs inputs)
    {
        int charDice = DiceRoller.Roll4dF();
        int charTotal = inputs.TechHackingRank + inputs.ElementBonus + charDice;

        int tnDice = DiceRoller.Roll4dF();
        int tnTotal = inputs.CurrentTn + tnDice;

        int rawDiff = charTotal - tnTotal;
        // Ceiling division per the worked example: (7 points) / 3 = 3 shifts.
        // Negative rawDiff means failure; 0 also means failure (no shifts generated).
        bool isFailure = rawDiff <= 0;
        int rawShifts = isFailure ? 0 : (int)Math.Ceiling(rawDiff / 3.0);
        int crAb = AspectBonusForRank(inputs.ChakraReservesRank);
        int usableShifts = isFailure ? 0 : Math.Min(rawShifts, crAb);

        return new DayRollResult(
            CharacterBaseScore: inputs.TechHackingRank,
            ElementBonus: inputs.ElementBonus,
            CharacterDiceResult: charDice,
            CharacterTotal: charTotal,
            TnAtRoll: inputs.CurrentTn,
            TnDiceResult: tnDice,
            TnTotal: tnTotal,
            RawShifts: rawShifts,
            UsableShifts: usableShifts,
            IsFailure: isFailure
        );
    }

    // ------------------------------------------------------------------
    // Allocation
    // ------------------------------------------------------------------

    /// <summary>
    /// Cost of the Nth point of Refinement (1-indexed total purchased
    /// across the whole project so far — not just this day).
    /// First 3 → 1 shift each, next 3 → 2, next 3 → 3, etc.
    /// </summary>
    public static int RefinementPointCost(int refinementSoFar)
    {
        // refinementSoFar is the number already purchased BEFORE this point.
        // So the Nth point (1-indexed) costs ceil(N/3) shifts.
        return (int)Math.Floor(refinementSoFar / 3.0) + 1;
    }

    /// <summary>
    /// Allocates usable shifts between Completion and Refinement
    /// according to the given policy.
    ///
    /// Rules:
    /// - Must buy >= 1 Completion per day if: usableShifts >= 1 AND
    ///   Completion is not yet full (or in post-completion mode, in which
    ///   case Completion track is already done, so no Completion is bought).
    /// - Cannot buy more Completion than (CompletionTarget - CompletionSoFar).
    /// - Refinement cost escalates by tier.
    /// - All shifts must be spent if possible; wasted only if nothing can
    ///   be bought with them.
    /// </summary>
    public static AllocationResult Allocate(
        int usableShifts,
        int completionSoFar,
        int completionTarget,
        int refinementSoFar,
        bool isPostCompletion,
        AllocationPolicy policy)
    {
        if (usableShifts <= 0)
            return new AllocationResult(0, 0, 0);

        int completionNeeded = Math.Max(0, completionTarget - completionSoFar);
        int shifts = usableShifts;
        int completionBought = 0;
        int refinementBought = 0;

        if (isPostCompletion)
        {
            // Post-completion: only Refinement allowed.
            refinementBought = BuyMaxRefinement(ref shifts, refinementSoFar);
            return new AllocationResult(0, refinementBought, shifts);
        }

        // Must buy at least 1 Completion if we can and need to.
        bool mustBuyCompletion = completionNeeded > 0 && shifts >= 1;

        switch (policy)
        {
            case AllocationPolicy.MaximumCompletion:
                completionBought = Math.Min(shifts, completionNeeded);
                shifts -= completionBought;
                refinementBought = BuyMaxRefinement(ref shifts, refinementSoFar);
                break;

            case AllocationPolicy.MinimumCompletion:
                // Buy exactly 1 Completion (the minimum), spend rest on Refinement.
                if (mustBuyCompletion)
                {
                    completionBought = 1;
                    shifts -= 1;
                }
                refinementBought = BuyMaxRefinement(ref shifts, refinementSoFar);
                // If we ran out of shifts for Refinement and still have
                // Completion to buy and shifts left, buy Completion.
                int remainingCompletion = completionNeeded - completionBought;
                if (shifts > 0 && remainingCompletion > 0)
                {
                    int extra = Math.Min(shifts, remainingCompletion);
                    completionBought += extra;
                    shifts -= extra;
                }
                break;

            case AllocationPolicy.RefinementFocus:
                // Like MinimumCompletion but only buys Completion minimum;
                // identical behaviour here since we only guarantee the minimum.
                goto case AllocationPolicy.MinimumCompletion;

            case AllocationPolicy.Balanced:
                // Split shifts evenly between tracks. Completion-first on
                // odd numbers. Repeat until shifts exhausted or both tracks
                // can't take more.
                while (shifts > 0)
                {
                    bool boughtAnything = false;
                    int remainingC = completionNeeded - completionBought;
                    int refCost = RefinementPointCost(refinementSoFar + refinementBought);

                    if (remainingC > 0 && shifts >= 1)
                    {
                        completionBought++;
                        shifts--;
                        boughtAnything = true;
                    }
                    if (shifts >= refCost)
                    {
                        refinementBought++;
                        shifts -= refCost;
                        boughtAnything = true;
                    }
                    if (!boughtAnything) break;
                }
                // Ensure minimum 1 Completion if not yet bought.
                if (mustBuyCompletion && completionBought == 0 && shifts >= 1)
                {
                    completionBought = 1;
                    shifts--;
                }
                break;
        }

        return new AllocationResult(completionBought, refinementBought, shifts);
    }

    private static int BuyMaxRefinement(ref int shifts, int refinementSoFar)
    {
        int bought = 0;
        while (shifts > 0)
        {
            int cost = RefinementPointCost(refinementSoFar + bought);
            if (shifts < cost) break;
            shifts -= cost;
            bought++;
        }
        return bought;
    }

    // ------------------------------------------------------------------
    // Flaw application (called when GM inputs a flaw after a failure)
    // ------------------------------------------------------------------

    public record FlawApplicationResult(
        int NewTn,
        int NewCompletionTarget,
        string Summary
    );

    /// <summary>
    /// Applies a GM-entered flaw: reduces TN by the given amount and
    /// recalculates CompletionTarget in the same proportion the TN lost.
    /// Per the rules, total Completion needed shrinks with the TN so the
    /// project doesn't become easier to complete but harder to refine —
    /// the spec just got worse.
    /// </summary>
    /// <param name="originalTn">TN the QM set at the start (never changed).</param>
    /// <param name="originalCompletionTarget">Target the QM set at the start (never changed).
    /// The new target is always worked out from these, so several flaws don't compound.</param>
    public static FlawApplicationResult ApplyFlaw(
        int currentTn,
        int originalTn,
        int originalCompletionTarget,
        int completionProgress,
        int tnReduction)
    {
        int newTn = Math.Max(1, currentTn - tnReduction);

        // newTarget = floor(originalTarget * newTn / originalTn), in integers:
        // a double could round a whole number down (e.g. 14.999…). Both
        // inputs are positive, so integer division is the floor.
        long scaled = (long)originalCompletionTarget * newTn / originalTn;
        int newTarget = (int)Math.Max(
            (long)completionProgress + 1, // must still need at least 1 more shift
            scaled);

        return new FlawApplicationResult(
            NewTn: newTn,
            NewCompletionTarget: newTarget,
            Summary: $"TN reduced from {currentTn} to {newTn}; Completion target reduced to {newTarget}."
        );
    }

    // ------------------------------------------------------------------
    // Element bonus lookup helper
    // ------------------------------------------------------------------

    /// <summary>
    /// Given a character's jutsu levels keyed by element, computes the
    /// innate TH element bonus: AB of the highest-level jutsu in the
    /// target element. Returns 0 if the character has no jutsu in that
    /// element (or the element is None).
    /// </summary>
    public static int ElementBonus(
        IEnumerable<(JutsuElement element, int level)> characterJutsu,
        JutsuElement targetElement)
    {
        if (targetElement == JutsuElement.None) return 0;

        int maxLevel = characterJutsu
            .Where(j => j.element == targetElement)
            .Select(j => j.level)
            .DefaultIfEmpty(0)
            .Max();

        return AspectBonusForRank(maxLevel);
    }
}
