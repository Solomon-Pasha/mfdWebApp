// ---------------------------------------------------------------------------
// StuntActionSeeder.cs
// Stunt actions as jutsu (owner's call, Dec 2026: "all stunt actions, i.e.
// Kamui border increases, should be implemented as jutsu requiring that
// stunt"), plus the custom skills some bloodlines / stunts unlock.
// Sources: .claude/docs/known-stunts.md (Kamui, martial art styles, Vampiric
// Dew stunts) and .claude/docs/known-bloodlines.md (Mori, Wakahisa).
//
// Each action is a canonical jutsu that:
//   - requires its stunt (PrerequisitesJson.stunts) — warned, not blocked;
//   - is tagged stunt:Action: costs no XP (the stunt paid for it) and
//     doesn't count toward the jutsu half-cost rule (features/characters/lib/xpCost.ts);
//   - has features.levelSkill: its level is the character's rank in that
//     skill (Kamui → Resolve, Vampiric Dew → Vampiric Dew, a martial art →
//     its style skill), read in CombatController.LoadAbilities;
//   - stores the stunt's CP cost per use in CpPerLevelJson (one Effect).
// Mechanics the board can run are in features.effects (zone border, buffs,
// zone aspect); the rest is in the description for the GM.
//
// Called from KnownStuntSeeder after stunts exist. Insert-only by name, like
// the other seeders: a jutsu or skill already present is never touched.
// SkillSeeder.cs is not touched either — these skills are non-canonical, so
// they're added to a sheet like jutsu rather than shown by default.
// ---------------------------------------------------------------------------

using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Models;

namespace FatedToDie.Data;

public static class StuntActionSeeder
{
    private sealed record Action(
        string Name,
        string Stunt,
        string LevelSkill,
        JutsuType Type,
        int Cp,
        string Description,
        string Notes,
        object[] Rows,
        string[] Tags,
        object? Effects = null);

    private sealed record CustomSkill(string Name, string Category, double Cost, string Description, string Stunt);

    private static object F(string kind = "effect", double k = 1, string round = "up") => new { kind, k, round };
    // Range strain is what combat reads for zones: (zones + 2) × 20
    private static object Row(string key, string? value = null, string? label = null, string? preset = null, int strain = 0) =>
        new { key, value, label, preset, strain };

    private static readonly object Supplemental = Row("Casting Speed", "Supplemental / An instant (+75)");
    private static readonly object Standard = Row("Casting Speed", "Standard / Seconds (0)");
    private static readonly object Reflexive = Row("Advantage", label: "Reflexive Casting", preset: "reflexive");
    private static readonly object OneZone = Row("Range", "1 zone", strain: 60);
    private static readonly object Personal = Row("Range", "Personal (-2) — caster only");
    private static readonly object Melee = Row("Range", "Melee (-1) — target in melee", strain: 20);
    private static readonly object OneTurn = Row("Duration", "Seconds (~1 turn = 3s)");
    private static readonly object AnHour = Row("Duration", "An hour");

    private const string KamuiCost =
        "Kamui: each use also costs the user 1 physical stress that only clears after a day and can't be healed; " +
        "a Consequence from it becomes a permanent −1 instead (mark it by hand).";

    private const string StyleRule =
        "Martial Arts Style: roll the style skill + its AB vs the opponent's defending skill; on a win the target " +
        "gets a fragile aspect usable only with a combat skill. Only one style per round.";

    private static Action Style(string stunt, string skill, string defence, bool plusAb = true, string? extra = null) => new(
        $"{stunt}: Style Maneuver", stunt, skill, JutsuType.Maneuver, 0,
        $"{stunt} martial art: roll {skill}{(plusAb ? " + AB" : "")} against the opponent's {defence}.",
        StyleRule + (extra is null ? "" : " " + extra) + $" Board: a melee maneuver at your {skill} rank; " +
        $"the defender should use {defence} (the GM picks it in the attack dialog).",
        plusAb
            ? new[] { Melee, Standard, OneTurn, Row("Advantage", label: "Attack Bonus: +AB", preset: "attack-ab") }
            : new[] { Melee, Standard, OneTurn },
        new[] { StuntTags.Action, "role:Combat", "atk:Melee" });

