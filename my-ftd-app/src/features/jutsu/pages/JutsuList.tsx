// ---------------------------------------------------------------------------
// JutsuList.tsx
// Lists all jutsu grouped by element with links to the jutsu editor.
// Delete buttons appear only on non-canonical jutsu.
// Rows show a badge for stunts that need / unlock the skill or jutsu.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { Link } from "react-router";
import { StuntBadge } from "../../stunts/components/StuntLinks";
import { stuntsForJutsu, useStunts } from "../../stunts/lib/stunts";

interface JutsuEntry {
  id: number;
  name: string;
  element: string;
  type: string;
  isCanonical: boolean;
  isResearched: boolean;
  description?: string;
}

interface JutsuListProps {
  apiBaseUrl?: string;
  refreshKey?: number;
}

const ELEMENT_ORDER = ["None", "Fire", "Water", "Earth", "Wind", "Lightning"];
const ELEMENT_LABELS: Record<string, string> = {
  None: "Non-elemental", Fire: "Fire", Water: "Water",
  Earth: "Earth", Wind: "Wind", Lightning: "Lightning",
};
const ELEMENT_COLOURS: Record<string, string> = {
  None: "#7A786E", Fire: "#C44B2B", Water: "#2B6CB0",
  Earth: "#7B5E32", Wind: "#4A9E7B", Lightning: "#9D6BBB",
};

