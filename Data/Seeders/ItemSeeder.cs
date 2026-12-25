// ---------------------------------------------------------------------------
// ItemSeeder.cs
// The common weapons (rules: Weapons and Ninja Hands), so a character can be
// armed without creating an item first. Insert-only by name: ratings edited
// in the item creator are never overwritten. Called from Program.cs.
// ---------------------------------------------------------------------------

using Microsoft.EntityFrameworkCore;
using FatedToDie.Models;

namespace FatedToDie.Data;

public static class ItemSeeder
{
    private static ItemEntity Weapon(string name, int rating, bool melee, bool ranged, string description) => new()
    {
        Name = name, Category = ItemRules.Weapon, WeaponRating = rating, Melee = melee, Ranged = ranged,
        Range = ranged ? 2 : 0, Description = description, IsCanonical = true, UpdatedAt = DateTimeOffset.UtcNow,
    };

    public static async Task SeedAsync(FatedToDieDbContext db)
    {
        var known = new[]
        {
            Weapon("Kunai", 1, true, true, "Used in the hand or thrown. Can deliver explosives at range."),
            Weapon("Shuriken", 1, false, true, "Throwing stars."),
            Weapon("Sword", 2, true, false, "Can't be thrown. Holding it prevents handseals."),
        };
        var names = await db.Items.Select(i => i.Name).ToListAsync();
        var missing = known.Where(k => !names.Contains(k.Name, StringComparer.OrdinalIgnoreCase)).ToList();
        if (missing.Count == 0) return;
        db.Items.AddRange(missing);
        await db.SaveChangesAsync();
    }
}
