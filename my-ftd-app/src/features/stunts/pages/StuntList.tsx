// ---------------------------------------------------------------------------
// StuntList.tsx
// Stunt registry tab on the main screen (rules: Stunts). Bloodlines (stunts
// tagged stunt:Bloodline) are listed first, then stunts grouped by
// category, each row showing XP cost, tags and its requirements. A search
// box filters by name / requirement text. Rows link to the stunt editor;
// canonical (seeded) stunts can be edited but not deleted, so they have no
// delete button. Rule refusals (409) show amber, other errors red.
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react";
import { Link } from "react-router";
import { getTag } from "../../../shared/tags";
import { STUNT_CATEGORIES, describePrerequisites, isBloodline, useStunts, type Stunt } from "../lib/stunts";

interface StuntListProps {
  apiBaseUrl?: string;
}

export default function StuntList({ apiBaseUrl = "/api" }: StuntListProps) {
  const [refreshKey, setRefreshKey] = useState(0);
  const { stunts, loading, error } = useStunts(apiBaseUrl, refreshKey);
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ text: string; warn: boolean } | null>(null);

  const nameOf = useMemo(() => {
    const m = new Map(stunts.map((s) => [s.id, s.name] as const));
    return (id: number) => m.get(id);
  }, [stunts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return stunts;
    return stunts.filter((s) =>
      [s.name, s.description ?? "", s.category, ...describePrerequisites(s.prerequisites, nameOf)]
        .some((t) => t.toLowerCase().includes(q)));
  }, [stunts, query, nameOf]);

  const groups = useMemo(() => {
    const bloodlines = filtered.filter(isBloodline);
    const rest = filtered.filter((s) => !isBloodline(s));
    const order = [...STUNT_CATEGORIES, ...new Set(rest.map((s) => s.category))];
    const seen = new Set<string>();
    const out: { label: string; items: Stunt[] }[] = [];
    if (bloodlines.length) out.push({ label: "Bloodlines", items: bloodlines });
    for (const c of order) {
      if (seen.has(c)) continue;
      seen.add(c);
      const items = rest.filter((s) => s.category === c);
      if (items.length) out.push({ label: c, items });
    }
    return out;
  }, [filtered]);

  async function handleDelete(s: Stunt) {
    if (!confirm(`Delete "${s.name}"? This cannot be undone.`)) return;
    setDeleting(s.id);
    setNotice(null);
    try {
      const r = await fetch(`${apiBaseUrl}/stunts/${s.id}`, { method: "DELETE" });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        setNotice({ text: body?.message ?? `Server responded with ${r.status}`, warn: r.status === 409 });
        return;
      }
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : "Failed to delete stunt.", warn: false });
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div>
          <p style={styles.eyebrow}>Stunt registry</p>
          <h2 style={styles.title}>Stunts &amp; bloodlines</h2>
        </div>
        <Link to="/stunts/new" style={styles.newButton}>+ New stunt</Link>
      </header>

      <input
        style={styles.search}
        placeholder="Filter by name, category or requirement…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {notice && <p style={notice.warn ? styles.warn : styles.err}>{notice.text}</p>}
      {loading && <p style={styles.statusText}>Loading stunt registry…</p>}
      {error && <p style={styles.errorText}>{error}</p>}
      {!loading && !error && filtered.length === 0 && (
        <p style={styles.statusText}>{stunts.length === 0 ? "No stunts in the registry yet." : "Nothing matches."}</p>
      )}

      <div style={styles.groupList}>
        {groups.map((g) => (
          <section key={g.label}>
            <h3 style={styles.groupHeading}>{g.label}</h3>
            <ul style={styles.list}>
              {g.items.map((s) => {
                const reqs = describePrerequisites(s.prerequisites, nameOf);
                return (
                  <li key={s.id} style={styles.row}>
                    <Link to={`/stunts/${s.id}`} style={styles.rowLink}>
                      <span style={styles.rowMain}>
                        <span style={styles.rowName}>
                          {s.name}
                          {s.isCanonical && <span style={styles.canonicalTag}>canonical</span>}
                          {s.tags.filter((t) => t !== "stunt:Bloodline").map((t) => (
                            <span key={t} style={styles.tag}>{getTag(t)?.label ?? t}</span>
                          ))}
                        </span>
                        {s.description && <span style={styles.rowDesc}>{s.description}</span>}
                        {reqs.length > 0 && <span style={styles.rowReq}>Requires: {reqs.join(" · ")}</span>}
                      </span>
                      <span style={styles.rowMeta}>{s.xpCost} xp</span>
                    </Link>
                    {!s.isCanonical && (
                      <button
                        style={{ ...styles.deleteButton, opacity: deleting === s.id ? 0.5 : 1 }}
                        onClick={() => handleDelete(s)}
                        disabled={deleting === s.id}
                        aria-label={`Delete ${s.name}`}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

const cond = "'Barlow Condensed', sans-serif";
const mono = "'IBM Plex Mono', monospace";

const styles: Record<string, React.CSSProperties> = {
  container: { maxWidth: "820px", margin: "0 auto" },
  header: {
    display: "flex", justifyContent: "space-between", alignItems: "flex-end",
    borderBottom: "2px solid #B08D57", paddingBottom: "1rem", marginBottom: "1rem",
  },
  eyebrow: {
    fontFamily: cond, fontSize: "13px", letterSpacing: "0.08em",
    textTransform: "uppercase", color: "#B08D57", margin: "0 0 0.25rem",
  },
  title: { fontFamily: cond, fontSize: "28px", margin: 0, color: "#E8E3D3" },
  newButton: {
    background: "#5C7A6E", color: "#E8E3D3", border: "none", borderRadius: "4px",
    padding: "0.6rem 1.1rem", fontFamily: cond, fontSize: "14px", letterSpacing: "0.03em", textDecoration: "none",
  },
  search: {
    width: "100%", boxSizing: "border-box", marginBottom: "1.25rem", background: "#1C1C22",
    border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3", padding: "0.5rem 0.75rem", fontSize: "13px",
  },
  statusText: { color: "#8C8A7E", fontSize: "14px" },
  errorText: { color: "#D4564E", fontSize: "14px" },
  warn: {
    color: "#D9A441", fontSize: "13px", padding: "0.5rem 0.75rem", border: "1px solid #5A4A2A",
    borderRadius: "4px", background: "#231E14", marginBottom: "1rem",
  },
  err: {
    color: "#D4564E", fontSize: "13px", padding: "0.5rem 0.75rem", border: "1px solid #5A2420",
    borderRadius: "4px", background: "#241A19", marginBottom: "1rem",
  },
  groupList: { display: "flex", flexDirection: "column", gap: "1.5rem" },
  groupHeading: {
    fontFamily: cond, fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase",
    margin: "0 0 0.5rem", color: "#B08D57",
  },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "2px" },
  row: { display: "flex", alignItems: "stretch", border: "1px solid #2A2A30", borderRadius: "4px", background: "#1C1C22" },
  rowLink: {
    flex: 1, display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem",
    padding: "0.6rem 1rem", textDecoration: "none", color: "#E8E3D3",
  },
  rowMain: { display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 },
  rowName: { display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", fontSize: "15px", fontFamily: cond },
  rowDesc: { fontSize: "12px", color: "#8C8A7E" },
  rowReq: { fontSize: "11px", color: "#7A786E", fontFamily: mono },
  rowMeta: { fontSize: "12px", color: "#B08D57", fontFamily: mono, whiteSpace: "nowrap" },
  canonicalTag: {
    fontFamily: mono, fontSize: "10px", color: "#B08D57", border: "1px solid #5A4A2A", borderRadius: "3px", padding: "1px 4px",
  },
  tag: {
    fontFamily: mono, fontSize: "10px", color: "#5C7A6E", border: "1px solid #2A3A34", borderRadius: "3px", padding: "1px 4px",
  },
  deleteButton: {
    background: "transparent", border: "none", color: "#A8332B", cursor: "pointer",
    padding: "0.65rem 0.75rem", fontSize: "13px", borderLeft: "1px solid #2A2A30",
  },
};
