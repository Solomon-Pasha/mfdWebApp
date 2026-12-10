// ---------------------------------------------------------------------------
// KnownStuntSeeder.cs
// Adds the players' known stunts (.claude/docs/known-stunts.md) and known
// bloodlines (.claude/docs/known-bloodlines.md) to the Stunts table as
// canonical entries. Called on startup from Program.cs after the jutsu
// seeder, so jutsu named in prerequisites / combinations can be linked.
//
// Insert-only, by name: a stunt that already exists (seeded earlier, or
// entered by hand) is never overwritten, so edits made in the creator stick.
// Seeding runs in two passes so stunt → stunt prerequisites can use ids.
//
// Bloodlines are stunts tagged "stunt:Bloodline" at 0 XP (they're innate);
// stunts that need a bloodline list it as a stunt prerequisite.
//
// Conventions for the doc's gaps:
//   - "Cost: ??", "A hefty chunk", "N/A" → XpCost 0 and the doc's words in
//     Notes. Not-for-sale stunts (Kamui, Out-related, Thousand-Yard Stare)
//     carry stunt:NotPurchasable; the withdrawn blindfighting drafts carry
//     stunt:Draft.
//   - Requirements the app can't check (a teacher, an aspect, a plentiful
//     supply of seals) go in prerequisites.other, word for word-ish.
//   - Jutsu are linked by a distinctive part of their name; if the jutsu
//     isn't in the registry the text goes to "other" instead.
//   - Skills not in the registry (Vampiric Dew, Frozen Skein, Primordial
//     Sealing) are still listed by name; they read as unmet until someone
//     creates the skill. SkillSeeder is deliberately not touched.
// ---------------------------------------------------------------------------

using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using FatedToDie.Models;

namespace FatedToDie.Data;

public static class KnownStuntSeeder
{
    private const string Bl = StuntTags.Bloodline;
    private const string Combo = StuntTags.Combination;
    private const string Ma = StuntTags.MartialArt;
    private const string Np = StuntTags.NotPurchasable;
    private const string Rep = StuntTags.Repeatable;
    private const string Draft = StuntTags.Draft;

    // Requirement builders
    private static SkillRequirement Sk(string skill, int rank) => new() { Skill = skill, MinRank = rank };
    private static SkillRequirement AnyOf(int rank, params string[] skills) =>
        new() { Skill = "one of " + string.Join(", ", skills), MinRank = rank, AnyOf = skills.ToList() };

    /// <summary>A jutsu requirement by a distinctive part of its name.</summary>
    private sealed record JutsuByName(string Match, int? MinLevel = null);
    private sealed record ElementCount(string Element, int MinLevel, int Count);

    /// <summary>A combination part: a jutsu (by name match), an element, or anything else.</summary>
    private sealed record Part(string Label, string? Jutsu = null, string? Element = null);


    // Bonus builders (StuntBonusGroup, Models/Stunts.cs)
    private static readonly string[] WeaponForms = { "Taijutsu", "Melee Weapons", "Ranged Weapons" };
    private static readonly string[] PhysicalSkills =
        { "Athletics", "Physique", "Stealth", "Survival", "Taijutsu", "Melee Weapons", "Ranged Weapons" };

    /// <summary>Combat Training: +k × Primary to the other two weapon forms,
    /// total capped at the Primary's level. The Primary is a choice on the
    /// sheet; "highest" takes whichever form gives the most, which is the
    /// Primary a player would pick for that skill. One stack, so Chūnin
    /// replaces Genin.</summary>
    private static StuntBonusGroup CarryOver(double k) => new()
    {
        Pick = "highest",
        Stack = "combat-training",
        Terms = WeaponForms.Select(src => new StuntBonusTerm
        {
            K = k, Basis = "level", Source = src, Round = "down",
            Targets = WeaponForms.Where(t => t != src).ToList(),
            Cap = new StuntBonusCap { K = 1, Skill = src, Applies = "total" },
        }).ToList(),
    };

    private static StuntBonusGroup FlatTo(int n, params string[] skills) => new()
    {
        Terms = { new StuntBonusTerm { K = n, Basis = "flat", Targets = skills.ToList() } },
    };

    private sealed record Known(
        string Name,
        string Category,
        int XpCost,
        string Description,
        string EffectText,
        string? Notes = null,
        string[]? Tags = null,
        SkillRequirement[]? Skills = null,
        JutsuByName[]? Jutsu = null,
        ElementCount[]? JutsuOfElement = null,
        string[]? Stunts = null,
        string? Other = null,
        Part[]? Combines = null,
        string[]? Unlocks = null,
        object[]? Buffs = null,
        StuntBonusGroup[]? Bonuses = null);

    private const string MartialArtRule =
        "Martial Arts Style (100 XP): roll the style's skill + its Aspect Bonus vs the opponent's defending skill. " +
        "On a win, create a temporary tagged fragile Aspect on that opponent, usable only with a combat skill. " +
        "You can own several styles but use only one per round.";

    private const string ElementalNote =
        "Elemental Advantage counts as a buff for these stunts. For every additional Element you have, " +
        "the level requirement drops by 5 (e.g. 4 Elements: −15). The app checks the listed level only.";

