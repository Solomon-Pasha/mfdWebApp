// ---------------------------------------------------------------------------
// EditGuard.tsx
// Skills, jutsu and stunts are edited only by their creator or an admin
// (server: Data/Sharing.cs). canEdit() mirrors that rule; EditGuard shows an
// editor read-only, with a note, to a player the entry is just shared with.
// Entries without a creator (seeded, or older than creators) are everyone's.
// ---------------------------------------------------------------------------

import type { ReactNode } from "react";
import { useAuth } from "../features/auth/AuthContext";
import { useApi } from "./useApi";

export function canEdit(user: { id: string; isAdmin: boolean } | null, creatorId?: string | null): boolean {
  return !creatorId || !!user && (user.isAdmin || user.id === creatorId);
}

/** url: the record's GET address, or null when creating one. */
export default function EditGuard({ url, noun, children }: { url: string | null; noun: string; children: ReactNode }) {
  const { user } = useAuth();
  const { data } = useApi<{ creatorId?: string | null } | null>(url, null);
  const readOnly = !!data && !canEdit(user, data.creatorId);
  return (
    <>
      {readOnly && (
        <p style={{
          maxWidth: "720px", margin: "0 auto 1rem", padding: "0.5rem 0.75rem", fontSize: "13px",
          color: "#D9A441", background: "#231E14", border: "1px solid #5A4A2A", borderRadius: "4px",
        }}>
          Another player made this {noun}. You can use it, but only they can change it.
        </p>
      )}
      <fieldset disabled={readOnly} style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>{children}</fieldset>
    </>
  );
}
