// ---------------------------------------------------------------------------
// CombatModels.cs
// In-memory data model for the MfD combat simulator.
// Sessions are held in CombatSessionStore (singleton) and are lost on
// server restart — no database persistence.
//
// Rules references (MfD_Rules__Fated_to_Die.docx):
//   Zones / borders      p.43  "Locations are divided into zones..."
//   Melee                p.38  "Being at melee range means..."
//   Aspects / fragile    p.9   "Some aspects are 'fragile', meaning they
//                               disappear very quickly."
//   Scene aspects        p.43  "Throw down a smoke bomb to create the
//                               'Burst of Smoke' Aspect on the scene."
//   Character aspects    p.37  "You may invoke/tag each Aspect on your
//                               character sheet at most once per combat."
//   Melee pairs          p.38  "It is assumed that people will back out of
//                               melee range between rolls unless they
//                               explicitly engage in melee."
//   Initiative           p.37  "Once the initiative order is determined,
//                               the same initiative order is used for all
//                               subsequent rounds."
//   Stress / consequences p.35 "Consequences are injuries..."
//   Chakra boost         p.37  "At the start of each combat round..."
// ---------------------------------------------------------------------------

using System.Collections.Concurrent;

namespace FatedToDie.Combat;

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/// <summary>Lifecycle state of a combat session.</summary>
public enum CombatPhase
{
    /// <summary>Scene is being set up — zones, entities, and aspects can be
    /// freely added before initiative is rolled.</summary>
    Setup,

    /// <summary>Initiative has been determined and rounds are running.</summary>
    Active,

    /// <summary>Combat is over; the session is read-only.</summary>
    Ended,
}

public enum ConsequenceSeverity { Mild, Moderate, Severe }

// ---------------------------------------------------------------------------
// Aspect
// ---------------------------------------------------------------------------

/// <summary>
/// A narrative aspect that can be invoked for bonuses or compelled for
/// complications. Aspects exist on zones, on the scene, or on characters.
///
/// Tag model:
///   MultiTaggable — the maximum number of times this aspect can be tagged
///     on a single roll. Defaults to 1 (standard aspect). Aspects created
///     by jutsu with the Multi-Taggable advantage have higher values (2–5).
///     This is a design-time cap: it never changes after the aspect is created.
///
///   Tags — the current pool of free tags available on this aspect.
///     Tags are earned by:
///       - Creating an aspect via Maneuver (creator gets 1 tag)
///       - Consequences (attacker gets 1 tag when they inflict one)
///       - Jutsu effects that grant tags explicitly
///     Tags are spent by using them for a free invocation. Once the pool
///     reaches 0, further invocations cost a Fate Point.
///     Tags are kept separate from the MultiTaggable cap so that
///     effects that grant free tags (consequences, jutsu) can add to the
///     pool independently without conflating "how many times can this be
///     used per roll" with "how many free uses are currently available".
///
/// Rules references:
///   Multi-Taggable jutsu advantage (rules doc): +30/+60/+100/+150 strain
///     for 2×/3×/4×/5× taggable on the same roll.
///   Consequences: attacker always gets a free tag on infliction (p.35).
///   Aspect Tags (p.9): tag must be used by end of the turn after creation.
/// </summary>
public sealed record CombatAspect
{
    public required string Id { get; init; }
    public required string Text { get; set; }

    /// <summary>
    /// Maximum times this aspect can be tagged on a single roll.
    /// 1 = standard. 2–5 for Multi-Taggable jutsu aspects.
    /// </summary>
    public int MultiTaggable { get; set; } = 1;

    /// <summary>
    /// Per-character pool of free tags. Key = entity id, value = number of
    /// free tags that character currently holds on this aspect.
    ///
    /// Characters absent from the map have zero free tags and must spend a
    /// Fate Point to invoke. This matters in multi-party fights: the inflictor
    /// of a consequence gets a free tag; their opponent does not, so they
    /// cannot freely invoke the injury they didn't cause.
    ///
    /// Examples:
    ///   Aspect placed by Maneuver:  { "entity-alice": 1 }
    ///   Consequence inflicted by A on B, A passes tag to ally C:
    ///     after infliction: { "entity-alice": 1 }
    ///     after pass:       { "entity-charlie": 1 }  (Alice's tag moved)
    ///   Multi-Taggable aspect (2×) created by Alice, both tags kept:
    ///     { "entity-alice": 2 }
    ///   Jutsu grants a tag to every ally in the zone:
    ///     { "entity-alice": 1, "entity-bob": 1, "entity-charlie": 1 }
    /// </summary>
    public Dictionary<string, int> Tags { get; set; } = new();

