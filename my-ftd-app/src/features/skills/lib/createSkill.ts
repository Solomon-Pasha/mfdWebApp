// ---------------------------------------------------------------------------
// createSkill.ts
// Adds a custom skill to the registry (POST /api/skills) from outside the
// Skills tab: the character creator's "New skill" row and the Google Sheets
// import. Also the one place a typed XP multiplier is read.
// ---------------------------------------------------------------------------

import { api } from "../../../shared/api";

/** "1.5", "1,5" → 1.5; null when it isn't a positive number. */
export function parseMultiplier(text: string): number | null {
  const t = text.trim().replace(",", ".");
  const n = t === "" ? NaN : Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Creates the skill and returns its saved name; throws with the server's message. */
export async function createCustomSkill(
  apiBaseUrl: string,
  skill: { name: string; category: string; costMultiplier: number },
): Promise<string> {
  const body = await api<{ name: string }>(`${apiBaseUrl}/skills`, {
    body: { ...skill, requiresSpecialization: false, description: "", tagsJson: "[]" },
    fallback: `Couldn't create "${skill.name}".`,
  });
  return body.name;
}
