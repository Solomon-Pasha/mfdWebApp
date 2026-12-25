// ---------------------------------------------------------------------------
// JutsuEffects.cs
// What a jutsu does to units when it is cast on them (as opposed to rolling
// an attack): the "combat effects" block of a jutsu's FeaturesJson, written
// by the jutsu creator (features/jutsu/lib/jutsuCalc.ts → JutsuCombatEffects).
//
//   buffs       bonuses / penalties to skills or an element
//               (rules: Ninjutsu → Skill Bonus / Skill Penalty; Buff Stacking)
//   powerUp     an aspect with free tags for the target, e.g. "Power of the
//               Pangolin" (rules: Maneuver; Multi-Taggable advantage)
//   armor       Armor:N, ablative or not (rules: Armor)
//   initiative  bonus to initiative when cast before combat starts
//               (rules: Initiative; "Affects Initiative" advantage)
//   movement    moves the user when cast (Vacuum Step, Waterspout Leap,
//               Substitution) or pushes the target of a hit (Water Dragon
//               Bullet, Gale Repulsion) — rules: Movement; "Effect is how
//               many zones it lets you move"
//   zone        a zone effect: zone aspect with tags, raised borders,
//               buffs/debuffs on everyone inside, a hazard each round
//               (Wind Wall, Hiding in the Mist, Bleeding River, Bile)
//   rejuvenate  Rapid Rejuvenation: a Medical Ninjutsu heal of an ally's
//               physical stress (its own endpoint, not a cast)
//   construct   a barrier with Durability (own stress track, TN 10 per
//               point) that attacks must break first and that can trap a
//               target (Whirlwind Barrier, Geode Coffin), or a persistent
//               jutsu that is free to reuse while it lasts (Water Whip)
//
// Amounts are formulas over the cast (see EffectFormula) so the same sheet
// covers "+3×Effect", "+level/3", "+AB" and "equal to the current armor".
//
// Skill lists accept skill names and these groups (mirrored in the
// frontend's features/combat/lib/abilities.ts → matchesSkill):
//   group:melee            abilities that attack or defend in Melee
//   group:physical-combat  abilities that attack or defend Melee/Ranged/Area
//   group:physical         physical combat + Athletics + Physique
//   group:any              everything
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.Json.Nodes;

namespace FatedToDie.Combat;

/// <summary>An amount worked out at cast time.</summary>
public sealed record EffectFormula
{
    /// <summary>"effect" k×Effect · "level" level÷k · "ab" k×AB(level) ·
    /// "flat" k · "armor" k×current armor of the same cast.</summary>
    public string Kind { get; init; } = "effect";
    public double K { get; init; } = 1;
    /// <summary>"up" or "down" — how "level" and fractional results round.</summary>
    public string Round { get; init; } = "up";

    public int Eval(int effect, int level)
    {
        double v = Kind switch
        {
            "level" => K == 0 ? 0 : level / K,
            "ab"    => K * CombatProfiles.Ab(level),
            "flat"  => K,
            "armor" => 0, // linked to the live armor rating; see ActiveBuff
            _       => K * effect,
        };
        return Amounts.Clamp(Round == "down" ? Math.Floor(v) : Math.Ceiling(v - 1e-9));
    }

    /// <summary>Signed AB multiple for the roll log when this is k×AB; else null.</summary>
    public double? AbK(bool negative) => Kind == "ab" ? (negative ? -Math.Abs(K) : Math.Abs(K)) : null;

    public string Describe() => Kind switch
    {
        "level" => $"level/{K:0.##}",
        "ab"    => K == 1 ? "AB" : $"{K:0.##}×AB",
        "flat"  => $"{K:0.##}",
        "armor" => K == 1 ? "current armor" : $"{K:0.##}×armor",
        _       => K == 1 ? "Effect" : $"{K:0.##}×Effect",
    };
}

