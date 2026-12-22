// ---------------------------------------------------------------------------
// SharedEnums.cs
// Canonical definitions for enums used across multiple namespaces
// (FatedToDie.Data, FatedToDie.Engine, FatedToDie.Controllers).
//
// Previously JutsuElement and JutsuType lived in FatedToDie.Data (inside
// JutsuEntity.cs) and AllocationPolicy was duplicated between
// FatedToDie.Data (TechHackingProjectEntity.cs) and FatedToDie.Engine
// (TechHackingEngine.cs). That caused compile errors when Engine code
// referenced Data types without a using directive, and when Controllers
// tried to pass a Data.AllocationPolicy to an Engine method expecting
// Engine.AllocationPolicy.
//
// All three are moved here into FatedToDie.Common, and GlobalUsings.cs
// adds a global using for this namespace so every file in the project
// can reference these without a per-file import.
// ---------------------------------------------------------------------------

namespace FatedToDie.Common;

public enum JutsuType
{
    Attack,
    Block,
    Sprint,
    Maneuver,
    Utility,        // non-combat techniques (e.g. Furrowed Brow of the Earth Mother)
    Buff,           // grants a roll bonus to a skill or an element (Skill Bonus jutsu);
                    // appended last because the column stores the enum's number
}

public enum JutsuElement
{
    None,           // non-elemental
    Fire,
    Water,
    Earth,
    Wind,
    Lightning,
    Shadow,         // Nara clan techniques; appended last because the column stores the enum's number
}

public enum AllocationPolicy
{
    MinimumCompletion,   // always buy exactly 1 Completion, rest to Refinement
    MaximumCompletion,   // always buy as much Completion as possible
    Balanced,            // split shifts evenly between tracks (completion first if odd)
    RefinementFocus,     // maximum Refinement while still meeting the min-1-Completion rule
}

public enum ProjectStatus
{
    InProgress,
    AwaitingFlawInput,   // failed roll — blocked until GM enters the flaw
    PostCompletion,      // Completion filled, grinding Refinement
    Complete,
    Abandoned,
}
