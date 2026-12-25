// ---------------------------------------------------------------------------
// ItemEntity.cs
// Items a character can carry (design document: Character → equipment;
// rules: Weapons and Ninja Hands). A weapon says which skill it can attack
// with (Melee Weapons, Ranged Weapons, or both like a kunai), its Weapon
// rating and how far it can be thrown or shot. Everything else is text.
//
// Attacking with Melee Weapons or Ranged Weapons needs such a weapon in the
// character's inventory (CombatController.Attacks.cs, ChooseWeapon).
// Armor items say what they stop, their rating and whether they're ablative;
// they work only while worn on the sheet (CharacterItem.Worn).
//
// Ownership mirrors stunts: CreatorId + ItemAccess rows; canonical (seeded)
// items are visible to everyone and can't be deleted or renamed. What a
// character carries is in its sheet JSON (Character.Inventory).
// ---------------------------------------------------------------------------

namespace FatedToDie.Data;

public sealed class ItemEntity
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public string? Description { get; set; }

    /// <summary>One of <see cref="FatedToDie.Models.ItemRules.Categories"/>.</summary>
    public string Category { get; set; } = "Gear";

    // ---- Weapons only (false / 0 on anything else) -------------------------

    /// <summary>Can attack with the Melee Weapons skill.</summary>
    public bool Melee { get; set; }
    /// <summary>Can attack with the Ranged Weapons skill.</summary>
    public bool Ranged { get; set; }
    /// <summary>Weapon:N — extra shifts on a hit.</summary>
    public int WeaponRating { get; set; }
    /// <summary>Zones a ranged attack reaches (rules: Range — 2 when thrown).</summary>
    public int Range { get; set; }

    // ---- Armor only (0 / "Physical" / false on anything else) -------------

    /// <summary>Armor:N — takes N off each hit it stops (rules: Armor).</summary>
    public int ArmorRating { get; set; }
    /// <summary>What it stops: "Physical", "Energy" or "Both"
    /// (<see cref="FatedToDie.Models.ItemRules.ArmorStopsKinds"/>).</summary>
    public string ArmorStops { get; set; } = "Physical";
    /// <summary>Loses a point per shift it blocks, for that fight only.</summary>
    public bool Ablative { get; set; }

    public string? Notes { get; set; }
    public bool IsCanonical { get; set; }
    /// <summary>User id of the creator; null for canonical items.</summary>
    public string? CreatorId { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }

    public List<ItemAccessEntity> Access { get; set; } = new();
}

/// <summary>A player who can see / edit / carry a non-canonical item.</summary>
public sealed class ItemAccessEntity : IAccessGrant
{
    public int ItemId { get; set; }
    public required string PlayerId { get; set; }
    public required string GrantedById { get; set; }
    public DateTimeOffset GrantedAt { get; set; }

    public ItemEntity Item { get; set; } = null!;
}
