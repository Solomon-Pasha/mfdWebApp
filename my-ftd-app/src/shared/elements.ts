// ---------------------------------------------------------------------------
// elements.ts
// The jutsu elements, in display order, with their labels and list colours.
// Mirrors the Element enum in Common/SharedEnums.cs (Shadow is last there
// because the column stores the enum's number). Used by the jutsu list and
// creator, requirements, stunt bonus targets and the sheet import.
// ---------------------------------------------------------------------------

export const JUTSU_ELEMENTS = ["None", "Fire", "Water", "Earth", "Wind", "Lightning", "Shadow"] as const;
export type JutsuElement = (typeof JUTSU_ELEMENTS)[number];

/** Elements a jutsu can actually have a nature of (everything but "None"). */
export const NATURE_ELEMENTS = JUTSU_ELEMENTS.filter((e) => e !== "None");

/** "None" reads as "Non-elemental"; others are their own name. */
export function elementLabel(el: string): string {
  return el === "None" ? "Non-elemental" : el;
}

export const ELEMENT_COLOURS: Record<string, string> = {
  None: "#7A786E", Fire: "#C44B2B", Water: "#2B6CB0",
  Earth: "#7B5E32", Wind: "#4A9E7B", Lightning: "#9D6BBB", Shadow: "#6B7089",
};
