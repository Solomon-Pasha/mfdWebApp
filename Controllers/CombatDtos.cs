// ---------------------------------------------------------------------------
// CombatDtos.cs
// What the combat endpoints take and return (CombatController*.cs). Mirrored
// in my-ftd-app/src/features/combat/lib/types.ts — change both together.
// ---------------------------------------------------------------------------

using FatedToDie.Combat;

namespace FatedToDie.Controllers;

public sealed record CreateSessionRequest
{
    public required string Name { get; init; }
    public string? Description { get; init; }

    /// <summary>
    /// True = actual game session; results can be committed to character
    /// sheets. False (default) = theoretical/sandbox; results are never
    /// written back regardless of what is requested.
    /// </summary>
    public bool IsCanonical { get; init; }
}

public sealed record AddZoneRequest
{
    public required string Label { get; init; }
    public int X { get; init; }
    public int Y { get; init; }
    public int BorderNorth { get; init; }
    public int BorderSouth { get; init; }
    public int BorderEast  { get; init; }
    public int BorderWest  { get; init; }
}

public sealed record UpdateZoneRequest
{
    public string? Label { get; init; }
    public int X { get; init; }
    public int Y { get; init; }
    public int BorderNorth { get; init; }
    public int BorderSouth { get; init; }
    public int BorderEast  { get; init; }
    public int BorderWest  { get; init; }
}

public sealed record AddEntityRequest
{
    public required string Name { get; init; }
    public required string CharacterId { get; init; }
    public int InitiativeScore { get; init; }
    public int ChakraMax { get; init; }
    public int FatePoints { get; init; }
    public int PhysicalStressBoxes { get; init; } = 3;
    public int MentalStressBoxes { get; init; } = 3;
    public string? ZoneId { get; init; }
    public List<string>? CharacterAspects { get; init; }
}

public sealed record AddFromCharacterRequest
{
    public required string CharacterId { get; init; }
    public required string ZoneId { get; init; }
}

public sealed record MoveEntityRequest
{
    public required string ZoneId { get; init; }

    /// <summary>GM override: ignore whose turn it is and the movement
    /// budget. The move costs nothing.</summary>
    public bool Force { get; init; }
}

public sealed record SpendActionRequest
{
    public ActionKind Kind { get; init; }

    /// <summary>Taken outside the entity's own turn (reflexive). Comes out
    /// of the same Standard / Supplemental pools.</summary>
    public bool Reflexive { get; init; }

    /// <summary>GM override: allow it outside the entity's turn without
    /// calling it reflexive.</summary>
    public bool Force { get; init; }
}

public sealed record AdjustActionRequest
{
    public ActionKind Kind { get; init; }
    public int Delta { get; init; }

    /// <summary>True = change the per-turn allowance; false = only what's
    /// left this round.</summary>
    public bool PerTurn { get; init; }
}

public sealed record MovementAdjustRequest
{
    public int Delta { get; init; }
}

public sealed record SetBorderRequest
{
    /// <summary>"N", "E", "S" or "W".</summary>
    public required string Direction { get; init; }
    public int Value { get; init; }
}

public sealed record AbilitySkill
{
    public required string Name { get; init; }
    public int Rank { get; init; }
    public string? Specialization { get; init; }
    public required string Category { get; init; }
    public List<string> Tags { get; init; } = new();
    public required AbilityProfile Profile { get; init; }
}

public sealed record AbilityJutsu
{
    public int JutsuId { get; init; }
    public required string Name { get; init; }
    public JutsuType Type { get; init; }
    public JutsuElement Element { get; init; }
    public int Level { get; init; }
    public List<string> Tags { get; init; } = new();
    /// <summary>Chakra cost at Effect 1 (see Profile.CpPerEffect for the rest).</summary>
    public int? ChakraCost { get; init; }
    /// <summary>True if the spec sheet has a Skill Bonus advantage — used to
    /// classify untagged jutsu as buffs.</summary>
    public bool HasSkillBonus { get; init; }
    public string? Description { get; init; }
    public required AbilityProfile Profile { get; init; }
}

/// <summary>Identifies one of an entity's skills ("skill" + Name) or jutsu
/// ("jutsu" + JutsuId).</summary>
public sealed record AbilityRef
{
    public required string Kind { get; init; }
    public string? Name { get; init; }
    public int? JutsuId { get; init; }
}

