// ---------------------------------------------------------------------------
// Aspects.cs
// Aspects on a character sheet. Invokes and Fate Points in combat are in
// Combat/CombatModels.cs (CombatAspect) and CombatController.PlanInvokes.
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