/// <summary>One bonus or penalty a cast hands out.</summary>
public sealed record BuffDef
{
    /// <summary>Skill names or group:* tokens. Empty when <see cref="Element"/> is set.</summary>
    public List<string> Skills { get; init; } = new();
    public string? Element { get; init; }
    public EffectFormula Formula { get; init; } = new();
    /// <summary>A penalty (debuff). Debuffs all apply; buffs stack only through owned combination stunts (BuffStacking).</summary>
    public bool Negative { get; init; }
    /// <summary>Second value the GM can switch to (e.g. Living Roots while moving).</summary>
    public EffectFormula? Alt { get; init; }
    public string? AltLabel { get; init; }
    /// <summary>"target" (whoever the jutsu is cast on) or "zone" (everyone in
    /// the target's zone when it's cast, e.g. Hiding in the Mist).</summary>
    public string Who { get; init; } = "target";

    public string TargetText => Element is not null ? $"{Element} rolls" : SkillMatch.Describe(Skills);
}

/// <summary>An aspect with free tags for the target (rules: Maneuver).</summary>
public sealed record PowerUpDef
{
    public string Aspect { get; init; } = "";
    /// <summary>Free tags given (and refilled each round when <see cref="Refresh"/> = "round").</summary>
    public EffectFormula Tags { get; init; } = new();
    /// <summary>Times it may be tagged on one roll (Multi-Taggable N×).</summary>
    public int MaxPerRoll { get; init; } = 1;
    /// <summary>Rolls the aspect may help; empty = any.</summary>
    public List<string> Skills { get; init; } = new();
    /// <summary>"round" refills the tags every round; "once" gives them once.</summary>
    public string Refresh { get; init; } = "once";
    /// <summary>"self" (the target only) or "zone" (allies picked in the caster's zone).</summary>
    public string Share { get; init; } = "self";
    /// <summary>Lost when the holder leaves the zone it was cast in.</summary>
    public bool ZoneBound { get; init; }
}

/// <summary>Armor from a jutsu (rules: Armor).</summary>
public sealed record ArmorDef
{
    public EffectFormula Rating { get; init; } = new();
    /// <summary>Loses one point per shift it blocks; the jutsu ends at 0.</summary>
    public bool Ablative { get; init; }
    /// <summary>Also protects against energy attacks (Armor(Energy)).</summary>
    public bool Energy { get; init; }
}

/// <summary>Movement from a jutsu (rules: Movement; Effect = zones).
/// Ruling: the route costs 1 + Border per zone like a Sprint, up to
/// <see cref="Zones"/>, with <see cref="IgnoreBorder"/> border points
/// waived in total; walls always stop it.</summary>
public sealed record MovementDef
{
    /// <summary>"self": casting moves the user to a zone picked on the board.
    /// "target": a hit with this attack may push the target.</summary>
    public string Who { get; init; } = "self";
    public EffectFormula Zones { get; init; } = new();
    /// <summary>Border points ignored along the route (Vacuum Step: AB/2).</summary>
    public EffectFormula? IgnoreBorder { get; init; }
    /// <summary>Only along one row or column (no turns).</summary>
    public bool Straight { get; init; }
    /// <summary>Substitution (rules: Substitution → Movement Between Zones): when
    /// the zone crossed has a Border above 0, the jutsu's level is rolled and
    /// turned into an SDC as Sprint does; it must reach the Border or the user
    /// stays put. The action and CP are spent either way.</summary>
    public bool BorderCheck { get; init; }
    /// <summary>After a use, whether or not the user moved: −N to every roll
    /// until its next turn (Substitution: 2). 0 = none.</summary>
    public int OffBalance { get; init; }
}