    private static readonly Action[] All =
    {
        // ── Kamui (known-stunts.md → Kamui) ─────────────────────────────────
        // Kamui: Bend Space (replaces the old "Space Stretch" row for new databases; existing
        // rows keep their zone effect and still work). Opened as a free action on the skills panel.
        new("Kamui: Bend Space", "Kamui", "Resolve", JutsuType.Utility, 25,
            "Bend the space around you: open it as a free action (25 CP, 1 physical stress) for 3 uses, " +
            "until the start of your next turn. Each use moves one border between two zones next to yours " +
            "+1 (stretch) or −1 (compress; two zones with Border −1 are one zone). Changes last for the fight " +
            "or until you cancel them (free).",
            "Rules: opening is free (on your turn, or reflexively off-turn). While open, each use changes one " +
            "edge with at least one zone your own or next to yours (distance ≤ 1); the effective border can't go " +
            "below −1; an impassable wall can't be changed. Stress from the opening that doesn't fit on the " +
            "physical track is ignored (no Consequence): the GM applies a permanent −1 after recovery; Rapid " +
            "Rejuvenation can't lower the track below the backlash already on it. " +
            "Spatial Assist and Spatial Hindrance keep their own uses. Zone aspects, zone effects, hazards, " +
            "barriers and the 16-unit limit stay per zone, not per merged group. " +
            "Rules doc says the stretch lasts an hour; the board uses the settled ruling (whole fight, or until cancelled).",
            new[] { Personal, Row("Casting Speed", "Free action"), Row("Duration", "Until your next turn (changes last the fight)") },
            new[] { StuntTags.Action, "role:Movement" },
            new { bendSpace = new { uses = 3 } }),

        new("Kamui: Spatial Assist", "Kamui", "Resolve", JutsuType.Buff, 25,
            "Bend space to help an ally (or yourself) within 1 zone dodge one attack: Athletics +⅔ Resolve.",
            "Without the combination stunt that lets this buff stack on Athletics it's +⅓ Resolve and intrinsic " +
            "(switch to the alt value on the buff). Doesn't stack with itself; reflexive when you or an ally is " +
            "attacked. End it after the attack. " + KamuiCost,
            new[] { OneZone, Supplemental, Reflexive, OneTurn },
            new[] { StuntTags.Action, "role:Combat", "role:Defensive" },
            new
            {
                buffs = new[]
                {
                    new { skills = new[] { "Athletics" }, formula = F("level", 1.5, "down"), negative = false,
                          alt = F("level", 3, "down"), altLabel = "without the combination stunt", who = "target" },
                },
            }),

        new("Kamui: Spatial Hindrance", "Kamui", "Resolve", JutsuType.Buff, 25,
            "Warp space against an enemy dodging one attack: Athletics −2×Resolve AB.",
            "Doesn't stack with itself; reflexive when an enemy is attacked. End it after the attack. " + KamuiCost,
            new[] { OneZone, Supplemental, Reflexive, OneTurn },
            new[] { StuntTags.Action, "role:Combat" },
            new
            {
                buffs = new[]
                {
                    new { skills = new[] { "Athletics" }, formula = F("ab", 2), negative = true,
                          alt = (object?)null, altLabel = (string?)null, who = "target" },
                },
            }),

        new("Kamui: Dimensional Lock", "Kamui", "Resolve", JutsuType.Utility, 50,
            "Strengthen the local fabric of reality: no dimensional travel in your zone.",
            "Summoning fails (chakra wasted), reverse-summoning and unsummoning fail, summons in the zone stay, " +
            "MS!Kamui abilities are cancelled and open dimensional rifts close. Supplemental, or reflexive in " +
            "response to one of those. Board: a zone aspect on your zone as a reminder. " + KamuiCost,
            new[] { Personal, Supplemental, Reflexive, AnHour },
            new[] { StuntTags.Action, "role:Utility" },
            new { zone = new { zones = F("flat", 1), aspect = "Dimensional Lock", tags = F("flat", 0) } }),

        new("Kamui: Dimensional Transport", "Kamui", "Resolve", JutsuType.Utility, 100,
            "Bring people with you across dimensions (e.g. summons to the Human Path, non-summoners to the Seventh Path).",
            "Up to Resolve AB people including you, all in physical contact and willing (trickery works). " +
            "Standard action. " + KamuiCost,
            new[] { Personal, Standard },
            new[] { StuntTags.Action, "role:Utility" }),

        // ── Mori (Frozen Skein) ─────────────────────────────────────────────
        new("Combat Frozen Skein", "Mori (Frozen Skein)", "Frozen Skein", JutsuType.Utility, 0,
            "Snap analysis mid-fight: pick a bonus X, take 1 mental stress, roll Frozen Skein vs TN 2X.",
            "Supplemental. Success: +X on the planned roll; failure: see known-bloodlines.md (Mori). The board " +
            "doesn't roll it — use the Modifier on the roll it helps.",
            new[] { Personal, Supplemental },
            new[] { StuntTags.Action, "role:Combat" }),

        // ── Wakahisa (Vampiric Dew) stunts ──────────────────────────────────
        new("Chakra Disruption Blast", "Chakra Disruption Blast", "Vampiric Dew", JutsuType.Utility, 50,
            "After a hit that dealt physical stress: roll Vampiric Dew vs the target's Resolve + ⅓ Chakra Reserves.",
            "Supplemental. On success, for two rounds the target's ninjutsu / genjutsu cost 2× chakra, Sprints on " +
            "water / wall-walking terrain lose 2 shifts and chakra-adhesion seals can't be used reflexively.",
            new[] { Melee, Supplemental },
            new[] { StuntTags.Action, "role:Combat" }),

        new("Would You Please Calm The Fuck Down Technique", "Would You Please Calm The Fuck Down Technique",
            "Vampiric Dew", JutsuType.Utility, 30,
            "Chakra massage for a drained patient: Vampiric Attunement's Medical Ninjutsu bonus becomes +AB.",
            "30 CP per hour; the bonus can be passed to another medic.",
            new[] { Melee, Standard, AnHour },
            new[] { StuntTags.Action, "role:Utility" }),

        new("Fuck the Please, Calm The Fuck Down Technique", "Fuck the Please, Calm The Fuck Down Technique",
            "Vampiric Dew", JutsuType.Utility, 60,
            "Seize a patient's chakra system for surgery: roll Vampiric Dew vs the patient's Chakra Reserves.",
            "60 CP per hour. Patient unconscious at 0 chakra; Medical Ninjutsu bonus +2×AB (passable); +AB on " +
            "Medical Knowledge about the patient. Needs constant contact with the patient's internal blood.",
            new[] { Melee, Standard, AnHour },
            new[] { StuntTags.Action, "role:Utility" }),

        // ── Martial art styles ──────────────────────────────────────────────
        Style("Explosion Master", "Craftsmanship", "Athletics"),
        Style("Gentle Fist", "Alertness", "Chakra Reserves"),
        Style("Roki", "Deceit", "Deceit"),
        Style("Youthful Fist of the Mythological Beast That is Really Strong and Tough", "Physique", "Physique"),
        Style("Darting Crane Style", "Athletics", "Alertness", plusAb: false,
            extra: "Instead of +AB: if the defender wins by 2 shifts or less, negate their counterattack damage; their " +
                   "Weapons Rating against you is 0 until the start of your next turn."),
        Style("Charging Bull Style", "Athletics", "Athletics", plusAb: false,
            extra: "With two opponents in melee range of each other: attack one, then roll this against the second; " +
                   "on a success make another Taijutsu attack against the second at −AB."),
    };

