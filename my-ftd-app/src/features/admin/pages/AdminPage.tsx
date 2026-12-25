// ---------------------------------------------------------------------------
// AdminPage.tsx
// Admin tab on the main screen (CLAUDE.md "Accounts & ownership"): lists every
// account from GET /api/admin/users and lets an admin disable or enable one
// (POST .../disable, POST .../enable). Disabling asks first and signs the
// person out everywhere; enabling does not ask. Your own row shows "you" and
// no Disable button. Nothing here deletes accounts, makes admins or changes
// passwords. The server answers 403 to non-admins; MainScreen never shows the
// tab to them. Rules: lib/adminUsers.ts.
// ---------------------------------------------------------------------------

import { useMemo, useState, type CSSProperties } from "react";
import { useAuth } from "../../auth/AuthContext";
import { api, errorText, noticeTone } from "../../../shared/api";
import SearchBox from "../../../shared/registry/SearchBox";
import { filterBySearch } from "../../../shared/registry/search";
import { useApi } from "../../../shared/useApi";
import { canDisable, disableConfirmText, isOwnRow, userSearchFields, type AdminUser } from "../lib/adminUsers";

interface AdminPageProps {
  apiBaseUrl?: string;
}

interface Notice {
  text: string;
  tone: "ok" | "warn" | "error";
}

export default function AdminPage({ apiBaseUrl = "/api" }: AdminPageProps) {
  const { user: me } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  const { data: users, loading, error } = useApi<AdminUser[]>(`${apiBaseUrl}/admin/users`, [], refreshKey);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const shown = useMemo(() => filterBySearch(users, query, userSearchFields), [users, query]);
  const trimmed = query.trim();

  async function setDisabled(row: AdminUser, disable: boolean) {
    if (disable && !window.confirm(disableConfirmText(row.username))) return;
    setBusyId(row.id);
    setNotice(null);
    try {
      const r = await api<{ message: string } | null>(
        `${apiBaseUrl}/admin/users/${row.id}/${disable ? "disable" : "enable"}`,
        { method: "POST", fallback: disable ? "Couldn't disable the account." : "Couldn't enable the account." },
      );
      setNotice({ text: r?.message ?? (disable ? "Account disabled." : "Account enabled."), tone: "ok" });
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setNotice({ text: errorText(err, "Couldn't change the account."), tone: noticeTone(err) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <header style={styles.header}>
          <p style={styles.eyebrow}>Administration</p>
          <h1 style={styles.title}>Accounts</h1>
        </header>

        <SearchBox value={query} onChange={setQuery} label="Search accounts"
          placeholder="Search accounts by name, admin or disabled…" />

        {notice && (
          <p role="status" style={{ ...styles.notice, color: NOTICE_COLOURS[notice.tone] }}>{notice.text}</p>
        )}
        {loading && <p style={styles.muted}>Loading accounts…</p>}
        {error && <p style={styles.error}>{error}</p>}
        {!loading && !error && users.length === 0 && <p style={styles.muted}>No accounts yet.</p>}
        {!loading && !error && users.length > 0 && shown.length === 0 && (
          <p style={styles.muted}>Nothing matches "{trimmed}".</p>
        )}

        {!loading && !error && shown.length > 0 && (
          <ul style={styles.list}>
            {shown.map((row) => {
              const own = isOwnRow(me, row);
              const busy = busyId === row.id;
              return (
                <li key={row.id} style={styles.row}>
                  <span style={styles.rowMain}>
                    <span style={styles.name}>{row.username}</span>
                    {row.isAdmin && <span style={styles.tagGold}>admin</span>}
                    {row.isDisabled && <span style={styles.tagRed}>disabled</span>}
                    {own && <span style={styles.tagGrey}>you</span>}
                  </span>
                  <span style={styles.meta}>
                    created {new Date(row.createdAt).toLocaleDateString()}
                  </span>
                  {row.isDisabled ? (
                    <button style={styles.enableBtn} disabled={busy} onClick={() => setDisabled(row, false)}>
                      {busy ? "Working…" : "Enable"}
                    </button>
                  ) : canDisable(me, row) ? (
                    <button style={styles.disableBtn} disabled={busy} onClick={() => setDisabled(row, true)}>
                      {busy ? "Working…" : "Disable"}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

const NOTICE_COLOURS: Record<Notice["tone"], string> = {
  ok: "#8FBF9F",
  warn: "#D9A441",
  error: "#D4564E",
};

const cond = "'Barlow Condensed', sans-serif";
const mono = "'IBM Plex Mono', monospace";

const styles: Record<string, CSSProperties> = {
  page: {
    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
    color: "#E8E3D3",
  },
  container: { maxWidth: "720px", margin: "0 auto" },
  header: { borderBottom: "2px solid #B08D57", paddingBottom: "1rem", marginBottom: "1rem" },
  eyebrow: {
    fontFamily: cond, fontSize: "13px", letterSpacing: "0.08em",
    textTransform: "uppercase", color: "#B08D57", margin: "0 0 0.25rem",
  },
  title: { fontFamily: cond, fontSize: "28px", margin: 0, color: "#E8E3D3", fontWeight: 400 },
  notice: { fontSize: "13px", margin: "0 0 1rem" },
  muted: { color: "#8C8A7E", fontSize: "14px" },
  error: { color: "#D4564E", fontSize: "14px" },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "0.5rem" },
  row: {
    display: "flex", alignItems: "center", gap: "1rem", padding: "0.65rem 1rem",
    border: "1px solid #2A2A30", borderRadius: "4px", background: "#1C1C22",
  },
  rowMain: { display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", flex: 1, minWidth: 0 },
  name: { fontFamily: cond, fontSize: "16px" },
  meta: { fontFamily: mono, fontSize: "12px", color: "#7A786E", whiteSpace: "nowrap" },
  tagGold: { fontFamily: mono, fontSize: "10px", color: "#B08D57", border: "1px solid #5A4A2A", borderRadius: "3px", padding: "1px 4px" },
  tagRed: { fontFamily: mono, fontSize: "10px", color: "#A8332B", border: "1px solid #5A2420", borderRadius: "3px", padding: "1px 4px" },
  tagGrey: { fontFamily: mono, fontSize: "10px", color: "#7A786E", border: "1px solid #3A3A40", borderRadius: "3px", padding: "1px 4px" },
  disableBtn: {
    background: "transparent", color: "#D4564E", border: "1px solid #5A2420", borderRadius: "4px",
    fontFamily: cond, fontSize: "13px", padding: "0.3rem 0.75rem", cursor: "pointer",
  },
  enableBtn: {
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px",
    fontFamily: cond, fontSize: "13px", padding: "0.35rem 0.8rem", cursor: "pointer",
  },
};
