// ---------------------------------------------------------------------------
// AmbushRules.cs
// The pure rules of an ambush at the start of a fight (rules: Ambushes):
// who holds the contest and what a cautious defender counts. Kept free of
// the session so the tie rule can be tested directly.
// ---------------------------------------------------------------------------

namespace FatedToDie.Combat;

public static class AmbushRules
{
    /// <summary>Stealth sets a Block: the defenders spot the ambusher on a
    /// tie, so only a strictly higher Stealth total holds.</summary>
    public static bool Holds(int stealthTotal, int spotTotal) => stealthTotal > spotTotal;

    /// <summary>A cautious defender may count 1.5 × Examination, rounded
    /// down, instead of Alertness (the higher of the two counts).</summary>
    public static int CautiousExamination(int examinationRating) => examinationRating * 3 / 2;
}

/// <summary>One side's roll in the ambush contest.</summary>
public sealed record AmbushRoll(string EntityId, string Name, string Skill, int Total, string Breakdown);

/// <summary>The ambush contest of the last start: null on the session when
/// the fight started normally. <c>LeadEntityId</c> is the ambusher who opens
/// the fight when it holds.</summary>
public sealed record AmbushOutcome(bool Holds, bool Cautious, AmbushRoll Stealth, AmbushRoll Spotting, string? LeadEntityId);
