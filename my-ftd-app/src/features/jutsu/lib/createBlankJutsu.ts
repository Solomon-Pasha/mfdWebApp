// ---------------------------------------------------------------------------
// createBlankJutsu.ts
// Adds a jutsu with only a name and element to the registry (POST
// /api/jutsu), for the Google Sheets import: sheets list a jutsu's level but
// not its rules. It's a "Utility" jutsu with no tags or strain rows, which
// CombatProfiles keeps off the combat board until someone fills it in.
// ---------------------------------------------------------------------------

import { api } from "../../../shared/api";

export interface CreatedJutsu {
  id: number;
  name: string;
  element: string;
  type: string;
  tagsJson?: string;
  featuresJson?: string | null;
  prerequisitesJson?: string | null;
}

/** Throws with the server's message when it's refused. */
export async function createBlankJutsu(
  apiBaseUrl: string,
  jutsu: { name: string; element: string },
  creatorId: string,
): Promise<CreatedJutsu> {
  return api<CreatedJutsu>(`${apiBaseUrl}/jutsu`, {
    body: {
      name: jutsu.name, element: jutsu.element, type: "Utility", creatorId,
      description: "Blank: imported from a Google Sheet. Fill in its type, strain and effects before using it in combat.",
    },
    fallback: `Couldn't create "${jutsu.name}".`,
  });
}