public sealed record AttackRequest
{
    public required AbilityRef Ability { get; init; }
    public required string TargetEntityId { get; init; }
    /// <summary>Maneuver (place an aspect) instead of an Attack (stress).</summary>
    public bool Maneuver { get; init; }
    /// <summary>Jutsu Effect to cast at (1..MaxEffect). Ignored for skills.</summary>
    public int Effect { get; init; } = 1;
    /// <summary>Target's defence. Null = undefended (attacker rolls vs TN 0).</summary>
    public AbilityRef? Defence { get; init; }
    /// <summary>Aspect invokes, consequence penalties, circumstance…</summary>
    public int AttackerModifier { get; init; }
    public int DefenderModifier { get; init; }
    /// <summary>Carried weapon used with Melee / Ranged Weapons (null = the best that reaches).</summary>
    public int? ItemId { get; init; }
    /// <summary>GM override of the Weapon rating.</summary>
    public int? Weapon { get; init; }
    /// <summary>Pull punches: inflict at most this much stress.</summary>
    public int? StressCap { get; init; }
    public string? AspectText { get; init; }
    public bool AspectFragile { get; init; }
    /// <summary>Taken outside the attacker's turn (same action pools).</summary>
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
    /// <summary>A source of the jutsu's element is nearby (Elemental
    /// Requirement; otherwise −10 strain at casting).</summary>
    public bool ElementSource { get; init; }
    /// <summary>The GM says a conditional attack bonus / malus applies.</summary>
    public bool Condition { get; init; }
    /// <summary>Movement "target" jutsu: where a hit pushes the target.</summary>
    public string? PushZoneId { get; init; }

    /// <summary>Aspects each side invokes on this roll (paid with a free
    /// tag if the roller holds one, otherwise a Fate Point).</summary>
    public List<InvokeRef>? AttackerInvokes { get; init; }
    public List<InvokeRef>? DefenderInvokes { get; init; }

    /// <summary>Ids of each side's consequences the GM rules hurt this roll
    /// (−½ / −1 / −2 × AB of the rank rolled; rules: Consequences and Injury).</summary>
    public List<string>? AttackerConsequences { get; init; }
    public List<string>? DefenderConsequences { get; init; }
}

/// <summary>One invoke: a board aspect / consequence by id, or one of the
/// roller's own sheet aspects by text. Set exactly one.</summary>
public sealed record InvokeRef
{
    public string? AspectId { get; init; }
    public string? SheetAspect { get; init; }
}

public sealed record RollDetail
{
    public required string Name { get; init; }
    public int Rank { get; init; }
    public int[] Dice { get; init; } = Array.Empty<int>();
    public int Modifier { get; init; }
    public int Total { get; init; }
    /// <summary>Invokes on this roll, e.g. "“Will of Fire” +3 (1 FP)".</summary>
    public List<string> Invokes { get; init; } = new();
    /// <summary>The buff that applied, e.g. "Flame Aura +4" (already in Modifier).</summary>
    public string? Buff { get; init; }
    /// <summary>Itemised total, e.g. "20 (Taijutsu) + 0 (dice 0 0 0 0) + 6 (2AB; Invokes) = 26".</summary>
    public string? Breakdown { get; init; }
}

public sealed record CastRequest
{
    public required int JutsuId { get; init; }
    public required string TargetEntityId { get; init; }
    public int Effect { get; init; } = 1;
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
    /// <summary>A source of the jutsu's element is nearby (Elemental
    /// Requirement; otherwise −10 strain at casting).</summary>
    public bool ElementSource { get; init; }
    /// <summary>Zone effect: the zones it covers (first one in range, the
    /// rest contiguous). Empty = the caster's zone.</summary>
    public List<string>? ZoneIds { get; init; }
    /// <summary>Movement "self" jutsu: where the user goes.</summary>
    public string? DestinationZoneId { get; init; }
    /// <summary>Allies in the caster's zone who also get a shared power-up aspect.</summary>
    public List<string>? AllyIds { get; init; }
}

public sealed record AreaTarget
{
    public required string EntityId { get; init; }
    /// <summary>Null = undefended (TN 0).</summary>
    public AbilityRef? Defence { get; init; }
    public int Modifier { get; init; }
    /// <summary>This target's consequences that hurt its defence roll.</summary>
    public List<string>? Consequences { get; init; }
}