/// <summary>A zone effect (rules: Maneuver on a zone; Border).</summary>
public sealed record ZoneEffectDef
{
    /// <summary>How many contiguous zones it covers (default 1).</summary>
    public EffectFormula Zones { get; init; } = new() { Kind = "flat", K = 1 };
    /// <summary>Zone aspect text; null/empty = none.</summary>
    public string? Aspect { get; init; }
    /// <summary>Free tags for the caster on the aspect.</summary>
    public EffectFormula Tags { get; init; } = new();
    /// <summary>"round" refills the caster's tags every round; "once".</summary>
    public string Refresh { get; init; } = "once";
    /// <summary>Border change for moving into or out of the zones.</summary>
    public EffectFormula? Border { get; init; }
    /// <summary>"atLeast" (Bleeding River, Wind Wall) or "add" (Flame Wall).</summary>
    public string BorderMode { get; init; } = "atLeast";
    public int? BorderCap { get; init; }
    /// <summary>Buffs / debuffs on everyone inside, while inside.</summary>
    public List<BuffDef> Buffs { get; init; } = new();
    /// <summary>The caster isn't affected by the buffs / hazard.</summary>
    public bool SparesCaster { get; init; }
    /// <summary>Stress everyone inside takes at the end of each round
    /// (ignores armor; Bile's 1 stress).</summary>
    public EffectFormula? HazardStress { get; init; }
    /// <summary>An attack on everyone inside at the end of each round:
    /// jutsu level + this, defended with <see cref="HazardDefence"/>.</summary>
    public EffectFormula? HazardAttack { get; init; }
    public string? HazardDefence { get; init; }
    /// <summary>Fires with the jutsu's area attack instead of a cast
    /// (Bleeding River Impalement). The zones it picks are the attack's
    /// zones; the jutsu can't be cast on its own. Permanent: the aspect and
    /// borders stay for the rest of the fight.</summary>
    public bool OnAttack { get; init; }
}

/// <summary>A lasting construct (rules: Durability; Attacking Objects).</summary>
public sealed record ConstructDef
{
    /// <summary>"barrier": shields units until broken. "persistent": the
    /// jutsu stays up and is free to use again while it lasts.</summary>
    public string Kind { get; init; } = "barrier";
    public string? Name { get; init; }
    /// <summary>Legacy only. Durability now comes from the jutsu's own
    /// Durability row (fixed, per-Effect table or formula —
    /// <see cref="AbilityProfile.DurabilityAt"/>); this is read only for
    /// sheets saved before the merge whose row is n/a.</summary>
    public EffectFormula? Durability { get; init; }
    /// <summary>The caster is inside / behind it.</summary>
    public bool ProtectsCaster { get; init; } = true;
    /// <summary>The unit it's cast on is caught inside and can't leave the
    /// zone while it stands (Whirlwind Barrier, Geode Coffin).</summary>
    public bool TrapsTarget { get; init; }
}

/// <summary>Rapid Rejuvenation (rules: known-jutsu.md): a Standard action
/// that lowers an ally's physical stress with a Medical Ninjutsu roll. Not
/// cast: <c>POST .../rejuvenate</c> does it (see Rejuvenation.cs).</summary>
public sealed record RejuvenateDef
{
    /// <summary>The jutsu's level the healer needs before it can be used.</summary>
    public int MinLevel { get; init; } = 10;
}

/// <summary>Kamui "Bend Space" (known-stunts.md → Kamui): the stunt action
/// is opened with <c>POST .../kamui/open</c> (free, 25 CP, 1 physical stress);
/// while open, <c>POST .../kamui/bend</c> stretches or compresses one border
/// per use. Not cast.</summary>
public sealed record BendSpaceDef
{
    /// <summary>Uses per opening.</summary>
    public int Uses { get; init; } = 3;
}

public sealed record CombatEffectsSpec
{
    public List<BuffDef> Buffs { get; init; } = new();
    public PowerUpDef? PowerUp { get; init; }
    public ArmorDef? Armor { get; init; }
    public EffectFormula? Initiative { get; init; }
    public MovementDef? Movement { get; init; }
    public ZoneEffectDef? Zone { get; init; }
    public ConstructDef? Construct { get; init; }
    public RejuvenateDef? Rejuvenate { get; init; }
    public BendSpaceDef? BendSpace { get; init; }

    public bool Any => Buffs.Count > 0 || PowerUp is not null || Armor is not null || Initiative is not null
                       || Movement is not null || Zone is not null || Construct is not null || Rejuvenate is not null
                       || BendSpace is not null;

