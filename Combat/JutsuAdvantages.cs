// ---------------------------------------------------------------------------
// JutsuAdvantages.cs
// What a jutsu's Advantage / Disadvantage rows do in combat (rules: Ninjutsu
// → Jutsu Design System → Advantages & Disadvantages; examples from
// .claude/docs/known-jutsu.md).
//
// The jutsu creator offers preset rows with fixed costs (features/jutsu/lib/jutsuCalc.ts →
// ADV_PRESETS). A row is recognised by its `preset` key, read without any
// trailing tier ("skill-bonus-20" → skill-bonus, "multi-tag-3" → multi-tag),
// or, for sheets written before presets existed (and the seeded known
// jutsu), by its label. Rows that only affect the story (Permanent Effect,
// Sealless, Special Requirement…) cost strain but do nothing here.
//
//   reflexive            may be used off-turn (others are refused off-turn)
//   handsealless         needs no handseals, so it works while the user holds a
//                        melee weapon (every other jutsu needs them; rules: Weapons
//                        and Ninja Hands). Preset key "sealless"; older rows by label.
//   no-counter           can't be counterattacked
//   attack-ab / -effect / -2effect / penalty-ab   ± to this jutsu's attack roll
//   cond-attack-ab / cond-malus-ab                 the same, when the GM ticks
//                                                  "condition met" in the dialog
//   block-ab             + to defence rolls made with this jutsu
//   armor-piercing       halves the target's armor
//   no-stress            hits deal no stress (aspects / effects only)
//   static-effect        Effect can't be varied: always cast at the highest
//   breaks-painfully     ruling: when its ablative armor breaks the caster
//                        takes physical stress equal to the cast Effect
//   elemental-req        refused unless the caster has a source of the element
//                        (the dialogs ask); without it a source nearby gives
//                        −10 strain at casting (rules: At Time of Use)
//   clear-path / straight-path   refused when walls cut the target off /
//                        when a wall lies anywhere between user and target
//   multi-tag N          aspects it creates can be tagged N× on one roll;
//                        4×+ costs 1 stress when maxed
//   self-damage-max      the same backlash, bought as a disadvantage
//   affects-initiative   an Alertness bonus also counts for initiative
//   non-ablative         its armor doesn't wear down
//   excludes-melee       area attacks skip the caster's melee partners
//   selective            area attacks may leave units out (without it the GM
//                        must force a partial pick)
//   creates-aspect       an attack hit also places an aspect (1 free tag)
//   skill-bonus / skill-penalty   a buff or debuff (row params: skills,
//                        amount formula, on the target or the caster)
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.RegularExpressions;

namespace FatedToDie.Combat;

/// <summary>A ± to a roll from an advantage row.</summary>
public sealed record RollMod
{
    public required string Label { get; init; }
    public EffectFormula Formula { get; init; } = new();
    public bool Negative { get; init; }
    /// <summary>Only when the GM says the condition holds.</summary>
    public bool Conditional { get; init; }

    public int Eval(int effect, int level)
    {
        int v = Math.Abs(Formula.Eval(effect, level));
        return Negative ? -v : v;
    }
}

/// <summary>Params of a Skill Bonus / Skill Penalty preset row.</summary>
public sealed record AdvParams
{
    public List<string>? Skills { get; init; }
    public string? Element { get; init; }
    public EffectFormula? Formula { get; init; }
    /// <summary>"target" (whoever it's cast on) or "caster".</summary>
    public string? Who { get; init; }
}

/// <summary>Everything a jutsu's adv/dis rows change in combat.</summary>
public sealed record JutsuAdvantages
{
    public bool Reflexive { get; init; }
    /// <summary>Needs no handseals (see <see cref="AbilityProfile.NeedsHandseals"/>).</summary>
    public bool Handsealless { get; init; }
    public bool NoCounter { get; init; }
    public List<RollMod> AttackMods { get; init; } = new();
    public List<RollMod> DefenceMods { get; init; } = new();
    public bool ArmorPiercing { get; init; }
    public bool NoStress { get; init; }
    public bool StaticEffect { get; init; }
    public bool BreaksPainfully { get; init; }
    public bool ElementalRequirement { get; init; }
    /// <summary>"clear" or "straight" (path to the target), or null.</summary>
    public string? Path { get; init; }
    /// <summary>Times its aspects can be tagged on one roll (1 = normal).</summary>
    public int MultiTag { get; init; } = 1;
    public bool StressAtMax { get; init; }
    public bool AffectsInitiative { get; init; }
    public bool NonAblative { get; init; }
    public bool ExcludeMelee { get; init; }
    public bool Selective { get; init; }
    public bool CreatesAspect { get; init; }
    /// <summary>Buffs / debuffs on whoever the jutsu is cast on.</summary>
    public List<BuffDef> TargetBuffs { get; init; } = new();
    /// <summary>Buffs / debuffs on the caster whenever it's used.</summary>
    public List<BuffDef> CasterBuffs { get; init; } = new();
    /// <summary>Rows recognised, for display ("Reflexive Casting", …).</summary>
    public List<string> Recognised { get; init; } = new();

