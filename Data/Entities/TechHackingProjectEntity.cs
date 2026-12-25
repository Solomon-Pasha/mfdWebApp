// ---------------------------------------------------------------------------
// TechHackingProjectEntity.cs
// Stores a Technique Hacking research project and its daily log.
//
// Schema design notes:
// - TN and CompletionTarget are mutable — flaws from failed rolls can
//   lower both mid-project, and the engine updates them when the GM
//   inputs a flaw.
// - The jutsu spec (submitted by the player) is stored as JSON text,
//   matching the design doc's description of players providing a spec
//   sheet as a table + written description.
// - Flaws and perks accumulated during research are stored in the
//   TechHackingDayEntity log rows rather than denormalized into separate
//   columns, keeping the project entity itself stable.
// - Post-completion days (up to TH AB additional days for Refinement
//   only) are tracked via PostCompletionDaysUsed.
//
// ProjectStatus and AllocationPolicy are defined in
// FatedToDie.Common/SharedEnums.cs and available via GlobalUsings.cs.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class TechHackingProjectEntity
{
    public int Id { get; set; }

    /// <summary>Character undertaking the research.</summary>
    public required string CharacterId { get; set; }
    public CharacterEntity Character { get; set; } = null!;

    public required string ProjectName { get; set; }

    /// <summary>
    /// The original submitted spec sheet, as free text / markdown.
    /// Players provide this as a table + written description per the rules.
    /// </summary>
    public required string SpecJson { get; set; }

    public JutsuElement Element { get; set; }
    public JutsuType JutsuType { get; set; }

    /// <summary>
    /// True if the target is a Tweak (stunt) rather than a New Ninjutsu.
    /// Affects XP cost of the result and shareability.
    /// </summary>
    public bool IsTweak { get; set; }

    /// <summary>
    /// If IsTweak, the Id of the jutsu being tweaked.
    /// </summary>
    public int? BasedOnJutsuId { get; set; }

    // ----------------------------------------------------------------
    // TN and progress — mutable as flaws are applied
    // ----------------------------------------------------------------

    /// <summary>
    /// Current TN. Starts at the QM-set value; lowered by flaws.
    /// </summary>
    public int CurrentTn { get; set; }

    /// <summary>
    /// Original QM-set TN before any flaw reductions. Kept for the log.
    /// </summary>
    public int OriginalTn { get; set; }

    /// <summary>
    /// Completion points needed to finish. Recomputed from
    /// OriginalCompletionTarget each time a flaw reduces the TN, using the
    /// same proportion (TechHackingEngine.ApplyFlaw), so it always reflects
    /// the TN as it is now.
    /// </summary>
    public int CompletionTarget { get; set; }

    /// <summary>
    /// Completion target as the QM set it, before any flaw. Set when the
    /// project starts and never changed, so several flaws don't compound
    /// (each flaw works from these numbers, not from CompletionTarget).
    /// </summary>
    public int OriginalCompletionTarget { get; set; }

    public int CompletionProgress { get; set; }
    public int RefinementProgress { get; set; }

    /// <summary>
    /// Number of post-completion days used (max = TH AB of the character).
    /// </summary>
    public int PostCompletionDaysUsed { get; set; }

    public ProjectStatus Status { get; set; } = ProjectStatus.InProgress;

    /// <summary>
    /// Default allocation policy. Can be overridden per day in
    /// TechHackingDayEntity.
    /// </summary>
    public AllocationPolicy DefaultPolicy { get; set; } = AllocationPolicy.MinimumCompletion;

    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }

    // Navigation
    public List<TechHackingDayEntity> Days { get; set; } = new();
}

/// <summary>
/// Log of a single research day within a project.
/// </summary>
public sealed class TechHackingDayEntity
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public TechHackingProjectEntity Project { get; set; } = null!;

    public int DayNumber { get; set; }

    // ----------------------------------------------------------------
    // Rolls
    // ----------------------------------------------------------------

    /// <summary>Character's base TH score + bonuses before dice.</summary>
    public int CharacterBaseScore { get; set; }

    /// <summary>Element bonus applied this day (AB of highest element jutsu).</summary>
    public int ElementBonus { get; set; }

    /// <summary>4dF result for the character's roll.</summary>
    public int CharacterDiceResult { get; set; }

    /// <summary>Character's total roll = BaseScore + ElementBonus + Dice.</summary>
    public int CharacterTotal { get; set; }

    /// <summary>Current TN at the start of this day (before any flaw applied).</summary>
    public int TnAtRoll { get; set; }

    /// <summary>4dF result for the TN's dice (TH uses contested TN roll).</summary>
    public int TnDiceResult { get; set; }

    /// <summary>TN total = TnAtRoll + TnDiceResult.</summary>
    public int TnTotal { get; set; }

    /// <summary>
    /// Raw shifts = (CharacterTotal - TnTotal). Negative = failure.
    /// Actual usable shifts = floor(raw / 3), capped at CR AB.
    /// </summary>
    public int RawShifts { get; set; }

    /// <summary>Usable shifts after /3 and CR AB cap.</summary>
    public int UsableShifts { get; set; }

    // ----------------------------------------------------------------
    // Allocation — may differ from project default if player overrides
    // ----------------------------------------------------------------

    public AllocationPolicy PolicyUsed { get; set; }
    public bool WasPlayerOverride { get; set; }

    public int CompletionBought { get; set; }
    public int RefinementBought { get; set; }

    // ----------------------------------------------------------------
    // Failure handling
    // ----------------------------------------------------------------

    public bool WasFailure { get; set; }

    /// <summary>
    /// GM-entered flaw name, if this day failed and a flaw was applied.
    /// Null until the GM inputs it (project status = AwaitingFlawInput).
    /// </summary>
    public string? FlawName { get; set; }

    /// <summary>
    /// Free-text description of the flaw's mechanical effect.
    /// </summary>
    public string? FlawDescription { get; set; }

    /// <summary>
    /// How much this flaw reduced the TN. Engine uses this to
    /// recalculate CompletionTarget proportionally.
    /// </summary>
    public int TnReductionFromFlaw { get; set; }

    public DateTimeOffset ResolvedAt { get; set; }
}