    /// <summary>Whether this aspect disappears automatically at the end of
    /// the current round (e.g. "Flat-Footed").</summary>
    public bool IsFragile { get; set; }

    /// <summary>CharacterId of the entity that created this aspect via a
    /// Maneuver, or null if placed at scene setup by the GM.</summary>
    public string? CreatedByCharacterId { get; set; }

    /// <summary>Round on which this aspect was created.</summary>
    public int CreatedOnRound { get; set; }
}

// ---------------------------------------------------------------------------
// Stress and Consequences
// ---------------------------------------------------------------------------

/// <summary>
/// A stress track (physical or mental). Length is set by the character's
/// Physique (physical) or Resolve (mental) at combat start.
///
/// Filled boxes cannot be used for absorbing stress until cleared.
/// Characters are Taken Out when all boxes are filled and a Consequence
/// cannot absorb the remaining stress.
/// </summary>
public sealed class StressTrack
{
    public required int BoxCount { get; set; }

    /// <summary>Which boxes are filled. Index 0 = box 1 (1-stress box).</summary>
    public required bool[] Filled { get; set; }

    /// <summary>Returns the lowest available box that can absorb the given
    /// number of stress shifts, or -1 if none is available.</summary>
    public int FirstAvailableBox(int shifts)
    {
        for (int i = shifts - 1; i < Filled.Length; i++)
            if (!Filled[i]) return i;
        return -1;
    }
}

/// <summary>
/// A consequence taken when a stress track is overflowed.
/// Each consequence is itself an Aspect — the attacker who inflicted it
/// gets a free tag immediately. Uses the same Tags model as CombatAspect.
///
/// Penalty = Aspect bonus on relevant skill × severity multiplier:
///   Mild     = -0.5 × AB  (rounds to nearest int)
///   Moderate = -1   × AB
///   Severe   = -2   × AB
/// </summary>
public sealed class Consequence
{
    public required string Id { get; init; }
    public required ConsequenceSeverity Severity { get; set; }
    public required string Text { get; set; }

    /// <summary>
    /// Per-character pool of free tags on this consequence.
    /// Key = entity id of the character who holds the tag.
    /// Follows the same model as CombatAspect.Tags — the attacker who
    /// inflicted this consequence gets 1 tag; other characters have none
    /// and must spend a Fate Point to invoke.
    /// </summary>
    public Dictionary<string, int> Tags { get; set; } = new();

    /// <summary>Round on which this consequence clears (null = not yet
    /// assigned a recovery timeline).</summary>
    public int? ClearsOnRound { get; set; }
}

// ---------------------------------------------------------------------------
// Combat Entity (a character participating in the combat)
// ---------------------------------------------------------------------------

/// <summary>
/// Represents one character in the combat. Wraps the persistent character
/// record with in-combat transient state. Multiple entities from different
/// characters can exist in the same session (e.g. summons, clones).
/// </summary>
public sealed class CombatEntity
{
    public required string Id { get; init; }           // unique within session
    public required string CharacterId { get; set; }   // FK to CharacterEntity
    public required string Name { get; set; }

    // ---- Initiative -------------------------------------------------------

    /// <summary>Set from Alertness at combat start, then fixed for the
    /// session (per rules: "the same initiative order is used for all
    /// subsequent rounds").</summary>
    public int InitiativeScore { get; set; }

    /// <summary>Whether this entity has taken their action this round.</summary>
    public bool HasActedThisRound { get; set; }

    // ---- Resources --------------------------------------------------------

    public required StressTrack PhysicalStress { get; set; }
    public required StressTrack MentalStress { get; set; }

    public int ChakraMax { get; set; }
    public int ChakraCurrent { get; set; }

    /// <summary>Fate points available to this character this session.</summary>
    public int FatePoints { get; set; }

    // ---- Consequences -----------------------------------------------------

    /// <summary>Consequences are aspects — opponents get a free tag on each
    /// when inflicted. Mild/Moderate/Severe slots are exclusive per
    /// character (you can only have one of each).</summary>
    public List<Consequence> Consequences { get; set; } = new();

    // ---- Aspects ----------------------------------------------------------

