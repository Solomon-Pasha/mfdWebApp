// ---------------------------------------------------------------------------
// downloadText.ts
// Saves a GET endpoint's response as a file in the browser. The filename comes
// from the server's Content-Disposition header when it sends one, else from
// the fallback. Failures throw (ApiError), so each caller shows them in its
// own notice. Used by the combat log download.
// ---------------------------------------------------------------------------

import { apiResponse } from "./api";

export async function downloadFile(url: string, fallbackName: string, errorFallback: string): Promise<void> {
  const r = await apiResponse(url, { fallback: errorFallback });
  const blob = await r.blob();
  // Use the server's filename (from Content-Disposition) when it sends one.
  const disposition = r.headers.get("Content-Disposition") ?? "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}