public sealed record AreaAttackRequest
{
    public required AbilityRef Ability { get; init; }
    /// <summary>Zone hit (zone mode).</summary>
    public string? ZoneId { get; init; }
    /// <summary>Zones hit (zones mode): the first in range, the rest contiguous.
    /// May catch nobody.</summary>
    public List<string>? ZoneIds { get; init; }
    /// <summary>Units caught; in melee mode the first is the main target.</summary>
    public List<AreaTarget>? Targets { get; init; }
    public bool Maneuver { get; init; }
    public int Effect { get; init; } = 1;
    public int AttackerModifier { get; init; }
    public List<InvokeRef>? AttackerInvokes { get; init; }
    public List<string>? AttackerConsequences { get; init; }
    public int? Weapon { get; init; }
    public int? StressCap { get; init; }
    public string? AspectText { get; init; }
    public bool AspectFragile { get; init; }
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
    /// <summary>A source of the jutsu's element is nearby (Elemental
    /// Requirement; otherwise −10 strain at casting).</summary>
    public bool ElementSource { get; init; }
    public bool Condition { get; init; }
}

public sealed record AreaTargetResult
{
    public required string TargetId { get; init; }
    public RollDetail? Defender { get; init; }
    public bool Hit { get; init; }
    public int Shifts { get; init; }
    public int StressToTarget { get; init; }
    public int? TargetBox { get; init; }
    public bool TargetOverflow { get; init; }
    public int ArmorBlocked { get; init; }
    public string? ArmorName { get; init; }
    public CombatAspect? Aspect { get; init; }
    public string Summary { get; init; } = "";
}

public sealed record AreaAttackResult
{
    public required string AttackerId { get; init; }
    public required string AbilityName { get; init; }
    public bool Maneuver { get; init; }
    public int? Effect { get; init; }
    public string? ZoneId { get; init; }
    /// <summary>Zones picked for a zones attack (Bleeding River).</summary>
    public List<string>? ZoneIds { get; init; }
    /// <summary>What the zones became (zones attack), for the log and the dialog.</summary>
    public string? ZoneNote { get; init; }
    public required RollDetail Attacker { get; init; }
    public int Weapon { get; init; }
    public StressTrackKind Track { get; init; }
    public int ChakraSpent { get; init; }
    public List<AreaTargetResult> Targets { get; init; } = new();
    public string Summary { get; init; } = "";
}

public sealed record SetBuffAltRequest
{
    public bool UseAlt { get; init; }
}

public sealed record AttackResult
{
    public required string AttackerId { get; init; }
    public required string TargetId { get; init; }
    public required string AbilityName { get; init; }
    public bool Maneuver { get; init; }
    public int? Effect { get; init; }
    public int Distance { get; init; }
    /// <summary>Item attacked with (Melee / Ranged Weapons only).</summary>
    public string? WeaponName { get; init; }
    public required RollDetail Attacker { get; init; }
    /// <summary>Null when undefended (TN 0).</summary>
    public RollDetail? Defender { get; init; }
    public bool Hit { get; init; }
    public int Shifts { get; init; }
    public int Weapon { get; init; }
    public StressTrackKind Track { get; init; }
    public int ChakraSpent { get; init; }
    public int StressToTarget { get; init; }
    public int? TargetBox { get; init; }
    public bool TargetOverflow { get; init; }
    public int StressToAttacker { get; init; }
    public int? AttackerBox { get; init; }
    public bool AttackerOverflow { get; init; }
    public CombatAspect? Aspect { get; init; }
    /// <summary>Stress taken off by armor (target's on a hit, attacker's on a counter).</summary>
    public int ArmorBlocked { get; init; }
    public string? ArmorName { get; init; }
    /// <summary>The attack hit a barrier instead (I1): what happened to it.</summary>
    public string? Barrier { get; init; }
    /// <summary>Zone the target was pushed to (H1), if any.</summary>
    public string? PushedTo { get; init; }
    public string Summary { get; init; } = "";
}

public sealed record ConstructDamageRequest
{
    public int Amount { get; init; }
}

/// <summary>GM places a scene object (door, vase, crate) in a zone (rules: Attacking Objects).</summary>
public sealed record AddObjectRequest
{
    public required string Name { get; init; }
    public required string ZoneId { get; init; }
    public required int Durability { get; init; }
}

/// <summary>An attack on a scene object. Same roll, range, weapon, chakra and
/// action rules as an Attack; the object rolls no defence (TN = Durability).</summary>
public sealed record ObjectAttackRequest
{
    public required AbilityRef Ability { get; init; }
    public required string ConstructId { get; init; }
    public int Effect { get; init; } = 1;
    public int AttackerModifier { get; init; }
    public int? ItemId { get; init; }
    public int? Weapon { get; init; }
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
    public bool ElementSource { get; init; }
    public bool Condition { get; init; }
    public List<InvokeRef>? AttackerInvokes { get; init; }
    public List<string>? AttackerConsequences { get; init; }
}