    /// <summary>Character-sheet aspects copied in at combat start. Each may
    /// be invoked at most once per combat (rules p.37). The set here tracks
    /// which have been used — not the aspects themselves (those live on the
    /// permanent CharacterEntity).</summary>
    public List<string> CharacterAspectTexts { get; set; } = new();

    /// <summary>Ids of character-sheet aspects already invoked this combat.
    /// Once an aspect's text is in here, it cannot be invoked again.</summary>
    public HashSet<string> UsedCharacterAspects { get; set; } = new();

    /// <summary>Temporary aspects placed on this character during combat
    /// (by Maneuvers, jutsu effects, etc.).</summary>
    public List<CombatAspect> TemporaryAspects { get; set; } = new();

    // ---- Status -----------------------------------------------------------

    public bool IsTakenOut { get; set; }

    /// <summary>Whether this entity declared Full Defense this round.
    /// Cleared at start of next round. Grants AB bonus to all defences.</summary>
    public bool IsFullDefense { get; set; }

    /// <summary>Chakra boost declared at start of this round (0 = none).
    /// Maximum is the AB of the character's highest combat skill.
    /// Costs 5 CP to activate, lasts until end of round.</summary>
    public int ChakraBoostThisRound { get; set; }
}

// ---------------------------------------------------------------------------
// Zone
// ---------------------------------------------------------------------------

/// <summary>
/// An abstract area of variable size on the combat map.
///
/// Borders: the rules define a single Border value between any two adjacent
/// zones. We store four directional borders (N/S/E/W) to support a grid
/// layout on the combat board. A Border of 0 means free movement; positive
/// values represent obstacles (doors, rubble, an enemy holding a chokepoint).
/// Crossing costs (1 + Border) movement shifts.
///
/// Zone aspects: placed by Maneuvers on this specific zone (distinct from
/// scene aspects which are available everywhere).
/// </summary>
public sealed class CombatZone
{
    public required string Id { get; init; }
    public required string Label { get; set; }

    /// <summary>Grid position for the combat board renderer.</summary>
    public required ZonePosition Position { get; set; }

    // ---- Borders ----------------------------------------------------------
    // Value = difficulty of crossing in that direction.
    // 0 = open, positive integer = obstacle (cost = 1 + Border shifts).
    // -1 = impassable (wall, cliff).

    public int BorderNorth { get; set; }
    public int BorderSouth { get; set; }
    public int BorderEast  { get; set; }
    public int BorderWest  { get; set; }

    // ---- Contents ---------------------------------------------------------

    /// <summary>EntityIds of characters currently in this zone.</summary>
    public List<string> EntityIds { get; set; } = new();

    /// <summary>Aspects placed on this specific zone by Maneuvers.
    /// Distinct from scene-level aspects (which apply everywhere).</summary>
    public List<CombatAspect> ZoneAspects { get; set; } = new();
}

public sealed record ZonePosition(int X, int Y);

// ---------------------------------------------------------------------------
// Initiative Order
// ---------------------------------------------------------------------------

/// <summary>
/// One entry in the fixed initiative order for the session.
/// Established at the start of combat and does not change between rounds.
/// </summary>
public sealed record InitiativeEntry
{
    public required string EntityId { get; init; }
    public required string Name { get; init; }
    public required int Score { get; init; }

    /// <summary>Tiebreaker: Athletics score (rules p.37).</summary>
    public int AthleticsTiebreak { get; init; }
}

// ---------------------------------------------------------------------------
// Melee Pair
// ---------------------------------------------------------------------------

/// <summary>
/// Records that two entities are currently in melee range with each other.
/// Melee is opt-in and resets at the end of each round unless re-declared
/// (rules: "It is assumed that people will back out of melee range between
/// rolls unless they explicitly engage in melee").
///
/// Mechanical implications:
///   - Either entity can make melee attacks against the other.
///   - AOE -1 ("target + melee") includes both entities as a unit.
///   - An explosive hitting one entity in a pair also hits the other
///     (if they share a zone and are in melee).
/// </summary>
public sealed record MeleePair
{
    public required string EntityIdA { get; init; }
    public required string EntityIdB { get; init; }

    /// <summary>Round on which this melee engagement was declared.
    /// Pairs declared in round N are cleared at the end of round N unless
    /// one of the entities explicitly re-engages.</summary>
    public int DeclaredOnRound { get; init; }
}