    public bool HasConditional => AttackMods.Any(m => m.Conditional);

    // ── Reading the rows ─────────────────────────────────────────────────────

    private sealed record Rule(string Id, bool Adv, Regex Label);

    private static Regex R(string p) => new(p, RegexOptions.IgnoreCase | RegexOptions.Compiled);

    // Order matters: the first rule whose label matches wins.
    private static readonly Rule[] Rules =
    {
        new("sealless",           true,  R(@"^(hand)?sealless")),
        new("reflexive",          true,  R(@"\breflexive\b")),
        new("no-counter",         true,  R(@"disallows counter|counter-?attack immunity|can.?t be counter")),
        new("cond-attack-ab",     true,  R(@"conditional attack bonus")),
        new("attack-2effect",     true,  R(@"attack bonus:?\s*\+?\s*2\s*\\?[*×x]\s*\(?effect")),
        new("attack-effect",      true,  R(@"attack bonus:?\s*\+?\s*effect")),
        new("attack-ab",          true,  R(@"attack bonus:?\s*\+?\s*ab\b")),
        new("block-ab",           true,  R(@"block bonus")),
        new("armor-piercing",     true,  R(@"armou?r.?piercing")),
        new("multi-tag",          true,  R(@"multi.?tag")),
        new("affects-initiative", true,  R(@"affects initiative")),
        new("non-ablative",       true,  R(@"non.?ablative")),
        new("excludes-melee",     true,  R(@"excludes user")),
        new("selective",          true,  R(@"selective")),
        new("creates-aspect",     true,  R(@"^(creates|applies) aspect")),
        new("cond-malus-ab",      false, R(@"conditional attack (malus|penalty)")),
        new("penalty-ab",         false, R(@"attack penalty:?\s*-?\s*ab\b")),
        new("no-stress",          false, R(@"does not deal stress")),
        new("static-effect",      false, R(@"static effect")),
        new("breaks-painfully",   false, R(@"breaks painfully")),
        new("elemental-req",      false, R(@"elemental requirement")),
        new("straight-path",      false, R(@"clear\s*\+\s*stra|straight path")),
        new("clear-path",         false, R(@"clear path")),
        new("self-damage-max",    false, R(@"self.?damage.*max")),
    };

