// ---------------------------------------------------------------------------
// KnownJutsuSeeder.cs
// Adds the players' known jutsu (.claude/docs/known-jutsu.md) to the Jutsu
// table as canonical entries, so they show up in the jutsu registry and
// creator without anyone having to type them in. Called on startup from
// Program.cs after SkillSeeder.
//
// Insert-only, by name: a jutsu that already exists (seeded earlier, or
// entered by hand) is never overwritten, so edits made in the creator stick.
// One exception: a canonical jutsu seeded before combat effects existed
// (no "effects" key in its FeaturesJson) gets this list's effects added —
// only that key changes, nothing the creator edits.
//
// Only jutsu whose mechanics the app can run are listed here. The rest
// wait on new mechanics — see .claude/docs/known-jutsu-proposals.md.
//
// FeaturesJson uses the jutsu creator's row format (features/jutsu/lib/jutsuCalc.ts): row
// values are the creator's option labels so the editor reloads them, and
// the strain values reproduce the spec sheet's totals. CP = ceil(strain / 5).
// Rows that scale with Effect carry strainPerLevel (and valuePerLevel).
// "effects" is the combat block read by Combat/JutsuEffects.cs.
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;

namespace FatedToDie.Data;

public static class KnownJutsuSeeder
{
    private sealed record Row(string Key, string? Value = null, int? Strain = null, string? Label = null,
        int[]? StrainPerLevel = null, object[]? ValuePerLevel = null);

    /// <summary>Effect range: "ab_times" (min … round(mult × AB)) or "fixed".</summary>
    private sealed record Range(string Formula, double Multiplier = 1, int Min = 1, int? Fixed = null, int Levels = 5)
    {
        public int[] Effects => Fixed is int f ? new[] { f } : Enumerable.Range(Min, Levels).ToArray();
        public object Spec(int[] strain) => Fixed is int f
            ? new { rangeType = "fixed", @fixed = f, multiplier = 1, formula = Formula, strainPerLevel = strain }
            : new { rangeType = "ab_times", multiplier = Multiplier, rounding = "down", min = Min, formula = Formula, strainPerLevel = strain };
    }

    private sealed record Known(
        string Name,
        JutsuType Type,
        JutsuElement Element,
        string Description,
        string Notes,
        Range Effect,
        Row[] Rows,
        string[] Tags,
        object? Effects = null,
        bool NoCost = false);

    private static int EffectStrain(int n) => 10 * n * (n + 1) / 2;

    // Formula / effect building blocks (Combat/JutsuEffects.cs shapes)
    private static object F(string kind = "effect", double k = 1, string round = "up") => new { kind, k, round };
    private static object Buff(string[] skills, object formula, bool negative = false, object? alt = null, string? altLabel = null) =>
        new { skills, formula, negative, alt, altLabel, who = "target" };
    private static object PowerUp(string aspect, int maxPerRoll, string[] skills, string refresh = "once", string share = "self", bool zoneBound = false) =>
        new { aspect, tags = F(), maxPerRoll, skills, refresh, share, zoneBound };

    private static readonly string[] PhysicalCombat = { "Athletics", "group:physical-combat" };

    private static readonly Range Ab = new("1 to AB");
    private static readonly Range AbTimes15 = new("1 to 1.5×AB (round down)", 1.5, Levels: 8);
    private static readonly Range AbTimes2 = new("1 to 2×AB (round down)", 2, Levels: 10);