// ---------------------------------------------------------------------------
// Combat Session
// ---------------------------------------------------------------------------

/// <summary>
/// The top-level container for a combat encounter. Held entirely in memory
/// by CombatSessionStore. Not persisted to the database.
/// </summary>
public sealed class CombatSession
{
    public required string Id { get; init; }
    public required string Name { get; set; }
    public string? Description { get; set; }

    public CombatPhase Phase { get; set; } = CombatPhase.Setup;
    public int Round { get; set; } = 1;

    /// <summary>Index into InitiativeOrder pointing at the entity whose
    /// turn it currently is. -1 during setup / between rounds.</summary>
    public int CurrentInitiativeIndex { get; set; } = -1;

    public DateTimeOffset CreatedAt { get; init; } = DateTimeOffset.UtcNow;

    /// <summary>
    /// When true, this combat represents an actual in-game event — its
    /// results (stress, consequences, chakra, fate points) can be committed
    /// back to the persistent character sheets once combat ends.
    ///
    /// When false (theoretical / sandbox mode), results are never written
    /// back regardless of what is requested. This lets the same tool be
    /// used for planning fights, testing jutsu interactions, and running
    /// genuine game sessions without risk of polluting character state.
    /// </summary>
    public bool IsCanonical { get; set; }

    /// <summary>
    /// True once CommitResults has been called and the persistent character
    /// sheets have been updated. Prevents double-commits. Only meaningful
    /// when IsCanonical = true.
    /// </summary>
    public bool ResultsCommitted { get; set; }

    // ---- Scene-level aspects -----------------------------------------------

    public List<CombatAspect> SceneAspects { get; set; } = new();

    // ---- Zones -------------------------------------------------------------

    public List<CombatZone> Zones { get; set; } = new();

    // ---- Entities ----------------------------------------------------------

    public Dictionary<string, CombatEntity> Entities { get; set; } = new();

    // ---- Initiative --------------------------------------------------------

    public List<InitiativeEntry> InitiativeOrder { get; set; } = new();

    // ---- Melee pairs -------------------------------------------------------

    public List<MeleePair> MeleePairs { get; set; } = new();

    // ---- Helpers -----------------------------------------------------------

    public CombatZone? ZoneOf(string entityId)
        => Zones.FirstOrDefault(z => z.EntityIds.Contains(entityId));

    public IEnumerable<string> MeleePartners(string entityId)
        => MeleePairs
            .Where(p => p.EntityIdA == entityId || p.EntityIdB == entityId)
            .Select(p => p.EntityIdA == entityId ? p.EntityIdB : p.EntityIdA);

    public bool AreInMelee(string entityIdA, string entityIdB)
        => MeleePairs.Any(p =>
            (p.EntityIdA == entityIdA && p.EntityIdB == entityIdB) ||
            (p.EntityIdA == entityIdB && p.EntityIdB == entityIdA));

    public void EndRound()
    {
        SceneAspects.RemoveAll(a => a.IsFragile);
        foreach (var zone in Zones)
            zone.ZoneAspects.RemoveAll(a => a.IsFragile);
        foreach (var entity in Entities.Values)
            entity.TemporaryAspects.RemoveAll(a => a.IsFragile);

        foreach (var entity in Entities.Values)
        {
            entity.HasActedThisRound = false;
            entity.IsFullDefense = false;
            entity.ChakraBoostThisRound = 0;
        }

        MeleePairs.Clear();
        Round++;
        CurrentInitiativeIndex = 0;
    }
}

// ---------------------------------------------------------------------------
// Session Store
// ---------------------------------------------------------------------------

/// <summary>
/// Singleton in-memory store for active combat sessions.
/// Registered as a singleton in Program.cs so all requests share the same
/// instance. Thread-safe via ConcurrentDictionary.
/// </summary>
public sealed class CombatSessionStore
{
    private readonly ConcurrentDictionary<string, CombatSession> _sessions = new();

    public CombatSession Create(string name, string? description = null)
    {
        var session = new CombatSession
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = name,
            Description = description,
        };
        _sessions[session.Id] = session;
        return session;
    }

    public CombatSession? Get(string id)
        => _sessions.TryGetValue(id, out var s) ? s : null;

    public IReadOnlyCollection<CombatSession> GetAll()
        => _sessions.Values.ToList();

    public bool Delete(string id)
        => _sessions.TryRemove(id, out _);
}
