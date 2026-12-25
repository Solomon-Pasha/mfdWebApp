// ---------------------------------------------------------------------------
// items.ts
// Items and inventories (rules: Weapons and Ninja Hands; Range; Armor). Mirrors
// Models/Items.cs and Controllers/ItemsController.cs: a weapon works with
// Melee Weapons, Ranged Weapons or both, and attacking with those skills
// takes one from the character's inventory. Armour works only while worn.
// ---------------------------------------------------------------------------

import { useApi } from "../../../shared/useApi";

export const ITEM_CATEGORIES = ["Weapon", "Armor", "Gear", "Consumable", "Other"] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const MAX_WEAPON_RATING = 100;
export const MAX_ITEM_RANGE = 20;
export const MAX_ITEM_QUANTITY = 9_999;
export const MAX_ARMOR_RATING = 100;
export const ARMOR_STOPS = ["Physical", "Energy", "Both"] as const;
export type ArmorStops = (typeof ARMOR_STOPS)[number];

export interface Item {
  id: number;
  name: string;
  description: string | null;
  category: ItemCategory;
  /** Usable with Melee Weapons / Ranged Weapons (weapons only). */
  melee: boolean;
  ranged: boolean;
  weaponRating: number;
  /** Zones a ranged attack reaches. */
  range: number;
  /** Armour only: Armor:N, what it stops, and whether it is ablative. */
  armorRating: number;
  armorStops: ArmorStops;
  ablative: boolean;
  notes: string | null;
  isCanonical: boolean;
}

/** One line of a sheet's inventory. */
export interface CharacterItem {
  itemId: number;
  name: string;
  quantity: number;
  note?: string | null;
  /** Armour only: worn armour counts in combat; carrying it does nothing. */
  worn?: boolean;
}

export function useItems(apiBaseUrl = "/api", refreshKey = 0) {
  const { data: items, loading, error } = useApi<Item[]>(`${apiBaseUrl}/items`, [], refreshKey);
  return { items, loading, error };
}

/** "Weapon:1 · melee, ranged ≤2 zones"; empty for anything but a weapon. */
export function describeWeapon(i: Pick<Item, "category" | "melee" | "ranged" | "weaponRating" | "range">): string {
  if (i.category !== "Weapon") return "";
  const reach = i.range === 0 ? "same zone" : `≤${i.range} zone${i.range === 1 ? "" : "s"}`;
  const uses = [i.melee && "melee", i.ranged && `ranged ${reach}`].filter(Boolean);
  return `Weapon:${i.weaponRating} · ${uses.join(", ")}`;
}

/** "Armor:2 · stops physical · ablative"; empty for anything but armour. */
export function describeArmour(i: Pick<Item, "category" | "armorRating" | "armorStops" | "ablative">): string {
  if (i.category !== "Armor") return "";
  return [`Armor:${i.armorRating}`, `stops ${i.armorStops.toLowerCase()}`, i.ablative && "ablative"].filter(Boolean).join(" · ");
}

/** Both kinds of item line, for lists. */
export function describeItem(i: Pick<Item, "category" | "melee" | "ranged" | "weaponRating" | "range" | "armorRating" | "armorStops" | "ablative">): string {
  return describeWeapon(i) || describeArmour(i);
}

/** What a worn suit costs: −3 per point on the gross physical skills (rules: Armor). */
export function armourCostText(rating: number): string {
  return `−${3 * rating} to Athletics, Taijutsu, Melee and Ranged Weapons`;
}

/** Weapon skills on the sheet that can't attack because nothing carried works with them. */
export function unarmedSkills(skillRanks: Record<string, number>, carried: Pick<Item, "melee" | "ranged">[]): string[] {
  const out: string[] = [];
  if ((skillRanks["Melee Weapons"] ?? 0) > 0 && !carried.some((i) => i.melee)) out.push("Melee Weapons");
  if ((skillRanks["Ranged Weapons"] ?? 0) > 0 && !carried.some((i) => i.ranged)) out.push("Ranged Weapons");
  return out;
}