public sealed record ConsequenceInput
{
    public ConsequenceSeverity Severity { get; init; }
    public string Text { get; init; } = "";
}

public sealed record AbsorbRequest
{
    public required string PendingId { get; init; }
    public List<ConsequenceInput>? Consequences { get; init; }
    public bool TakeOut { get; init; }
}

public sealed record MeleePairRequest
{
    public required string EntityIdA { get; init; }
    public required string EntityIdB { get; init; }
}

public sealed record AddAspectRequest
{
    public required string Text { get; init; }
    public bool IsFragile { get; init; }

    /// <summary>
    /// Initial per-character tag pool. Key = entity id, value = number of
    /// free tags granted to that character. Typically just one entry for
    /// the creator: { "entity-alice": 1 }. Omit or send empty to create
    /// an aspect with no free tags (GM-placed scene aspects, etc.).
    /// </summary>
    public Dictionary<string, int>? Tags { get; init; }

    /// <summary>Maximum times this aspect can be tagged on a single roll.</summary>
    public int MultiTaggable { get; init; } = 1;

    public string? CreatedByCharacterId { get; init; }
}

public sealed record UseTagRequest
{
    /// <summary>Entity id of the character spending the tag.</summary>
    public required string CharacterId { get; init; }
}

public sealed record GrantTagRequest
{
    /// <summary>Entity id of the character receiving the tag.</summary>
    public required string CharacterId { get; init; }

    /// <summary>Number of tags to add. Defaults to 1.</summary>
    public int Count { get; init; } = 1;
}

// ── End-of-fight summary shapes (mirrored in features/combat/lib/types.ts) ─────────────────

public sealed record CombatSummarySkill(string Name, int Rank);

/// <summary>FromSheet: it was already on the sheet when the unit joined, so it
/// doesn't count towards Fate Points earned from this fight.</summary>
public sealed record CombatSummaryConsequence(string Severity, string Track, string Text, bool FromSheet = false, bool AfterFight = false);

/// <summary>Body of POST /api/combat/{id}/entities/{entityId}/rejuvenate: the
/// healer's Rapid Rejuvenation jutsu (its level gates it), the ally, and the
/// GM's modifier, invokes and consequence penalties on the Medical Ninjutsu roll.</summary>
/// <summary>Kamui: open the stunt action (free). Reflexive = off-turn.</summary>
public sealed record KamuiOpenRequest
{
    public required AbilityRef Ability { get; init; }
    public bool Reflexive { get; init; }
    public bool Force { get; init; }
}

/// <summary>Kamui: one use on the edge between two adjacent zones. Delta +1 stretches, −1 compresses.</summary>
public sealed record KamuiBendRequest
{
    public required string ZoneAId { get; init; }
    public required string ZoneBId { get; init; }
    public required int Delta { get; init; }
}

/// <summary>Kamui: cancel changes on an edge. Free. Force = GM, any caster's change.</summary>
public sealed record KamuiCancelRequest
{
    public required string ZoneAId { get; init; }
    public required string ZoneBId { get; init; }
    public bool Force { get; init; }
}

public sealed record RejuvenateRequest
{
    public required AbilityRef Ability { get; init; }
    public required string TargetEntityId { get; init; }
    public int Modifier { get; init; }
    public List<InvokeRef>? HealerInvokes { get; init; }
    public List<string>? HealerConsequences { get; init; }
}

/// <summary>Optional body of POST /api/combat/{id}/commit. No body (or {}) is
/// the plain write-back with no Fate Points earned.</summary>
public sealed record CombatCommitRequest
{
    /// <summary>The fight had meaningful stakes (rules: Fate Points from Conflicts).</summary>
    public bool MeaningfulStakes { get; init; }

    /// <summary>Combat entity ids of the winners. Only with MeaningfulStakes.</summary>
    public List<string>? WinnerIds { get; init; }
}

public sealed record CombatSummaryEntity
{
    public required string Id { get; init; }
    public required string CharacterId { get; init; }
    public required string Name { get; init; }
    public bool IsYours { get; init; }
    public bool IsNpc { get; init; }
    public bool IsTakenOut { get; init; }
    public required bool[] PhysicalStress { get; init; }
    public required bool[] MentalStress { get; init; }
    public int PendingStress { get; init; }
    public required List<CombatSummaryConsequence> Consequences { get; init; }
    public int ChakraCurrent { get; init; }
    public int ChakraMax { get; init; }
    public int FatePoints { get; init; }
    public required List<CombatSummarySkill> Skills { get; init; }
}