    private static readonly Known[] All =
    {
        // ── Bloodlines (known-bloodlines.md) ────────────────────────────────
        new("Kurosawa (Iron Nerve)", "Bloodline", 0,
            "Repeat any motion you've ever made; recall seals at a glance; reroll a deadly check once a day.",
            "Eidetic Physical Memory: +3 on physical skills, and a seal blank drawn accurately once never needs the " +
            "Craftsmanship (Calligraphy) roll again at that speed. Instant Seal Recall: a seal seen in good light for " +
            "1–2 s is stored permanently; after one manual success, blanks of it auto-succeed. Can draw blanks for " +
            "unfamiliar seals (in the original scribe's style) and in a teacher's style, and verify any blank they could " +
            "draw. Defy Death: once per day, reroll a failed check that would kill you (same modifiers; final). " +
            "About 1/32 children of an Iron Nerve parent have the Sharingan instead.",
            Notes: "Bloodline: not a skill. Innate, so 0 XP.",
            Tags: new[] { Bl },
            Bonuses: new[] { FlatTo(3, PhysicalSkills) }),

        new("Mori (Frozen Skein)", "Bloodline", 0,
            "Deep analytical trance: +Frozen Skein AB on planned rolls; risky combat use; can't originate complex plans.",
            "Frozen Skein: taking time to analyse grants +(Frozen Skein AB) on a relevant roll (not socials, GM judgement). " +
            "Combat Frozen Skein (Supplemental): pick bonus X, take 1 mental stress, roll Frozen Skein vs TN 2X — success: " +
            "+X to all rolls this round and X/4 Apathy; failure: X/2 Apathy; X = 0: 1 Apathy. Apathy is a penalty on all " +
            "rolls. Exiting (Supplemental) is a Resolve check vs TN 3 × Apathy gained. In Winter's Grasp: can't originate " +
            "complex plans. A Frankly Terrible Idea: +2×FS AB against overwhelming odds, +FS AB against bad odds. " +
            "Monomaniacal: one intelligence-related skill at half price (Keiko: the Summoning stunt at half cost).",
            Notes: "Bloodline. Frozen Skein is a double-cost skill that can be levelled.",
            Tags: new[] { Bl },
            Unlocks: new[] { "Frozen Skein" }),

        new("Wakahisa (Vampiric Dew)", "Bloodline", 0,
            "No chakra of your own: drain it through water, store it in water, transfer it by drink.",
            "Abnormal chakra system: chakra is stored in ≥0.5 L of water within arm's reach (special 10 L barrel holds it " +
            "for weeks); no natural regeneration; capacity 50× Chakra Reserves; pay 3× chakra costs; can't take " +
            "Consequences to spend extra chakra. Chakra Drain (Standard): roll VD vs target's Resolve through shared water " +
            "in the same zone; gain N = VD level + roll difference (0 ≤ N ≤ 2×VD); can split among targets. Through mist " +
            "at VD 25+, −5 on the roll. Chakra Sensing through water, range VD AB zones. Chakra Transfer by drinking " +
            "chakra water, or by skin contact (3 CP per 1 CP, VD AB per Standard). Overcharging: 6–20% Mild, 21–50% Moderate.",
            Notes: "Bloodline. Vampiric Dew is a skill that can be levelled.",
            Tags: new[] { Bl },
            Unlocks: new[] { "Vampiric Dew" }),

        // ── Stunts fluffed as jutsu ─────────────────────────────────────────
        new("Akimichi Chakra Enhancement", "Ninjutsu", 0,
            "Raises maximum chakra capacity and chakra boost.",
            "After a year of practice, your maximum chakra capacity increases along with your ability to chakra boost.",
            Notes: "Cost not given in the doc.",
            Other: "A year of practice."),

        // ── Combat / martial arts styles ────────────────────────────────────
        new("Explosion Master", "Combat", 100,
            "Kagome's martial art of blast rings and hand-carved throwing disks.",
            "Skill to use: Craftsmanship (Trapbuilding). Skill to defend: Athletics.",
            Notes: MartialArtRule, Tags: new[] { Ma },
            Other: "Kagome's blast rings and specialised throwing disks, and training with them."),

        new("Gentle Fist", "Combat", 100,
            "The Hyūga clan's secret combat art.",
            "Skill to use: Alertness. Skill to defend: Chakra Capacity (Chakra Reserves).",
            Notes: MartialArtRule, Tags: new[] { Ma },
            Other: "Hyūga training; requires an active Byakugan while fighting."),

        new("Roki", "Combat", 100,
            "Hazō's style of impossible feints, built on the Iron Nerve.",
            "Attacker and defender both roll Deceit.",
            Notes: MartialArtRule, Tags: new[] { Ma },
            Stunts: new[] { "Kurosawa (Iron Nerve)" },
            Other: "Training with Inoue Mari (or equivalent)."),

        new("Youthful Fist of the Mythological Beast That is Really Strong and Tough", "Combat", 100,
            "Akane's style: out-muscle and out-tank the enemy using Pangolin Conditioning.",
            "Attacker and defender both roll Physique.",
            Notes: MartialArtRule + " Under the old rules it gave 3 × min(level, STR − opponent STA, opponent STR − STA).",
            Tags: new[] { Ma },
            Jutsu: new[] { new JutsuByName("Pangolin Conditioning") }),

        new("Darting Crane Style", "Combat", 100,
            "Shibai Ke's style: slip counterattacks and strip weapons.",
            "Skill to use: Athletics. Skill to defend: Alertness. Instead of +AB on the attack: if the defender wins by 2 " +
            "shifts or less, negate their counterattack damage; the defender's Weapons Rating against you is 0 until the " +
            "start of your next turn.",
            Notes: "Functions as a Martial Art; can't be used with other Martial Arts.", Tags: new[] { Ma },
            Skills: new[] { Sk("Athletics", 60) }),

        new("Charging Bull Style", "Combat", 100,
            "Shibai Ke's style: barrel through one opponent into the next.",
            "Skill to use: Athletics. Skill to defend: Athletics. With two opponents in melee range of each other, attack " +
            "one as normal, then roll Charging Bull against the second; on a success make another Taijutsu attack against " +
            "the second at −AB.",
            Notes: "Functions as a Martial Art; can't be used with other Martial Arts.", Tags: new[] { Ma },
            Skills: new[] { Sk("Athletics", 60), Sk("Taijutsu", 70) }),

        new("Roki, Version 2", "Combat", 50,
            "Roki fused with a variable-force CQC seal.",
            "When using the Variable Force Claws (or similar) buff on a Taijutsu roll, the Roki bonus becomes 2×AB.",
            Stunts: new[] { "Roki" },
            Skills: new[] { Sk("Taijutsu", 50), Sk("Deceit", 30) },
            Other: "Access to Variable Force Claws or another CQC seal whose effects can be varied in combat-time."),

        new("Genin Combat Training", "Combat", 25,
            "Skill in one weapon form carries over to the others.",
            "Pick a Primary among Taijutsu, Melee Weapons and Ranged Weapons; the others gain +⅕ Primary, capped at the " +
            "Primary's level. Doesn't affect AB.",
            Notes: "Record the Primary in the sheet note.",
            Skills: new[] { Sk("Athletics", 20), Sk("Alertness", 20), AnyOf(20, "Taijutsu", "Melee Weapons", "Ranged Weapons") },
            Bonuses: new[] { CarryOver(1 / 5.0) }),

        new("Chūnin Combat Training", "Combat", 50,
            "Better carry-over between weapon forms.",
            "As Genin Combat Training, but +¼ Primary.",
            Stunts: new[] { "Genin Combat Training" },
            Skills: new[] { Sk("Athletics", 40), Sk("Alertness", 40), AnyOf(40, "Taijutsu", "Melee Weapons", "Ranged Weapons") },
            Bonuses: new[] { CarryOver(1 / 4.0) }),

        new("Jōnin Combat Training", "Combat", 75,
            "Expert carry-over between weapon forms.",
            "As Genin Combat Training, but +⅓ Primary.",
            Stunts: new[] { "Chūnin Combat Training" },
            Skills: new[] { Sk("Athletics", 60), Sk("Alertness", 60), AnyOf(60, "Taijutsu", "Melee Weapons", "Ranged Weapons") },
            Bonuses: new[] { CarryOver(1 / 3.0) }),

        new("Kamui", "Combat", 0,
            "Control of the dimensional fabric around you.",
            "Each use costs 1 physical stress (clears only after a day; no Consequences — permanent −1s instead) plus " +
            "chakra. Bring Resolve AB people across dimensions (Standard, 100 CP). Lock down dimensional travel in your " +
            "zone (Supplemental or reflexive, 50 CP). Stretch / compress space (free, 25 CP; up to 3 uses until your next " +
            "turn): Border ±1 on borders around you, +⅔ Resolve Athletics buff to an ally's dodge (⅓ intrinsic without " +
            "the combination stunt), or −2×Resolve AB to an enemy's dodge.",
            Notes: "Not available for purchase.", Tags: new[] { Np },
            Other: "Granted a favor by a deva, possibly other things."),

        // ── Combination stunts (Buff Stacking) ──────────────────────────────
        new("Ascended Mobility", "Combination", 100, "Skywalkers + Substitution.",
            "Use Skywalkers and Substitution on the same roll. Still cannot Substitute in aerial zones.",
            Tags: new[] { Combo }, Combines: new[] { new Part("Skywalkers"), new Part("Substitution", Jutsu: "Substitution") }),
        new("Brain AND Brawns", "Combination", 100, "Frozen Skein + Pantokrator's Hammer.",
            "Use Frozen Skein and Pantokrator's Hammer on the same roll.",
            Tags: new[] { Combo }, Combines: new[] { new Part("Frozen Skein"), new Part("Pantokrator's Hammer", Jutsu: "Pantokrator") }),
        new("High-Speed Substitution", "Combination", 100, "Rocket Boots + Substitution.",
            "Use Rocket Boots and Substitution on the same roll.",
            Tags: new[] { Combo }, Combines: new[] { new Part("Rocket Boots"), new Part("Substitution", Jutsu: "Substitution") }),
        new("Precision Substitution", "Combination", 100, "Frozen Skein + Substitution.",
            "Use Frozen Skein and Substitution on the same roll.",
            Tags: new[] { Combo }, Combines: new[] { new Part("Frozen Skein"), new Part("Substitution", Jutsu: "Substitution") }),
        new("Rocket Octopus", "Combination", 100, "Rocket Boots + any Water-element ninjutsu.",
            "Use Rocket Boots with any one Water-element ninjutsu on the same roll (e.g. Hōzuki's Mantle one turn, " +
            "Water Whip the next).",
            Tags: new[] { Combo }, Combines: new[] { new Part("Rocket Boots"), new Part("Water-element ninjutsu", Element: "Water") }),
        new("Smash & Blast", "Combination", 100, "Rocket Boots + Macerators.",
            "Use Rocket Boots and Macerators on the same roll.",
            Tags: new[] { Combo }, Combines: new[] { new Part("Rocket Boots"), new Part("Macerators") }),
        new("Surprise! Free Rocks!", "Combination", 100, "Roki + Macerators.",
            "Use Roki and Macerators on the same roll.",
            Tags: new[] { Combo }, Combines: new[] { new Part("Roki"), new Part("Macerators") },
            Stunts: new[] { "Roki" }),

        // ── Disguise ────────────────────────────────────────────────────────
        new("Improvised Disguise", "Social", 0, "Halve the poor-equipment disguise penalty.",
            "Reduce by half the disguise penalty for poor equipment, so long as suitable tools are on hand.",
            Notes: "Cost: ?? in the doc."),
        new("Shapeshifter", "Social", 0, "Disguise one step faster on the Time Ladder.",
            "Your default time for applying a disguise moves one step faster on the Time Ladder (still max 3 steps).",
            Notes: "Cost: ?? in the doc."),
        new("Master Impersonator", "Social", 0, "Double the time-ladder CM when impersonating someone you've studied.",
            "After at least an hour observing a specific person, double the CM bonus for moving down the time ladder when " +
            "impersonating them.",
            Notes: "Cost: ?? in the doc."),
        new("The Real Deal", "Social", 0, "Beat a Deceit Block → \"I am X\" aspect with a free tag.",
            "When somebody fails to beat your Deceit Block, create the Aspect \"I am X\" with a free tag; the QM rules " +
            "which skills it applies to.",
            Notes: "Cost: ?? in the doc."),
        new("Master of a Thousand Faces", "Social", 0, "CM bonus for a disguise you've used before.",
            "You automatically receive a CM bonus when using a disguise you have successfully used at least once before.",
            Notes: "Cost: ?? in the doc."),
        new("Faceless One", "Social", 0, "CM bonus for a brand-new disguise.",
            "You automatically receive a CM bonus when using a brand-new disguise.",
            Notes: "Cost: ?? in the doc."),

        // ── Blindfighting drafts (withdrawn by player vote, ch. ~817) ───────
        new("Basic Awareness", "Combat", 50, "Blinded penalties reduced to 80%.",
            "Penalties related to being blinded are reduced to 80%. Aspects for being caught off-guard by sudden " +
            "blindness can't be invoked against you.",
            Notes: "Draft; removed by player vote around chapter 817. Pick a sense when learning it.",
            Tags: new[] { Draft }, Skills: new[] { Sk("Alertness", 20) }),
        new("Blindfighting I", "Combat", 100, "Blinded penalties reduced to 60%.",
            "Penalties related to being blinded are reduced to 60%. Mutual blindness creates the scene Aspect " +
            "\"I Specifically Trained for This!\" you may invoke.",
            Notes: "Draft; removed by player vote around chapter 817.",
            Tags: new[] { Draft }, Stunts: new[] { "Basic Awareness" }, Skills: new[] { Sk("Alertness", 40) }),
        new("Blindfighting II", "Combat", 150, "Blinded penalties reduced to 40%.",
            "Penalties related to being blinded are reduced to 40%. Attacking from stealth while blinded, related " +
            "Aspect invokes give +2×AB instead of +AB.",
            Notes: "Draft; removed by player vote around chapter 817.",
            Tags: new[] { Draft }, Stunts: new[] { "Blindfighting I" }, Skills: new[] { Sk("Alertness", 60) }),
        new("Blindfighting III", "Combat", 300, "Blinded penalties reduced to 20%.",
            "Penalties related to being blinded are reduced to 20%. Aspects related to being blinded can't be invoked " +
            "against you.",
            Notes: "Draft; removed by player vote around chapter 817.",
            Tags: new[] { Draft }, Stunts: new[] { "Blindfighting II" },
            Other: "A non-vision sense as precise as vision, or Alertness 80."),

        // ── Elements ────────────────────────────────────────────────────────
        new("Elemental Chakra Affinity", "Ninjutsu", 1000, "Affinity for an element: use its ninjutsu.",
            "Grants an affinity for one element (Fire, Water, Earth, Wind, Lightning) and the ability to use its ninjutsu. " +
            "On purchase, gain 500 XP to spend on jutsu of that element (unspent points are lost).",
            Notes: "Buy once per element; record the element in the sheet note. Every ninja starts with one element " +
                   "free — take that one with a note and treat its cost as already paid.",
            Tags: new[] { Rep }),
        new("Apprentice Earthshaper", "Ninjutsu", 44, "Access to complex Earth jutsu such as Multiple Earth Wall.",
            "Enables access to more complex Earth jutsu, such as MEW.",
            Stunts: new[] { "Elemental Chakra Affinity" },
            Other: "Earth affinity; training from someone with Master Earthshaper."),
        new("Elemental Apprentice", "Ninjutsu", 25, "+⅕ Primary to other jutsu of your element.",
            "Designate your highest-level ninjutsu in the chosen element as Primary; other ninjutsu of that element get " +
            "+⅕ Primary, capped by Primary's level (doesn't affect AB). With Elemental Advantage, +2×AB instead of +AB.",
            Notes: ElementalNote, JutsuOfElement: new[] { new ElementCount("Any", 20, 3) }),
        new("Elemental Journeyman", "Ninjutsu", 50, "+¼ Primary to other jutsu of your element.",
            "As Elemental Apprentice with +¼ Primary; Elemental Advantage gives +3×AB.",
            Notes: ElementalNote, JutsuOfElement: new[] { new ElementCount("Any", 40, 3) }),
        new("Elemental Master", "Ninjutsu", 75, "+⅓ Primary to other jutsu of your element.",
            "As Elemental Apprentice with +⅓ Primary; Elemental Advantage gives +4×AB.",
            Notes: ElementalNote, JutsuOfElement: new[] { new ElementCount("Any", 60, 3) }),
        new("Elemental Grandmaster", "Ninjutsu", 100, "+½ Primary to other jutsu of your element.",
            "As Elemental Apprentice with +½ Primary; Elemental Advantage gives +5×AB.",
            Notes: ElementalNote, JutsuOfElement: new[] { new ElementCount("Any", 80, 3) }),

        // ── Jutsu-supplied ──────────────────────────────────────────────────
        new("Defensive Earth Pillars", "Ninjutsu", 0, "Earth Pillar Jump stunt.",
            "Defined with Earth Pillar Jump in the jutsu document.",
            Notes: "Cost and details in the Known Jutsu document. Improved Earth Pillar Jump and Giant's Causeway also qualify.",
            Jutsu: new[] { new JutsuByName("Earth Pillar Jump") }),
        new("Extended Earth Pillars", "Ninjutsu", 0, "Earth Pillar Jump stunt.",
            "Defined with Earth Pillar Jump in the jutsu document.",
            Notes: "Cost and details in the Known Jutsu document. Improved Earth Pillar Jump and Giant's Causeway also qualify.",
            Jutsu: new[] { new JutsuByName("Earth Pillar Jump") }),

        // ── Social / knowledge / misc ───────────────────────────────────────
        new("Forged in Fire", "Social", 20, "Thousand-Yard Stare applies to Rapport and Empathy instead.",
            "Instead of applying to Intimidation, Thousand-Yard Stare applies to Rapport and Empathy. Losing the " +
            "idealist aspect may lose the stunt (QM fiat).",
            Notes: "Originally submitted by Cariyaga.",
            Stunts: new[] { "Thousand-Yard Stare" },
            Other: "An Aspect with \"Idealist\"/\"Idealistic\" in it; at least 3 Thousand-Yard Stare points."),
        new("Lipreading", "Knowledge", 20, "Read lips with Examination.",
            "Use Examination to understand someone speaking out of hearing as long as you can see their lips."),
        new("Security Expert", "Knowledge", 15, "Your traps lack the \"Amateur Design\" aspect.",
            "Traps built by a Security Expert don't have the tag-able \"Amateur Design\" Aspect.",
            Skills: new[] { Sk("Craftsmanship", 10) },
            Other: "Craftsmanship specialisation: Trapmaking."),
        new("Silent Killing", "Combat", 0, "Fight without sight.",
            "Reduce/remove combat penalties from loss of sight (thick smoke or mist, bright flashes, eye-gouging).",
            Notes: "Cost: \"A hefty chunk\".",
            Other: "Training with someone who already has this stunt."),
        new("Sleight of Hand", "Social", 10, "Roll full Deceit for sleight of hand.",
            "Roll full Deceit (Deception) for palming, card tricks, switching objects, misdirection. Without the stunt " +
            "you roll 0.75 × Deceit."),
        new("Thousand-Yard Stare", "Social", 0, "Trauma: TYS points add to Intimidation.",
            "TYS points add to Intimidation rolls and may, at QM discretion, penalise other social skills.",
            Notes: "XP cost N/A: gained from traumatic experiences. Record the TYS points in the sheet note.",
            Tags: new[] { Np },
            Other: "Traumatic experiences."),
        new("Wheeler-Dealer", "Social", 75, "Free rerolls in friendly bargaining.",
            "In social combat bargaining with someone positively inclined, relatively honest and neutral-or-better towards " +
            "you, re-roll once per combat without spending a Fate Point. Each purchase adds one reroll.",
            Tags: new[] { Rep }),
        new("Yamanaka Technique: Polished Mind of a Thousand Facets", "Ninjutsu", 50, "+5% daily XP for Resolve / clan techniques.",
            "A twice-daily mental discipline adding 5% to the day's XP, spendable only on Resolve, Yamanaka techniques or " +
            "Nara techniques. Costs 20 CP per day while in use.",
            Notes: "Suggested by Cariyaga. Clan jutsu from Asuma's Will of Fire competition.",
            Other: "Only available to Leaf ninja."),

        // ── Rocket Boots ────────────────────────────────────────────────────
        new("Rocket Jump", "Combat", 10, "Rocket boots boost Athletics.",
            "When using rocket boots to boost Athletics, gain +(creator's AB when the seal was made) to one roll.",
            Other: "A plentiful supply of rocket-boot seals with which to practice."),
        new("Shoryuken", "Combat", 20, "Rocket boots boost Taijutsu / Melee Weapons.",
            "When using rocket boots to boost Taijutsu or Melee Weapons, gain +(creator's AB when the seal was made) to one roll.",
            Other: "A plentiful supply of rocket-boot seals with which to practice."),

        // ── Sealing ─────────────────────────────────────────────────────────
        new("Sealsmith", "Sealing", 250, "Unlocks the Sealing skill.",
            "Unlocks the Sealing skill (double cost).",
            Other: "Someone to teach you; typically 3–6 months of dedicated study.",
            Unlocks: new[] { "Sealing" }),
        new("Biosealer", "Sealing", 125, "2D sealing discipline: biological seals.",
            "A 2D sealing discipline for seals on living bodies.",
            Stunts: new[] { "Sealsmith" },
            Skills: new[] { Sk("Sealing", 40), Sk("Medical Knowledge", 30), Sk("Medical Ninjutsu", 30), Sk("Craftsmanship", 30) },
            Other: "Craftsmanship specialisation: Calligraphy (Carving 30 recommended)."),
        new("Namikaze Minato's Revolutionary Soon-to-be-World-Changing Uber-Sealing Style (Note to Self: Come Back and Name This Later)",
            "Sealing", 125, "Seals of pure chakra.",
            "Make seals out of pure chakra, anchored to the user's chakra system.",
            Skills: new[] { Sk("Sealing", 60), Sk("Technique Hacking", 40) },
            Other: "Someone to teach you (or equivalent)."),
        new("Earth Infusion", "Sealing", 125, "Unlocks Primordial Sealing (3D seals).",
            "Grants the double-cost skill Primordial Sealing at level 0, for three-dimensional seals. Part of Sealing " +
            "applies as a bonus to Primordial Sealing.",
            Stunts: new[] { "Sealsmith" },
            Skills: new[] { Sk("Sealing", 40) },
            Other: "Earthshaping (level undisclosed) or another infusable material; someone to teach you or enough 3D seal reference material.",
            Unlocks: new[] { "Primordial Sealing" }),
        new("Yes, Even the Dances", "Sealing", 150, "Careful sealing style: reroll sealing failures.",
            "At most once per research cycle using maximum prep days: a Calligraphy or Sealing check that would cause a " +
            "sealing failure is rerolled at once (further FP rerolls still allowed).",
            Stunts: new[] { "Sealsmith" },
            Skills: new[] { Sk("Sealing", 40) },
            Other: "Fully trained under someone with the stunt, OR 100+ sealing research cycles with full prep days."),
        new("We'll Do It Live!", "Sealing", 150, "Intuitive sealing style: faster no-prep research.",
            "Sealing research with no prep days: on a successful infusion, +⌈Sealing AB / 3⌉ success shifts toward progress.",
            Stunts: new[] { "Sealsmith" },
            Skills: new[] { Sk("Sealing", 40) },
            Other: "Fully trained under someone with the stunt, OR 100+ sealing research cycles with no prep days and some risk of failure."),
        new("Summoning Scroll Acolyte", "Sealing", 100, "2×TYS to Sealing, at the cost of Mild Consequences.",
            "2×TYS applies to Sealing (and its AB while in use). Each infusion roll on a prototype seal gives a Mild Mental " +
            "Consequence (48 h to heal, only while resting from sealing). Can be suppressed for a day.",
            Notes: "Hazō swapped this for Disciple of the Beyond in chapter 667.",
            Stunts: new[] { "Kurosawa (Iron Nerve)" },
            Other: "Attempt to download (via reading) a Summoning Scroll, and survive."),
        new("Disciple of the Beyond", "Sealing", 0, "+TYS to all sealing disciplines; \"Touched by the Out\".",
            "Optional AB-increasing +TYS to Sealing and every related discipline (incl. Primordial Sealing). After a " +
            "research infusion roll using it, take the Mild Mental Consequence \"Touched by the Out\" (a day to heal, not " +
            "while researching; ignorable if it's your only Mental Consequence).",
            Notes: "XP cost: replaces the previous Out-exposure stunt; no XP is spent.",
            Skills: new[] { Sk("Sealing", 20), Sk("Primordial Sealing", 20) },
            Other: "Summoning Scroll Acolyte or a similar Out-exposure stunt (replaced by this one)."),

        // ── Out-related (not for sale) ──────────────────────────────────────
        new("Lens of Violence", "Combat", 100, "TYS to close-combat stats in an alien mindset.",
            "TYS points apply to CQC physical combat stats (Taijutsu, Melee Weapons, short-range weapon ninjutsu); must " +
            "go full-lethal; +2 physical stress whenever damaged in this mindset.",
            Notes: "Out-related: historical, not available for purchase.", Tags: new[] { Np },
            Stunts: new[] { "Kurosawa (Iron Nerve)" }, Other: "Tried to read a Summoning Scroll."),
        new("Insight from Beyond", "Sealing", 150, "Failed infusions give tags on the next research roll.",
            "A failed research infusion roll gives a tag for the next roll on that seal; 2 tags if it caused a sealing failure.",
            Notes: "Out-related: historical, not available for purchase.", Tags: new[] { Np },
            Stunts: new[] { "Kurosawa (Iron Nerve)" }, Other: "Tried to read a Summoning Scroll."),
        new("Prophet of the Out", "Social", 200, "Presence and Intimidation grouped under Sealing.",
            "Presence and Intimidation are half-cost for levels ≤ Sealing's level; may forget to eat or sleep.",
            Notes: "Out-related: historical, not available for purchase.", Tags: new[] { Np },
            Stunts: new[] { "Kurosawa (Iron Nerve)" }, Other: "Tried to read a Summoning Scroll."),

        // ── Summoning / technique hacking ───────────────────────────────────
        new("Summoning", "Summoning", 250, "Unlocks the Summoning Technique.",
            "Unlocks the special ninjutsu Summoning Technique (also needs a signed contract and acceptance by the Boss " +
            "Summon; rules: Summoning Technique).",
            Other: "Training from someone with the stunt; 3–6 months."),
        new("Chakra Weaver", "Ninjutsu", 250, "Unlocks the Technique Hacking skill.",
            "Unlocks the Technique Hacking skill, to modify and create ninjutsu.",
            Other: "Someone to teach you; typically 3–6 months of dedicated study.",
            Unlocks: new[] { "Technique Hacking" }),

        // ── Vampiric Dew (Wakahisa bloodline) ───────────────────────────────
        new("Vampiric Attunement", "Bloodline", 0, "Refined Vampiric Dew chakra sense.",
            "Stored chakra lasts 20% longer; identify all elements a target used in the last week and their native " +
            "element; no penalty for draining through mist; +½ AB to Medical Ninjutsu on chakra users in calm conditions " +
            "with a stable water/blood connection.",
            Stunts: new[] { "Wakahisa (Vampiric Dew)" }, Skills: new[] { Sk("Vampiric Dew", 40) }),
        new("Vampiric Manipulation", "Bloodline", 10, "Simple chakra manipulation through water.",
            "Very simple chakra manipulations through a continuous water connection in the same zone (adhesion, seal " +
            "activation, a chakra scalpel on a Water Whip giving it Weapons:1).",
            Stunts: new[] { "Wakahisa (Vampiric Dew)", "Vampiric Attunement" }, Skills: new[] { Sk("Vampiric Dew", 50) }),
        new("Chakra Disruption Blast", "Bloodline", 20, "Taser for the chakra system.",
            "After a hit that dealt physical stress, Supplemental + 50 CP: roll Vampiric Dew vs target's Resolve + ⅓ " +
            "Chakra Reserves. On success their ninjutsu/genjutsu cost 2× chakra for two rounds, −2 shifts of Sprint on " +
            "water/wall-walking terrain, and no reflexive chakra-adhesion seals.",
            Stunts: new[] { "Wakahisa (Vampiric Dew)", "Vampiric Manipulation" },
            Skills: new[] { Sk("Medical Knowledge", 50), Sk("Medical Ninjutsu", 50) }),
        new("Would You Please Calm The Fuck Down Technique", "Bloodline", 0, "Chakra massage for a drained patient.",
            "30 CP / hour: Vampiric Attunement's Medical Ninjutsu bonus rises from +½ AB to +AB (can be passed to another medic).",
            Notes: "Developed with Tsunade's advice.",
            Stunts: new[] { "Wakahisa (Vampiric Dew)", "Vampiric Attunement" },
            Skills: new[] { Sk("Medical Knowledge", 30), Sk("Medical Ninjutsu", 30) }),
        new("Fuck the Please, Calm The Fuck Down Technique", "Bloodline", 0, "Seize a patient's chakra system for surgery.",
            "Roll Vampiric Dew vs the patient's Chakra Reserves; 60 CP / hour. Patient unconscious at 0 chakra; Medical " +
            "Ninjutsu bonus +2×AB (passable); +AB on Medical Knowledge about the patient. Needs constant contact with " +
            "the patient's internal blood.",
            Stunts: new[] { "Wakahisa (Vampiric Dew)", "Would You Please Calm The Fuck Down Technique" },
            Skills: new[] { Sk("Medical Knowledge", 60), Sk("Medical Ninjutsu", 60) }),
    };