    /// <summary>Casting it (rather than rolling it) does something: anything
    /// but a push-on-hit or a persistent attack.</summary>
    public bool Cast => Buffs.Count > 0 || PowerUp is not null || Armor is not null || Initiative is not null
                        || Movement is { Who: "self" } || Zone is { OnAttack: false } || Construct is { Kind: "barrier" };

    /// <summary>"unit" (right-click a unit), "zone" (a zone effect) or
    /// "move" (pick where the user goes).</summary>
    public string CastTarget => Zone is { OnAttack: false } ? "zone" : Movement is { Who: "self" } && !HasUnitParts ? "move" : "unit";

    private bool HasUnitParts => Buffs.Count > 0 || PowerUp is not null || Armor is not null || Initiative is not null || Construct is not null;

    private static readonly JsonSerializerOptions Lenient = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString,
    };

    /// <summary>Reads the effects out of a jutsu's FeaturesJson. Older sheets
    /// stored one buff as <c>buff: { target, skill | element, perEffect }</c>.</summary>
    public static CombatEffectsSpec? FromFeatures(string? featuresJson)
    {
        if (string.IsNullOrWhiteSpace(featuresJson)) return null;
        try
        {
            // Nulls dropped first, so "buffs": null reads as no buffs
            if (JsonNulls.Strip(JsonNode.Parse(featuresJson)) is not JsonObject features) return null;
            var root = features.Deserialize<JsonElement>();
            CombatEffectsSpec? spec = null;
            if (root.TryGetProperty("effects", out var fx) && fx.ValueKind == JsonValueKind.Object)
                spec = fx.Deserialize<CombatEffectsSpec>(Lenient);

            if (root.TryGetProperty("buff", out var legacy) && legacy.ValueKind == JsonValueKind.Object
                && (spec is null || spec.Buffs.Count == 0))
            {
                string? Str(string n) => legacy.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
                int per = legacy.TryGetProperty("perEffect", out var p) && p.TryGetInt32(out var pv) ? Math.Max(1, pv) : 1;
                bool element = string.Equals(Str("target"), "element", StringComparison.OrdinalIgnoreCase);
                var b = new BuffDef
                {
                    Skills = !element && Str("skill") is { } sk ? new List<string> { sk } : new(),
                    Element = element ? Str("element") : null,
                    Formula = new EffectFormula { Kind = "effect", K = per },
                };
                spec = (spec ?? new CombatEffectsSpec()) with { Buffs = new List<BuffDef> { b } };
            }
            return spec is { Any: true } ? spec : null;
        }
        catch (Exception e) when (e is JsonException or ArgumentException) { return null; } // ArgumentException: repeated key
    }
}

/// <summary>Skill lists with group tokens (see file header).</summary>
public static class SkillMatch
{
    private static readonly AttackKind[] Physical = { AttackKind.Melee, AttackKind.Ranged, AttackKind.Area };

    public static bool Matches(IReadOnlyCollection<string> skills, AbilityProfile p)
    {
        if (skills.Count == 0) return true;
        var kinds = p.AttackKinds.Concat(p.DefendsAgainst).ToList();
        foreach (var token in skills)
        {
            switch (token)
            {
                case "group:any": return true;
                case "group:melee":
                    if (kinds.Contains(AttackKind.Melee)) return true; break;
                case "group:physical-combat":
                    if (kinds.Any(Physical.Contains)) return true; break;
                case "group:physical":
                    if (kinds.Any(Physical.Contains) || p.Name is "Athletics" or "Physique") return true; break;
                default:
                    if (string.Equals(token, p.Name, StringComparison.OrdinalIgnoreCase)) return true; break;
            }
        }
        return false;
    }

    public static string Describe(IReadOnlyCollection<string> skills) =>
        skills.Count == 0 ? "any roll" : string.Join(", ", skills.Select(t => t switch
        {
            "group:melee" => "melee skills",
            "group:physical-combat" => "physical combat skills",
            "group:physical" => "physical skills",
            "group:any" => "any roll",
            _ => t,
        }));
}
