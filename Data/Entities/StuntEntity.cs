// ---------------------------------------------------------------------------
// StuntEntity.cs
// Stunt definitions (rules: Stunts; Buff Stacking → combination stunts;
// design document: "Stunt"). A stunt has no level: it is bought once for a
// fixed XP cost and bends the rules in a small way — a niche bonus, a new
// use of a skill, the right to buy a gated skill (Sealsmith → Sealing), or
// the right to stack two or three buffs on one roll (combination stunts,
// 100 XP for two buffs, 200 XP for three).
//
// Prerequisites and effects are JSON, like jutsu features, because their
// shape is still settling and nothing queries inside them server-side
// except the controller's own checks (shapes: Models/Stunts.cs):
//   PrerequisitesJson: { skills:[{skill,minRank}], jutsu:[{jutsuId?,name?,
//                        element?,minLevel?}], stunts:[{stuntId,name}],
//                        other }
//   EffectJson:        { buffs: BuffDef[] (features/combat/lib/types.ts shape),
//                        combines: [{kind,jutsuId?,element?,label}] | null,
//                        unlocksSkills: string[] }
// The free-text EffectText is always the rules text; the structured parts
// are what the app can read.
//
// Bloodlines are stunts too, tagged "stunt:Bloodline" (StuntTags), bought
// for 0 XP: they're innate, but holding one is what other stunts check (e.g.
// the Vampiric Dew stunts need the Wakahisa bloodline). One table keeps one
// picker, one requirement kind and one place on the sheet (owner's call).
//
// Ownership mirrors jutsu: CreatorId + StuntAccess rows; canonical (seeded)
// stunts are visible to everyone and can't be deleted or renamed.
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class StuntEntity
{
    public int Id { get; set; }
    public required string Name { get; set; }

    /// <summary>Short summary shown in lists.</summary>
    public string? Description { get; set; }

    /// <summary>Grouping, e.g. "General", "Combination", "Sealing" (StuntCategories).</summary>
    public string Category { get; set; } = "General";

    /// <summary>XP to buy the stunt (rules: Experience → Buy Stunts).</summary>
    public int XpCost { get; set; }

    /// <summary>What a character needs before buying it. See file header.</summary>
    public string PrerequisitesJson { get; set; } = "{}";

    /// <summary>Structured effect the app can read. See file header.</summary>
    public string EffectJson { get; set; } = "{}";

    /// <summary>The rules text of what the stunt does.</summary>
    public string? EffectText { get; set; }

    /// <summary>Anything else: costs in play, rulings, source.</summary>
    public string? Notes { get; set; }

    public string TagsJson { get; set; } = "[]";

    /// <summary>Seeded from the players' Known Stunts document.</summary>
    public bool IsCanonical { get; set; }

    /// <summary>User id of the creator; null for canonical stunts.</summary>
    public string? CreatorId { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    public List<StuntAccessEntity> Access { get; set; } = new();
}

/// <summary>A player who can see and take a non-canonical stunt.</summary>
public sealed class StuntAccessEntity : IAccessGrant
{
    public int StuntId { get; set; }
    public required string PlayerId { get; set; }
    public required string GrantedById { get; set; }
    public DateTimeOffset GrantedAt { get; set; }

    public StuntEntity Stunt { get; set; } = null!;
}
