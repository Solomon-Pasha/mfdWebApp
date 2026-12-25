// ---------------------------------------------------------------------------
// Items.cs
// Items on a character sheet and the weapon rules that read them (rules:
// Weapons and Ninja Hands; Range). Mirrored in features/items/lib/items.ts.
// ---------------------------------------------------------------------------

using System.Text.Json;
using System.Text.Json.Serialization;
using FatedToDie.Data;

namespace FatedToDie.Models;

/// <summary>One line of a sheet's inventory. The name is copied so versions
/// stay readable if the item is later deleted; ratings are always read from
/// the item registry.</summary>
public sealed record CharacterItem
{
    public required int ItemId { get; init; }
    public required string Name { get; init; }
    public int Quantity { get; init; } = 1;
    public string? Note { get; init; }

    /// <summary>Armor only: worn armour works in combat; carrying it does
    /// nothing. Left out of the stored JSON when false, so sheets from before
    /// armour keep their version hashes.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Worn { get; init; }
}

/// <summary>A carried weapon a skill can attack with.</summary>
public sealed record WeaponOption(int ItemId, string Name, int Rating, int Range);

public static class ItemRules
{
    public const string Weapon = "Weapon";
    public static readonly string[] Categories = { Weapon, "Armor", "Gear", "Consumable", "Other" };

    public const string Armor = "Armor";
    /// <summary>What an armour item stops (rules: Armor — Physical unless it
    /// explicitly says Energy).</summary>
    public static readonly string[] ArmorStopsKinds = { "Physical", "Energy", "Both" };

    public const string MeleeSkill = "Melee Weapons";
    public const string RangedSkill = "Ranged Weapons";

    /// <summary>Each point of worn armour is −3 on these (rules: Armor).</summary>
    public static readonly string[] MobilitySkills = { "Athletics", "Taijutsu", MeleeSkill, RangedSkill };
    public const int MobilityPenaltyPerPoint = 3;

    public const int MaxRating = 100;
    public const int MaxRange = 20;
    public const int MaxQuantity = 9_999;

    /// <summary>Skills that can't attack without a weapon. Taijutsu isn't one:
    /// Ninja Hands make bare hands Weapon:1.</summary>
    public static bool NeedsWeapon(string skill) => skill is MeleeSkill or RangedSkill;

    /// <summary>The carried items <paramref name="skill"/> can attack with, best rating first.</summary>
    public static List<WeaponOption> WeaponsFor(string skill, IEnumerable<ItemEntity> carried)
    {
        bool melee = skill == MeleeSkill;
        return carried
            .Where(i => melee ? i.Melee : i.Ranged)
            .Select(i => new WeaponOption(i.Id, i.Name, i.WeaponRating, melee ? -1 : i.Range))
            .OrderByDescending(w => w.Rating).ThenByDescending(w => w.Range).ThenBy(w => w.Name)
            .ToList();
    }

    /// <summary>Item ids in a sheet's DataJson; empty if it has none or can't be read.</summary>
    public static List<int> SheetItemIds(string? dataJson)
    {
        if (string.IsNullOrWhiteSpace(dataJson)) return new();
        try
        {
            return JsonSerializer.Deserialize<InventoryOnly>(dataJson)?.Inventory?
                .Select(i => i.ItemId).Distinct().ToList() ?? new();
        }
        catch (JsonException) { return new(); }
    }

    private sealed record InventoryOnly { public List<CharacterItem>? Inventory { get; init; } }
}
