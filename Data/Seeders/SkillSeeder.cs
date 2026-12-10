// ---------------------------------------------------------------------------
// SkillSeeder.cs
// Seeds the canonical Fated to Die skill list into the Skills table if
// it isn't already there. Called once on startup from Program.cs after
// EF Core migrations have been applied.
//
// Design: this is an idempotent upsert by name rather than a one-time seed
// — re-running it (on every startup) will add any new canonical skills
// introduced in a code update and update changed fields (e.g. if a skill's
// CostMultiplier or description is corrected), but won't touch CharacterSkill
// rows or remove skills that have been purchased by characters. Removing a
// canonical skill requires a deliberate manual migration.
//
// Tags (see frontend shared/tags.ts and Combat/CombatProfiles.cs):
//   role:*    groups a unit's abilities on the combat board
//   atk:*     what kind of attack the skill makes — decides what the target
//             may roll against it (rules: Combat, Social Combat chart)
//   def:*     what the skill can be rolled to defend against
//   range:*   how far its attacks reach (rules: Range — melee same zone,
//             thrown weapons up to 2 zones)
//   weapon:*  Weapon rating (Taijutsu via Ninja Hands, kunai)
//   trait:Counter  melee defence that counterattacks a losing attacker
// Skills with no combat atk/def kinds (social, knowledge, crafting…) are
// left off the combat board. Canonical skills can't be edited, so the
// seeded tags are re-applied on every startup.
// ---------------------------------------------------------------------------

using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace FatedToDie.Data;

public static class SkillSeeder
{
    public static async Task SeedAsync(FatedToDieDbContext db)
    {
        var canonical = GetCanonicalSkills();

        // Load existing skills once rather than querying per-name.
        var existing = await db.Skills
            .ToDictionaryAsync(s => s.Name, StringComparer.Ordinal);

        foreach (var definition in canonical)
        {
            if (existing.TryGetValue(definition.Name, out var existingSkill))
            {
                existingSkill.Category = definition.Category;
                existingSkill.CostMultiplier = definition.CostMultiplier;
                existingSkill.RequiresSpecialization = definition.RequiresSpecialization;
                existingSkill.Description = definition.Description;
                existingSkill.IsCanonical = true; // ensure existing rows are marked canonical
                existingSkill.TagsJson = JsonSerializer.Serialize(definition.Tags);
            }
            else
            {
                db.Skills.Add(new SkillEntity
                {
                    Name = definition.Name,
                    Category = definition.Category,
                    CostMultiplier = definition.CostMultiplier,
                    RequiresSpecialization = definition.RequiresSpecialization,
                    Description = definition.Description,
                    IsCanonical = true,
                    CreatorId = null,
                    TagsJson = JsonSerializer.Serialize(definition.Tags),
                });
            }
        }

        await db.SaveChangesAsync();
    }

    private static IEnumerable<SkillSeedDefinition> GetCanonicalSkills() =>
    [
        // Combat
        new("Alertness",      "combat",    1.0,  false, "Noticing danger and reacting before it's too late.",
            ["role:Defensive", "def:Genjutsu", "def:Ambush"]),
        new("Melee Weapons",  "combat",    1.0,  false, "Fighting with blades, blunt weapons, and other handheld arms.",
            ["role:Combat", "role:Defensive", "atk:Melee", "def:Melee", "range:Melee", "weapon:1", "trait:Counter"]),
        new("Ranged Weapons", "combat",    1.0,  false, "Bows, thrown weapons, and other ranged attacks.",
            ["role:Combat", "atk:Ranged", "range:2", "weapon:1"]),
        new("Taijutsu",       "combat",    1.0,  false, "Unarmed and hand-to-hand combat technique.",
            ["role:Combat", "role:Defensive", "atk:Melee", "def:Melee", "range:Melee", "weapon:1", "trait:Counter"]),

        // Physical
        new("Athletics",      "physical",  1.0,  false, "Running, jumping, climbing, acrobatic movement.",
            ["role:Movement", "role:Defensive", "def:Melee", "def:Ranged", "def:Area"]),
        new("Physique",       "physical",  1.0,  false, "Raw toughness and physical resilience. Sets physical stress track size.",
            ["role:Utility"]),
        new("Stealth",        "physical",  1.0,  false, "Moving unseen and unheard.",
            ["role:Stealth", "atk:Ambush"]),
        new("Survival",       "physical",  1.0,  false, "Living off the land and enduring harsh conditions.",
            ["role:Utility"]),

        // Social
        new("Deceit",         "social",    1.0,  false, "Lying convincingly and misdirection.",
            ["role:Utility", "atk:Deceive", "def:Deceive", "def:Assess"]),
        new("Empathy",        "social",    1.0,  false, "Reading people's true feelings and intentions.",
            ["role:Utility", "atk:Assess", "def:Deceive", "def:ChitChat"]),
        new("Intimidation",   "social",    1.0,  false, "Coercing others through fear.",
            ["role:Utility", "atk:Threaten"]),
        new("Performance",    "social",    1.0,  false, "Entertaining, persuading through showmanship.",
            ["role:Utility"]),
        new("Presence",       "social",    1.0,  false, "Force of personality and charisma.",
            ["role:Utility", "atk:TakeCharge", "def:TakeCharge", "def:ChitChat"]),
        new("Rapport",        "social",    1.0,  false, "Building genuine connection and trust.",
            ["role:Utility", "atk:ChitChat", "def:Assess"]),
        new("Resolve",        "social",    1.0,  false, "Mental fortitude. Sets mental stress track size.",
            ["role:Defensive", "def:Mental", "def:Threaten", "def:TakeCharge"]),

        // Knowledge
        new("Cracking",          "knowledge", 1.0,  false, "Bypassing locks, traps, and security measures.",
            ["role:Utility"]),
        new("Cryptography",      "knowledge", 1.0,  false, "Codes, ciphers, and hidden messages.",
            ["role:Utility"]),
        new("Craftsmanship",     "knowledge", 1.0,  true,  "A chosen craft or trade. Requires a specialization, e.g. Craftsmanship (Calligraphy).",
            ["role:Utility"]),
        new("Examination",       "knowledge", 1.0,  false, "Careful investigation and forensic observation.",
            ["role:Utility"]),
        new("Medical Knowledge", "knowledge", 1.0,  false, "Diagnosis, treatment, and anatomy.",
            ["role:Utility"]),

        // Ninjutsu
        new("Chakra Reserves",    "ninjutsu",  2.0,  false, "Total chakra pool. Costs double XP per rank. Sets max chakra (10 × rank).",
            ["role:Passive"]),
        new("Medical Ninjutsu",   "ninjutsu",  1.0,  false, "Chakra-based healing techniques.",
            ["role:Utility"]),
        new("Sealing",            "ninjutsu",  2.0,  false, "Fuinjutsu — sealing arrays and barrier techniques. Costs double XP per rank.",
            ["role:Utility"]),
        new("Technique Hacking",  "ninjutsu",  2.0,  false, "Reverse-engineering and countering others' jutsu. Costs double XP per rank.",
            ["role:Utility"]),
    ];

    private sealed record SkillSeedDefinition(
        string Name,
        string Category,
        double CostMultiplier,
        bool RequiresSpecialization,
        string Description,
        string[] Tags);
}