export default function JutsuList({ apiBaseUrl = "/api", refreshKey = 0 }: JutsuListProps) {
  const { stunts } = useStunts(apiBaseUrl); // for the per-row stunt badges
  const [jutsu, setJutsu] = useState<JutsuEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`${apiBaseUrl}/jutsu`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`Server responded with ${r.status}`);
        return r.json() as Promise<JutsuEntry[]>;
      })
      .then((data) => { if (!cancelled) { setJutsu(data); setLoading(false); } })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load jutsu.");
          setLoading(false);
        }
      });

    return () => { cancelled = true; };
  }, [apiBaseUrl, refreshKey]);

  async function handleDelete(id: number, name: string) {
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
    setDeleting(id);
    setDeleteError(null);
    try {
      const r = await fetch(`${apiBaseUrl}/jutsu/${id}`, { method: "DELETE" });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        throw new Error(body?.message ?? `Server responded with ${r.status}`);
      }
      setJutsu((prev) => prev.filter((j) => j.id !== id));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete jutsu.");
    } finally {
      setDeleting(null);
    }
  }

  const byElement = ELEMENT_ORDER.map((el) => ({
    element: el,
    label: ELEMENT_LABELS[el] ?? el,
    colour: ELEMENT_COLOURS[el] ?? "#7A786E",
    jutsu: jutsu.filter((j) => j.element === el),
  })).filter((g) => g.jutsu.length > 0);

  const unknownElements = jutsu.filter((j) => !ELEMENT_ORDER.includes(j.element));

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div>
          <p style={styles.eyebrow}>Jutsu registry</p>
          <h2 style={styles.title}>All jutsu</h2>
        </div>
        <Link to="/jutsu/new" style={styles.newButton}>+ New jutsu</Link>
      </header>

      {deleteError && <p style={styles.deleteError}>{deleteError}</p>}
      {loading && <p style={styles.statusText}>Loading jutsu registry…</p>}
      {error && <p style={styles.errorText}>{error}</p>}
      {!loading && !error && jutsu.length === 0 && (
        <p style={styles.statusText}>No jutsu in the registry yet.</p>
      )}

      {!loading && !error && (
        <div style={styles.groupList}>
          {[...byElement, ...(unknownElements.length > 0
            ? [{ element: "_other", label: "Other", colour: "#7A786E", jutsu: unknownElements }]
            : [])
          ].map(({ element, label, colour, jutsu: group }) => (
            <section key={element}>
              <h3 style={{ ...styles.groupHeading, color: colour }}>{label}</h3>
              <ul style={styles.list}>
                {group.map((j) => (
                  <li key={j.id} style={styles.row}>
                    {j.isCanonical ? (
                      <span style={{ ...styles.rowLink, cursor: "default", opacity: 0.7 }}>
                        <span style={styles.rowName}>
                          {j.name}
                          <span style={styles.canonicalTag}>canonical</span>
                          {j.isResearched && <span style={styles.researchedTag}>researched</span>}
                          <StuntBadge links={stuntsForJutsu(j.id, j.element, stunts)} />
                        </span>
                        <span style={styles.rowMeta}>{j.type}</span>
                      </span>
                    ) : (
                      <Link to={`/jutsu/${j.id}`} style={styles.rowLink}>
                        <span style={styles.rowName}>
                          {j.name}
                          {j.isResearched && <span style={styles.researchedTag}>researched</span>}
                          <StuntBadge links={stuntsForJutsu(j.id, j.element, stunts)} />
                        </span>
                        <span style={styles.rowMeta}>{j.type}</span>
                      </Link>
                    )}
                    {!j.isCanonical && (
                      <button
                        style={{
                          ...styles.deleteButton,
                          opacity: deleting === j.id ? 0.5 : 1,
                        }}
                        onClick={() => handleDelete(j.id, j.name)}
                        disabled={deleting === j.id}
                        aria-label={`Delete ${j.name}`}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: { maxWidth: "720px", margin: "0 auto" },
  header: {
    display: "flex", justifyContent: "space-between", alignItems: "flex-end",
    borderBottom: "2px solid #B08D57", paddingBottom: "1rem", marginBottom: "1.5rem",
  },
  eyebrow: {
    fontFamily: "'Barlow Condensed', sans-serif", fontSize: "13px",
    letterSpacing: "0.08em", textTransform: "uppercase", color: "#B08D57", margin: "0 0 0.25rem",
  },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "28px", margin: 0, color: "#E8E3D3" },
  newButton: {
    background: "#5C7A6E", color: "#E8E3D3", border: "none", borderRadius: "4px",
    padding: "0.6rem 1.1rem", fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px", letterSpacing: "0.03em", textDecoration: "none",
  },
  statusText: { color: "#8C8A7E", fontSize: "14px" },
  errorText: { color: "#D4564E", fontSize: "14px" },
  deleteError: {
    color: "#D4564E", fontSize: "13px",
    padding: "0.5rem 0.75rem", border: "1px solid #5A2420",
    borderRadius: "4px", background: "#241A19", marginBottom: "1rem",
  },
  groupList: { display: "flex", flexDirection: "column", gap: "1.5rem" },
  groupHeading: {
    fontFamily: "'Barlow Condensed', sans-serif", fontSize: "13px",
    letterSpacing: "0.08em", textTransform: "uppercase", margin: "0 0 0.5rem",
  },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "2px" },
  row: {
    display: "flex", alignItems: "center",
    border: "1px solid #2A2A30", borderRadius: "4px", background: "#1C1C22",
  },
  rowLink: {
    flex: 1, display: "flex", justifyContent: "space-between", alignItems: "center",
    padding: "0.65rem 1rem", textDecoration: "none", color: "#E8E3D3",
  },
  rowName: {
    display: "flex", alignItems: "center", gap: "0.5rem",
    fontSize: "15px", fontFamily: "'Barlow Condensed', sans-serif",
  },
  rowMeta: { fontSize: "12px", color: "#7A786E", fontFamily: "'IBM Plex Mono', monospace" },
  canonicalTag: {
    fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px",
    color: "#B08D57", border: "1px solid #5A4A2A", borderRadius: "3px", padding: "1px 4px",
  },
  researchedTag: {
    fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px",
    color: "#5C7A6E", border: "1px solid #2A3A34", borderRadius: "3px", padding: "1px 4px",
  },
  deleteButton: {
    background: "transparent", border: "none", color: "#A8332B",
    cursor: "pointer", padding: "0.65rem 0.75rem", fontSize: "13px",
    borderLeft: "1px solid #2A2A30",
  },
};