    private static readonly JsonSerializerOptions Lenient = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString,
    };

    private static readonly EffectFormula Ab = new() { Kind = "ab", K = 1 };

    public static JutsuAdvantages From(IEnumerable<CombatProfiles.FeatureRow> rows)
    {
        bool handsealless = false, reflexive = false, noCounter = false, piercing = false, noStress = false, stat = false,
             breaks = false, elemReq = false, stressAtMax = false, init = false, nonAbl = false,
             exclMelee = false, selective = false, creates = false;
        string? path = null;
        int multi = 1;
        var atk = new List<RollMod>();
        var def = new List<RollMod>();
        var targetBuffs = new List<BuffDef>();
        var casterBuffs = new List<BuffDef>();
        var recognised = new List<string>();

        foreach (var row in rows)
        {
            bool isAdv = string.Equals(row.Key, "Advantage", StringComparison.OrdinalIgnoreCase);
            bool isDis = string.Equals(row.Key, "Disadvantage", StringComparison.OrdinalIgnoreCase);
            if (!isAdv && !isDis) continue;
            var label = (row.Label ?? row.Value ?? "").Trim();
            // Preset keys may carry a tier: skill-bonus-20, multi-tag-3 …
            string? id = string.IsNullOrEmpty(row.Preset) || row.Preset == "custom"
                ? null
                : Regex.Replace(row.Preset, @"-\d+$", "");
            if (id is "skill-bonus" or "skill-penalty")
            {
                if (ReadParams(row) is { } p && (p.Skills is { Count: > 0 } || p.Element is not null))
                {
                    var b = new BuffDef
                    {
                        Skills = p.Element is null ? p.Skills!.ToList() : new(),
                        Element = p.Element,
                        Formula = p.Formula ?? Ab,
                        Negative = id == "skill-penalty",
                    };
                    (p.Who == "caster" ? casterBuffs : targetBuffs).Add(b);
                    recognised.Add(label);
                }
                continue;
            }
            id ??= Rules.FirstOrDefault(r => r.Adv == isAdv && r.Label.IsMatch(label))?.Id;
            if (id is null) continue;
            bool known = true;
            switch (id)
            {
                case "reflexive" or "reflexive-restricted": reflexive = true; break;
                case "sealless": handsealless = true; break;
                case "no-counter": noCounter = true; break;
                case "attack-ab": atk.Add(new RollMod { Label = "+AB", Formula = Ab }); break;
                case "attack-effect": atk.Add(new RollMod { Label = "+Effect", Formula = new EffectFormula { Kind = "effect", K = 1 } }); break;
                case "attack-2effect": atk.Add(new RollMod { Label = "+2×Effect", Formula = new EffectFormula { Kind = "effect", K = 2 } }); break;
                case "penalty-ab": atk.Add(new RollMod { Label = "−AB", Formula = Ab, Negative = true }); break;
                case "cond-attack-ab": atk.Add(new RollMod { Label = "+AB (conditional)", Formula = Ab, Conditional = true }); break;
                case "cond-malus-ab": atk.Add(new RollMod { Label = "−AB (conditional)", Formula = Ab, Negative = true, Conditional = true }); break;
                case "block-ab": def.Add(new RollMod { Label = "+AB block", Formula = Ab }); break;
                case "armor-piercing": piercing = true; break;
                case "no-stress": noStress = true; break;
                case "static-effect": stat = true; break;
                case "breaks-painfully": breaks = true; break;
                case "elemental-req": elemReq = true; break;
                case "clear-path": path ??= "clear"; break;
                case "straight-path": path = "straight"; break;
                case "multi-tag": multi = Math.Max(multi, MultiTagCount(label, row)); break;
                case "self-damage-max": stressAtMax = true; break;
                case "affects-initiative": init = true; break;
                case "non-ablative": nonAbl = true; break;
                case "excludes-melee": exclMelee = true; break;
                case "selective": selective = true; break;
                case "creates-aspect": creates = true; break;
                default: known = false; break;   // story-only preset
            }
            if (known) recognised.Add(label);
        }

        return new JutsuAdvantages
        {
            Reflexive = reflexive, Handsealless = handsealless, NoCounter = noCounter, AttackMods = atk, DefenceMods = def,
            ArmorPiercing = piercing, NoStress = noStress, StaticEffect = stat, BreaksPainfully = breaks,
            ElementalRequirement = elemReq, Path = path, MultiTag = multi,
            StressAtMax = stressAtMax || multi >= 4, AffectsInitiative = init, NonAblative = nonAbl,
            ExcludeMelee = exclMelee, Selective = selective, CreatesAspect = creates,
            TargetBuffs = targetBuffs, CasterBuffs = casterBuffs, Recognised = recognised,
        };
    }

    private static AdvParams? ReadParams(CombatProfiles.FeatureRow row)
    {
        if (row.Params is not { ValueKind: JsonValueKind.Object } el) return null;
        try { return el.Deserialize<AdvParams>(Lenient); }
        catch (JsonException) { return null; }
    }

    /// <summary>"Multi-taggable (3x)", "up to 2 tags", or from the strain
    /// (rules: +30 = 2×, +60 = 3×, +100 = 4×, +150 = 5× …).</summary>
    private static int MultiTagCount(string label, CombatProfiles.FeatureRow row)
    {
        var m = Regex.Match(label, @"(\d+)\s*[x×]|up to (\d+)", RegexOptions.IgnoreCase);
        if (m.Success && int.TryParse(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value, out var n))
            return Math.Max(1, n);
        int strain = row.Strain ?? row.StrainPerLevel?.FirstOrDefault() ?? 0;
        // 10·N(N+1)/2 for N = total tags per roll (N = 2 → +30)
        for (int total = 2; total < 20; total++)
            if (10 * total * (total + 1) / 2 >= strain) return total;
        return 2;
    }

    /// <summary>Folds the rows into the jutsu's cast effects (multi-tag,
    /// backlash, non-ablative armor, initiative, buffs to the target).</summary>
    public CombatEffectsSpec? Apply(CombatEffectsSpec? fx)
    {
        if (fx is null && TargetBuffs.Count == 0) return null;
        fx ??= new CombatEffectsSpec();
        var buffs = fx.Buffs.Concat(TargetBuffs).ToList();
        var pu = fx.PowerUp;
        if (pu is not null && MultiTag > 1) pu = pu with { MaxPerRoll = Math.Max(pu.MaxPerRoll, MultiTag) };
        var armor = fx.Armor;
        if (armor is not null && NonAblative) armor = armor with { Ablative = false };
        var initiative = fx.Initiative;
        if (initiative is null && AffectsInitiative)
            initiative = buffs.FirstOrDefault(b => !b.Negative && b.Skills.Any(sk => sk.Equals("Alertness", StringComparison.OrdinalIgnoreCase)))?.Formula;
        return fx with { Buffs = buffs, PowerUp = pu, Armor = armor, Initiative = initiative };
    }
}
