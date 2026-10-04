// ---------------------------------------------------------------------------
// Aspects.cs
// Aspects and Fate Points for Fated to Die.
//
// Key rules encoded here (see "Aspects" and "Fate Points" sections):
// - Aspects are TRUE: they affect the fiction whether or not anyone spends
//   a resource to invoke them. This module only models the bookkeeping
//   (who can invoke what, how many times); the engine/narrative layer is
//   responsible for actually applying an Aspect's truth to resolution.
// - Each Aspect on a character's own sheet can be invoked at most once per
//   scene (a combat, typically). Aspects belonging to others (the scene,
//   opponents, items) can be invoked as many times as can be paid for.
// - A "tag" is a one-time free invocation right, granted when you create
//   an Aspect (e.g. via a Maneuver) or discover a hidden one.
// ---------------------------------------------------------------------------

namespace FatedToDie.Models;

public enum AspectSource
{
    Character,    // on a PC/NPC's own sheet
    Consequence,  // a Consequence is itself an Aspect
    Scene,        // environment/situation
    Item,
    Boost         // a fragile, single-use Aspect (e.g. "Flat-Footed")
}

/// <summary>
/// An Aspect on a character, item, or scene. Mutable record (not a pure
/// `record` value type) because <see cref="InvokedThisSceneBy"/> and
/// <see cref="TagsAvailable"/> change throughout a combat without the
/// Aspect's identity changing — using a class with settable properties
/// avoids constantly reconstructing a record just to flip one field.
/// </summary>
public sealed class Aspect
{
    public required string Id { get; init; }
    public required string Name { get; init; } // e.g. "Will of Fire", "On Fire", "Broken Wrist"
    public required AspectSource Source { get; init; }

    /// <summary>Who/what this Aspect describes — a character ID, "scene", an item ID, etc.</summary>
    public required string AttachedTo { get; init; }

    /// <summary>Expires very quickly (typically end of round) if unused.</summary>
    public bool IsFragile { get; init; }

    /// <summary>Expires at a specified time, as opposed to being permanent.</summary>
    public bool IsTemporary { get; init; }

    /// <summary>Combat-internal round number this expires after, if IsTemporary/IsFragile.</summary>
    public int? ExpiresAfterRound { get; set; }

    /// <summary>
    /// Free invocations available on this Aspect right now. Tags are
    /// granted when the Aspect is created or a hidden Aspect is
    /// discovered, and must be used by the end of the following turn or
    /// they expire.
    /// </summary>
    public int TagsAvailable { get; set; }

    public int? TagsExpireAfterTurn { get; set; }

    /// <summary>
    /// Per-scene invocation tracking. A character's OWN Aspects can each
    /// be invoked at most once per scene; this set records which
    /// characterIds have already paid to invoke it this scene. Aspects
    /// belonging to the scene/opponents/items have no such limit (bounded
    /// only by Fate Point supply), so this stays empty for those.
    /// </summary>
    public HashSet<string> InvokedThisSceneBy { get; init; } = new();
}

/// <summary>
/// The result of successfully invoking an Aspect — a bonus to a roll. Per
/// the rules: +1 automatically, plus +1 per 10 points of the *unmodified*
/// skill rank being used, rounded down. Use
/// <see cref="Skills.AspectBonusForRank"/> to compute this from a rank.
/// </summary>
public sealed record AspectInvocationResult
{
    public required string AspectId { get; init; }
    public required int Bonus { get; init; } // equals Skills.AspectBonusForRank(unmodifiedSkillRank)
    public required bool CostFatePoint { get; init; } // false if this was a free tag instead
}

/// <summary>
/// A Compel — the QM (or another player) imposes a complication tied to
/// one of your Aspects, typically in exchange for a Fate Point to you.
/// Per the rules, the QM has final discretion on both spending and earning.
/// </summary>
public sealed record Compel
{
    public required string Id { get; init; }
    public required string AspectId { get; init; }
    public required string CharacterId { get; init; } // who is being compelled
    public required string Description { get; init; } // the complication being imposed
    public int FatePointsAwarded { get; init; } = 1;
    public bool Accepted { get; init; } // character/player can refuse a compel (GM discretion applies)
}

// ---------------------------------------------------------------------------
// Fate Points
// ---------------------------------------------------------------------------

public enum FatePointSpendType
{
    Reroll,        // reroll all dice on one roll, keeping original modifiers
    InvokeAspect,
    FlatBonus,     // half the Aspect Bonus, rounded down, when no relevant Aspect exists
    Declaration    // assert a plausibly-true minor detail about the scene
}

public sealed record FatePointTransaction
{
    public required string Id { get; init; }
    public required string CharacterId { get; init; }
    public required int Delta { get; init; } // positive = earned, negative = spent
    public required string Reason { get; init; } // e.g. "Invoked 'Will of Fire'", "Took a Consequence"
    public FatePointSpendType? SpendType { get; init; } // present when Delta < 0
    public string? RelatedAspectId { get; init; }
    public required DateTimeOffset Timestamp { get; init; }
}

public sealed record FatePointLedger
{
    public required string CharacterId { get; init; }
    public required int Current { get; init; }
    public required IReadOnlyList<FatePointTransaction> History { get; init; }
}

public static class FatePoints
{
    /// <summary>
    /// Flat bonus fallback when no relevant Aspect can be found. Per the
    /// rules this costs a Fate Point for half (rounded down) of what an
    /// Aspect invocation would give.
    /// </summary>
    public static int FlatBonusFromFatePoint(int unmodifiedSkillRank) =>
        Skills.FlatBonusForRank(unmodifiedSkillRank);
}