    private static readonly CustomSkill[] Skills =
    {
        new("Vampiric Dew", "bloodline", 1.0,
            "Wakahisa bloodline: sense and drain chakra through water and blood.", "Wakahisa (Vampiric Dew)"),
        new("Frozen Skein", "bloodline", 2.0,
            "Mori bloodline: deep analytical trance. Costs double XP per rank.", "Mori (Frozen Skein)"),
        new("Primordial Sealing", "ninjutsu", 2.0,
            "Three-dimensional seals (Earth Infusion). Costs double XP per rank.", "Earth Infusion"),
    };

    private static readonly JsonSerializerOptions Camel = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    public static async Task SeedAsync(FatedToDieDbContext db)
    {
        var stunts = await db.Stunts.AsNoTracking().ToDictionaryAsync(s => s.Name, s => s.Id, StringComparer.OrdinalIgnoreCase);
        string Requires(string stunt) => stunts.TryGetValue(stunt, out var id)
            ? JsonSerializer.Serialize(new StuntPrerequisites { Stunts = { new StuntRequirement { StuntId = id, Name = stunt } } }, StuntRules.Json)
            : JsonSerializer.Serialize(new StuntPrerequisites { Other = $"Stunt: {stunt}" }, StuntRules.Json);

        var skillNames = (await db.Skills.Select(s => s.Name).ToListAsync()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var k in Skills.Where(k => !skillNames.Contains(k.Name)))
            db.Skills.Add(new SkillEntity
            {
                Name = k.Name, Category = k.Category, CostMultiplier = k.Cost, Description = k.Description,
                IsCanonical = false, CreatorId = null, TagsJson = "[]", PrerequisitesJson = Requires(k.Stunt),
            });

        var jutsuNames = (await db.Jutsu.Select(j => j.Name).ToListAsync()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var a in All.Where(a => !jutsuNames.Contains(a.Name)))
        {
            var features = new
            {
                levelSkill = a.LevelSkill,
                rows = a.Rows,
                effectSpec = new { rangeType = "fixed", @fixed = 1, multiplier = 1, formula = "Fixed (stunt action)", strainPerLevel = new[] { 0 } },
                notes = a.Notes,
                effects = a.Effects,
            };
            db.Jutsu.Add(new JutsuEntity
            {
                Name = a.Name,
                Type = a.Type,
                Element = JutsuElement.None,
                Description = a.Description,
                StrainPerLevelJson = JsonSerializer.Serialize(new[] { a.Cp * 5 }),
                CpPerLevelJson = JsonSerializer.Serialize(a.Cp > 0 ? new[] { a.Cp } : Array.Empty<int>()),
                FeaturesJson = JsonSerializer.Serialize(features, Camel),
                TagsJson = JsonSerializer.Serialize(a.Tags),
                PrerequisitesJson = Requires(a.Stunt),
                IsCanonical = true,
                CreatorId = null,
            });
        }
        await db.SaveChangesAsync();
    }
}
