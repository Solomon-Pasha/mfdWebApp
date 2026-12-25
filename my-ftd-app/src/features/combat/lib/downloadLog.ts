// ---------------------------------------------------------------------------
// downloadLog.ts
// Saves a fight's combat log as a .txt file. GET /api/combat/{id}/log works at
// any point in a fight, so the board and the summary page both call this.
// The blob and filename handling is in shared/downloadText.ts; failures throw (ApiError), so each caller shows
// them in its own notice.
// ---------------------------------------------------------------------------

import { downloadFile } from "../../../shared/downloadText";

export function downloadCombatLog(combatId: string): Promise<void> {
  return downloadFile(`/api/combat/${combatId}/log`, "combat-log.txt", "Couldn't download the log.");
}