    private static readonly Known[] All =
    {
        // Earth — rules: Bleeding River Impalement (known-jutsu.md). An attack on
        // up to Effect contiguous zones; its zone block fires with the attack.
        // Strain rows are the spec sheet's printed numbers (220 / 300 / 400 / 520 /
        // 610 strain = 44 / 60 / 80 / 104 / 122 CP). Range 2 is set by the
        // range:2 tag: the printed +40 would read as range 0 otherwise.
        new(
            "Bleeding River Impalement", JutsuType.Attack, JutsuElement.Earth,
            "The user presses their hands to the floor. A moment later, nearby Zones erupt in hundreds of " +
            "thick stone spikes.",
            "Attack on (Effect) contiguous zones, the first within range 2; Weapons 2. Everyone caught dodges, " +
            "except the user and anyone in melee with the user. Afterwards every zone gets the aspect “Land of " +
            "Thorns” (0 tags, for the user) and borders into or out of it at least min(Effect, 4), for the rest of " +
            "the fight. Not modelled: destroying structures. Barriers meet it like any area attack.",
            Ab,
            new Row[]
            {
                new("Duration", "An instant", 0),
                new("Durability", "n/a", 0),
                new("Range", "2 zones", 40),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "Effect Zones", StrainPerLevel: new[] { 40, 80, 120, 160, 200 }),
                new("Weapons", "Weapons:2", 60),
                new("Disadvantage", Strain: -20, Label: "Elemental Requirement"),
                new("Disadvantage", Strain: -20, Label: "Contiguous Zone requirement"),
                new("Advantage", Strain: 30, Label: "Permanent Effect"),
                new("Advantage", Strain: 40, Label: "Creates Aspect"),
                new("Advantage", StrainPerLevel: new[] { 10, 30, 60, 100, 100 }, Label: "Creates innate Border: min(Effect, 4)"),
                new("Advantage", Strain: 30, Label: "Excludes user + melee"),
            },
            new[] { "atk:Area", "elem:Earth", "range:2", "role:Combat" },
            new
            {
                zone = new
                {
                    zones = F("effect", 1),
                    aspect = "Land of Thorns",
                    refresh = "once",
                    border = F("effect", 1),
                    borderMode = "atLeast",
                    borderCap = 4,
                    onAttack = true,
                },
            }),