    public static async Task SeedAsync(FatedToDieDbContext db)
    {
        var existing = await db.Stunts.ToDictionaryAsync(s => s.Name, StringComparer.OrdinalIgnoreCase);
        var jutsu = await db.Jutsu.AsNoTracking().Select(j => new { j.Id, j.Name, j.Element }).ToListAsync();
        var json = StuntRules.Json;
        var now = DateTimeOffset.UtcNow;

        // Pass 1: insert the missing stunts (without stunt prerequisites).
        var added = new List<(StuntEntity Entity, Known Known)>();
        var upgraded = false;
        foreach (var k in All)
        {
            if (existing.TryGetValue(k.Name, out var have))
            {
                // Upgrade: a canonical stunt seeded before bonuses existed gets
                // this list's bonuses (replacing the old BuffDef "buffs")
                if (have.IsCanonical && k.Bonuses is not null && AddBonuses(have, k.Bonuses)) upgraded = true;
                continue;
            }

            var other = new List<string>();
            if (k.Other is not null) other.Add(k.Other);

            var jutsuReqs = new List<JutsuRequirement>();
            foreach (var r in k.Jutsu ?? Array.Empty<JutsuByName>())
            {
                var j = jutsu.FirstOrDefault(x => x.Name.Contains(r.Match, StringComparison.OrdinalIgnoreCase));
                if (j is null) other.Add($"Jutsu: {r.Match}" + (r.MinLevel is int l ? $" {l}+" : ""));
                else jutsuReqs.Add(new JutsuRequirement { JutsuId = j.Id, Name = j.Name, Element = j.Element.ToString(), MinLevel = r.MinLevel });
            }
            foreach (var r in k.JutsuOfElement ?? Array.Empty<ElementCount>())
                jutsuReqs.Add(new JutsuRequirement { Element = r.Element, MinLevel = r.MinLevel, Count = r.Count });

            object? combines = k.Combines?.Select(p =>
            {
                var j = p.Jutsu is null ? null
                    : jutsu.FirstOrDefault(x => x.Name.Contains(p.Jutsu, StringComparison.OrdinalIgnoreCase));
                return new CombinationPart
                {
                    Kind = j is not null ? "jutsu" : p.Element is not null ? "element" : "other",
                    JutsuId = j?.Id,
                    Element = j?.Element.ToString() ?? p.Element,
                    Label = p.Label,
                };
            }).ToList();

            var entity = new StuntEntity
            {
                Name = k.Name,
                Category = k.Category,
                XpCost = k.XpCost,
                Description = k.Description,
                EffectText = k.EffectText,
                Notes = k.Notes,
                TagsJson = JsonSerializer.Serialize(k.Tags ?? Array.Empty<string>()),
                PrerequisitesJson = JsonSerializer.Serialize(new StuntPrerequisites
                {
                    Skills = (k.Skills ?? Array.Empty<SkillRequirement>()).ToList(),
                    Jutsu = jutsuReqs,
                    Other = other.Count > 0 ? string.Join(" ", other) : null,
                }, json),
                EffectJson = JsonSerializer.Serialize(new
                {
                    buffs = k.Buffs,
                    combines,
                    unlocksSkills = k.Unlocks ?? Array.Empty<string>(),
                    bonuses = k.Bonuses,
                }, json),
                IsCanonical = true,
                CreatorId = null,
                UpdatedAt = now,
            };
            db.Stunts.Add(entity);
            added.Add((entity, k));
        }
        if (added.Count == 0)
        {
            if (upgraded) await db.SaveChangesAsync();
            await StuntActionSeeder.SeedAsync(db);
            return;
        }
        await db.SaveChangesAsync();

        // Pass 2: stunt prerequisites, by name, now every stunt has an id.
        var ids = await db.Stunts.AsNoTracking().ToDictionaryAsync(s => s.Name, s => s.Id, StringComparer.OrdinalIgnoreCase);
        var changed = false;
        foreach (var (entity, k) in added)
        {
            if (k.Stunts is not { Length: > 0 }) continue;
            var pre = StuntRules.ParsePrerequisites(entity.PrerequisitesJson);
            var reqs = k.Stunts.Where(ids.ContainsKey)
                .Select(n => new StuntRequirement { StuntId = ids[n], Name = n }).ToList();
            entity.PrerequisitesJson = JsonSerializer.Serialize(pre with { Stunts = reqs }, json);
            changed = true;
        }
        if (changed) await db.SaveChangesAsync();

        // Stunt actions as jutsu, and the skills stunts unlock
        await StuntActionSeeder.SeedAsync(db);
    }

    /// <summary>Sets "bonuses" on a stored stunt that has none, dropping the
    /// legacy "buffs" they replace. False if it already has bonuses.</summary>
    private static bool AddBonuses(StuntEntity s, StuntBonusGroup[] bonuses)
    {
        System.Text.Json.Nodes.JsonObject root;
        try { root = System.Text.Json.Nodes.JsonNode.Parse(string.IsNullOrWhiteSpace(s.EffectJson) ? "{}" : s.EffectJson) as System.Text.Json.Nodes.JsonObject ?? new(); }
        catch (JsonException) { return false; }
        if (root["bonuses"] is System.Text.Json.Nodes.JsonArray { Count: > 0 }) return false;
        root["bonuses"] = JsonSerializer.SerializeToNode(bonuses, StuntRules.Json);
        root.Remove("buffs");
        s.EffectJson = root.ToJsonString();
        return true;
    }
}