        // Earth — rules: Skill Bonus to Alertness, 3×Effect while still.
        new(
            "Living Roots", JutsuType.Buff, JutsuElement.Earth,
            "Senses vibrations through solid ground. Adds 3×Effect to Alertness while the user stays still " +
            "(1×Effect while moving); cast before combat, +1×Effect to initiative.",
            "Combat board: Alertness +3×Effect; tick \"while moving\" on the buff for 1×Effect. " +
            "Cast before the fight starts for +Effect initiative.",
            Ab,
            new Row[]
            {
                new("Duration", "A minute (20 turns)", 60),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Strain: 30, Label: "Skill Bonus: Alertness (3×Effect)"),
                new("Advantage", Strain: 30, Label: "Affects Initiative"),
                new("Disadvantage", Strain: -20, Label: "Performance degraded if caster moves"),
            },
            new[] { "elem:Earth", "role:Buff" },
            new
            {
                buffs = new[] { Buff(new[] { "Alertness" }, F("effect", 3), alt: F("effect", 1), altLabel: "while moving") },
                initiative = F(),
            }),

        // Lightning — rules: Skill Boost Alertness +2×Effect, reflexive.
        new(
            "Pangolin Clan Technique: Pangolin Flash", JutsuType.Buff, JutsuElement.Lightning,
            "Supercharges the user's reflexes: +2×Effect to Alertness. Affects initiative and can be cast " +
            "reflexively at the start of combat, before initiative is set.",
            "Combat board: Alertness +2×Effect, Supplemental, may be cast reflexively. " +
            "Cast before the fight starts for +2×Effect initiative.",
            Ab,
            new Row[]
            {
                new("Duration", "A minute (20 turns)", 60),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Supplemental / An instant (+75)", 75),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Strain: 30, Label: "Reflexive Casting"),
                new("Advantage", Strain: 30, Label: "Skill Boost: Alertness (+2×Effect)"),
                new("Advantage", Strain: 30, Label: "Affects Initiative"),
                new("Disadvantage", Strain: -30, Label: "Doesn't create Aspect"),
            },
            new[] { "elem:Lightning", "role:Buff" },
            new
            {
                buffs = new[] { Buff(new[] { "Alertness" }, F("effect", 2)) },
                initiative = F("effect", 2),
            }),

        // Water — non-combat cantrip, total below the 5-strain floor.
        new(
            "Condense Water Cantrip", JutsuType.Utility, JutsuElement.Water,
            "A control exercise most Water students learn: slowly pulls small amounts of readily available " +
            "water out of the air or off a surface (e.g. drying a towel).",
            "Strain is below the 5 minimum, so it costs 1 CP. The spec sheet lists half-minute casting at −40; " +
            "the creator's ladder gives −10, which doesn't change the total.",
            new Range("0 (fixed)", Fixed: 0),
            new Row[]
            {
                new("Duration", "An instant", 0),
                new("Durability", "n/a", 0),
                new("Range", "Melee (-1) — target in melee", 20),
                new("Casting Speed", "Half a minute (-10)", -10),
                new("AOE", "Single target (default)", 0),
                new("Disadvantage", Strain: -30, Label: "Extremely Limited Effect"),
            },
            new[] { "elem:Water", "role:Utility" }),

        // ── Power-up aspects (B1 / B2) ─────────────────────────────────────

        new(
            "Pangolin Clan Technique: Pantokrator's Hammer", JutsuType.Maneuver, JutsuElement.None,
            "Gain the Aspect \"Power of the Pangolin\" and (Effect) tags on it, for physical skills only, " +
            "up to 2 on a roll. The tags can't be passed on. No chakra boost while used.",
            "Combat board: cast → \"Power of the Pangolin\" with Effect tags (physical rolls, 2× per roll) for the round. " +
            "The sheet's Supplemental casting is +20, not the creator's +75 — re-saving in the editor changes the cost.",
            AbTimes15,
            new Row[]
            {
                new("Duration", "Seconds (~1 turn = 3s)", 10),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Supplemental / An instant (+75)", 20),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Strain: 40, Label: "Multi-Taggable (up to 2 tags)"),
                new("Disadvantage", Strain: -20, Label: "No chakra boost"),
            },
            new[] { "role:Buff" },
            new { buffs = Array.Empty<object>(), powerUp = PowerUp("Power of the Pangolin", 2, new[] { "group:physical" }) }),

        new(
            "Pangolin Clan Technique: Defend the Log", JutsuType.Maneuver, JutsuElement.None,
            "A multi-person Pantokrator's Hammer: everyone in the area gets the aspect \"Power of the Pangolin: " +
            "Defend the Log!\" and (Effect) tags each round, up to 3 on any Athletics or physical combat roll. " +
            "Not mobile; leaving the area loses it for good. Instances don't stack.",
            "Combat board: cast on yourself and tick the allies in your zone; tags refill every round and are lost on leaving the zone.",
            AbTimes15,
            new Row[]
            {
                new("Duration", "Half a minute (10 turns)", 30),
                new("Durability", "n/a", 0),
                new("Range", "Melee (-1) — target in melee", 20),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "+20 — target + melee", 20),
                new("Advantage", Strain: 200, Label: "Multi-Taggable (3×)"),
                new("Advantage", Strain: 20, Label: "Selective — allies"),
                new("Disadvantage", Strain: -40, Label: "Immobile Effect"),
                new("Disadvantage", Strain: -20, Label: "Fragile Effect (lost outside area, not regained)"),
                new("Disadvantage", Strain: -5, Label: "Gross motor skills only"),
            },
            new[] { "role:Buff" },
            new
            {
                buffs = Array.Empty<object>(),
                powerUp = PowerUp("Power of the Pangolin: Defend the Log!", 3, PhysicalCombat, "round", "zone", true),
            }),

        new(
            "Earth Pillar Jump", JutsuType.Maneuver, JutsuElement.Earth,
            "Angled pillars of stone rise under the user's feet. Until the start of their next turn they gain the " +
            "Aspect \"Earth Pillar Jump\" and (Effect) tags on it, for Athletics or physical combat checks; " +
            "it can be used twice on a single roll.",
            "Combat board: cast → aspect with Effect tags, 2× per roll, Athletics / physical combat, for the round. " +
            "Stunts (Defensive / Extended Earth Pillars) aren't built.",
            Ab,
            new Row[]
            {
                new("Duration", "Seconds (~1 turn = 3s)", 10),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Supplemental / An instant (+75)", 75),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Strain: 30, Label: "Multi-Taggable (2× total)"),
                new("Disadvantage", Strain: -20, Label: "Bonus scales with EPJ AB"),
                new("Disadvantage", Strain: -20, Label: "Elemental Requirement"),
            },
            new[] { "elem:Earth", "role:Buff" },
            new { buffs = Array.Empty<object>(), powerUp = PowerUp("Earth Pillar Jump", 2, PhysicalCombat) }),

        new(
            "Strength of the Storm", JutsuType.Maneuver, JutsuElement.Lightning,
            "An aura of volatile lightning: the Aspect \"Strength of the Storm\" with (Effect) tags per round for " +
            "Athletics or any melee skill. Up to 3 tags on a roll are free; 4 inflicts 1 physical stress. " +
            "Taijutsu attacks become Weapons:2; allows same-zone counterattacks against reach weapons.",
            "Combat board: cast → aspect with Effect tags refilled each round, Athletics / melee, 4× per roll " +
            "(4 = 1 stress). Weapons:2 on Taijutsu, the once-per-round backlash limit and the counterattack " +
            "option are GM rulings for now.",
            AbTimes2,
            new Row[]
            {
                new("Duration", "Half a minute (10 turns)", 30),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Supplemental / An instant (+75)", 75),
                new("AOE", "Single target (default)", 0),
                new("Weapons", "Weapons:2", 60),
                new("Advantage", Strain: 100, Label: "Multi-Taggable (4× total)"),
                new("Advantage", Strain: 30, Label: "Reflexive Casting"),
                new("Advantage", Strain: 20, Label: "Allows same-Zone counterattack"),
                new("Disadvantage", Strain: -40, Label: "Deals self-damage when used at maximum power"),
            },
            new[] { "elem:Lightning", "role:Buff" },
            new
            {
                buffs = Array.Empty<object>(),
                powerUp = PowerUp("Strength of the Storm", 4, new[] { "Athletics", "group:melee" }, "round"),
            }),

        // ── Buffs, debuffs and level-based bonuses (C) ─────────────────────

        new(
            "Echolocation", JutsuType.Maneuver, JutsuElement.Wind,
            "Wind chakra released as sound, read as it bounces back. Alertness +½ level while neither the user nor " +
            "the target moves (+⅓ level if only the target moves, +¼ level if the user moves); Stealth −½ level.",
            "Combat board: Alertness +level/2 (round down), tick \"user moving\" for +level/4; Stealth −level/2 " +
            "(round up). The ⅓-level case (only the target moving) is a manual modifier.",
            new Range("1 (fixed)", Fixed: 1),
            new Row[]
            {
                new("Duration", "A minute (20 turns)", 60),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Strain: 40, Label: "Skill Bonus: Alertness (up to +½ level)"),
                new("Disadvantage", Strain: -10, Label: "Skill Penalty: Stealth (−½ level)"),
            },
            new[] { "elem:Wind", "role:Buff" },
            new
            {
                buffs = new[]
                {
                    Buff(new[] { "Alertness" }, F("level", 2, "down"), alt: F("level", 4, "down"), altLabel: "user moving"),
                    Buff(new[] { "Stealth" }, F("level", 2, "up"), negative: true),
                },
            }),

        new(
            "Pangolin Clan Technique: Exploring Tongue", JutsuType.Maneuver, JutsuElement.None,
            "An ectoplasmic, extremely sensitive tongue: Examination +level/2 and searching at range (Effect × 3 m). " +
            "Lasts (Effect) rungs down the time ladder from an instant. Full concentration on it moves Examination " +
            "2 rungs down the ladder, but the user takes no other actions and halves sight/sound Alertness.",
            "Combat board: Examination +level/2. Range, the time-ladder bonus and the Alertness penalty while " +
            "concentrating are for the GM.",
            Ab,
            new Row[]
            {
                new("Duration", "Variable (Effect rungs from an instant)", 10),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Strain: 20, Label: "Skill Bonus: Examination (level/2)"),
                new("Advantage", Strain: 20, Label: "Improved Action Speed 2"),
                new("Disadvantage", Strain: -20, Label: "Full Concentration"),
            },
            new[] { "role:Buff", "role:Utility" },
            new { buffs = new[] { Buff(new[] { "Examination" }, F("level", 2, "down")) } }),

        // ── Armor (D) ──────────────────────────────────────────────────────

        new(
            "Pangolin Clan Technique: Ghost Scales", JutsuType.Block, JutsuElement.None,
            "Chakra-construct scales over the whole body: ablative physical Armor equal to the Effect (the jutsu " +
            "breaks at 0) and a Taijutsu bonus equal to the current armor. Half as effective against Lightning " +
            "and armor-piercing attacks.",
            "Combat board: Armor:Effect (ablative) + Taijutsu bonus that follows the armor. Armor doesn't stack — " +
            "the highest applies. The Conditioning-under-Scales layering is a GM ruling.",
            Ab,
            new Row[]
            {
                new("Duration", "A minute (20 turns)", 60),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Strain: 25, Label: "Skill Bonus: Taijutsu (= current armor)"),
            },
            new[] { "role:Buff", "role:Defensive" },
            new
            {
                buffs = new[] { Buff(new[] { "Taijutsu" }, F("armor", 1)) },
                armor = new { rating = F(), ablative = true, energy = false },
            }),

        new(
            "Pangolin Clan Technique: Pangolin Earth Armor", JutsuType.Block, JutsuElement.Earth,
            "Crystallized Earth chakra: non-ablative Armor:(Effect), Physique +3×Effect, Athletics −Effect. " +
            "One of the rare defensive techniques that doesn't degrade when hit.",
            "Combat board: Armor:Effect (non-ablative), Physique +3×Effect, Athletics −Effect. " +
            "Non-Ablative Armor costs 5× the Effect strain (a per-level advantage row).",
            Ab,
            new Row[]
            {
                new("Duration", "Half a minute (10 turns)", 30),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "Single target (default)", 0),
                new("Advantage", Label: "Non-Ablative Armor", StrainPerLevel: new[] { 50, 150, 300, 500, 750 }),
                new("Advantage", Strain: 15, Label: "Skill Bonus: Physique (3×Effect)"),
                new("Disadvantage", Strain: -10, Label: "Skill Penalty: Athletics (Effect)"),
            },
            new[] { "elem:Earth", "role:Buff", "role:Defensive" },
            new
            {
                buffs = new[]
                {
                    Buff(new[] { "Physique" }, F("effect", 3)),
                    Buff(new[] { "Athletics" }, F(), negative: true),
                },
                armor = new { rating = F(), ablative = false, energy = false },
            }),
        new(
            "Rapid Rejuvenation", JutsuType.Utility, JutsuElement.None,
            "A specialized way to use medical ninjutsu in combat-time, allowing you to rejuvenate tired allies in the " +
            "middle of a fight. As a Standard action, select a willing target in Melee with you and roll a Medical " +
            "Ninjutsu check against 10 × their current physical stress. You may spend shifts of success equal to their " +
            "current physical stress to lower it by 1. Prerequisite: Medical Ninjutsu 30. Level 10 or higher.",
            "Combat board: a Standard action on your turn on a willing ally in the same zone (Melee). Roll Medical " +
            "Ninjutsu vs 10 × their physical stress; nobody defends. Shifts pay for steps (s shifts lower s → s−1), " +
            "the rest are unspent, a failed roll does nothing. If the ally's turn is still to come it loses its Standard " +
            "for the round; if its turn has passed, nothing more is taken. Every ally it heals gains the Mild Mental " +
            "Consequence \"Borrowed Energy, Repaid with Interest\" when the fight ends (no Fate Point for it). " +
            "The document gives no strain or CP for this jutsu, so it costs 0 CP until the owner sets numbers.",
            new Range("0 (fixed)", Fixed: 0),
            new Row[]
            {
                new("Duration", "Casting time only (no duration)", 0),
                new("Durability", "n/a", 0),
                new("Range", "Melee (-1) — target in melee", 0),
                new("Casting Speed", "Standard / Seconds (0)", 0),
                new("AOE", "Single target (default)", 0),
            },
            new[] { "role:Buff", "range:Melee" },
            new { rejuvenate = new { minLevel = 10 } },
            NoCost: true),

        // Sprint — rules: Substitution (known-jutsu.md). Handsealless, so it works while
        // the user holds a weapon. Its move is the movement block's flags: a Border check
        // across a Border above 0, and an off balance of −2 after every use.
        new(
            "Substitution", JutsuType.Sprint, JutsuElement.None,
            "Swap places with a discrete object in the zone next door: move up to 1 zone. " +
            "Supplemental action; usable off-turn. Across a Border above 0 the user rolls a scaled-down " +
            "check against it (Sprint style) and stays put on a failure. Afterwards −2 to every roll until " +
            "the user's next turn.",
            "Not built: the swap object is up to the GM; swapping with clones or allies; the Athletics bonus " +
            "for evading an attack (the GM can use the modifier: half the Substitution level). " +
            "Zephyr's Reach isn't seeded.",
            new Range("1 (fixed)", Fixed: 1),
            new Row[]
            {
                new("Duration", "An instant", 0),
                new("Durability", "n/a", 0),
                new("Range", "Personal (-2) — caster only", 0),
                new("Casting Speed", "Supplemental", 75),
                new("AOE", "1 target (caster)", 0),
                new("Special", "Accepts bonus chakra", 0),
                new("Advantage", Strain: 30, Label: "Handsealless"),
                new("Advantage", Strain: 30, Label: "Reflexive Casting"),
                new("Disadvantage", Strain: -5, Label: "Clear Path to Target"),
                new("Disadvantage", Strain: -15, Label: "Special Requirement: restricted target"),
                new("Disadvantage", Strain: -10, Label: "Static Effect"),
                new("Special", Strain: -45, Label: "QM Fiat Cost Reduction"),
            },
            Array.Empty<string>(),
            new
            {
                movement = new { who = "self", zones = F("flat", 1), borderCheck = true, offBalance = 2 },
            }),
    };

    private static readonly JsonSerializerOptions Camel = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    public static async Task SeedAsync(FatedToDieDbContext db)
    {
        var existing = await db.Jutsu.ToDictionaryAsync(j => j.Name, StringComparer.OrdinalIgnoreCase);
        var changed = false;

        foreach (var k in All)
        {
            if (existing.TryGetValue(k.Name, out var have))
            {
                // Upgrade: add combat effects to a canonical jutsu seeded before they existed
                if (have.IsCanonical && k.Effects is not null && AddEffects(have, k.Effects)) changed = true;
                continue;
            }

            // Totals as the creator computes them: row strains + per-level rows
            // + Effect strain, min 5 — one entry per castable Effect
            var effects = k.Effect.Effects;
            var effectStrain = effects.Select(EffectStrain).ToArray();
            int fixedStrain = k.Rows.Sum(r => r.Strain ?? 0);
            // NoCost: the document gives no strain for it, so it costs nothing (not the 5 minimum)
            var strain = effects.Select((_, i) => k.NoCost ? 0 : Math.Max(5,
                fixedStrain + effectStrain[i] +
                k.Rows.Sum(r => r.StrainPerLevel is { Length: > 0 } p ? p[Math.Min(i, p.Length - 1)] : 0))).ToArray();
            var cp = strain.Select(s => (int)Math.Ceiling(s / 5.0)).ToArray();

            var features = new
            {
                rows = k.Rows,
                effectSpec = k.Effect.Spec(effectStrain),
                notes = k.Notes,
                effects = k.Effects,
            };

            db.Jutsu.Add(new JutsuEntity
            {
                Name = k.Name,
                Type = k.Type,
                Element = k.Element,
                Description = k.Description,
                StrainPerLevelJson = JsonSerializer.Serialize(strain),
                CpPerLevelJson = JsonSerializer.Serialize(cp),
                FeaturesJson = JsonSerializer.Serialize(features, Camel),
                TagsJson = JsonSerializer.Serialize(k.Tags),
                IsCanonical = true,
                CreatorId = null,
            });
            changed = true;
        }

        if (changed) await db.SaveChangesAsync();
    }

    /// <summary>Sets "effects" on a stored jutsu that has none (dropping the
    /// legacy "buff" block it replaces). False if it already has effects.</summary>
    private static bool AddEffects(JutsuEntity j, object effects)
    {
        JsonObject root;
        try { root = JsonNode.Parse(string.IsNullOrWhiteSpace(j.FeaturesJson) ? "{}" : j.FeaturesJson) as JsonObject ?? new JsonObject(); }
        catch (JsonException) { return false; }
        if (root.ContainsKey("effects")) return false;
        root["effects"] = JsonSerializer.SerializeToNode(effects, Camel);
        root.Remove("buff");
        j.FeaturesJson = root.ToJsonString();
        return true;
    }
}
