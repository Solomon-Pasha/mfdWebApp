// ---------------------------------------------------------------------------
// CharacterList.tsx
// Base screen: fetches GET /api/characters and renders each as a row
// linking to its edit screen, plus a button to create a new character.
// No per-player filtering yet — shows every character in the database, per
// the explicit "temporary, add ownership restriction later" scope.
// A sheet checked out on a branch other than main (version history) shows
// the branch name, since that branch is what combat uses.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { Link } from "react-router";

interface CharacterSummary {
  id: string;
  ownerId: string;
  name: string;
  isNpc: boolean;
  updatedAt: string;
  activeBranch?: string;
}

interface CharacterListProps {
  apiBaseUrl?: string;
}

export default function CharacterList({ apiBaseUrl = "/api" }: CharacterListProps) {
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`${apiBaseUrl}/characters`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Server responded with ${response.status}`);
        }
        return response.json();
      })
      .then((data: CharacterSummary[]) => {
        if (!cancelled) setCharacters(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load characters.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl]);

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <header style={styles.header}>
          <div>
            <p style={styles.eyebrow}>Archive</p>
            <h1 style={styles.title}>Character dossiers</h1>
          </div>
          <Link to="/characters/new" style={styles.newButton}>
            + New character
          </Link>
        </header>

        {loading && <p style={styles.statusText}>Pulling the archive…</p>}
        {error && <p style={styles.errorText}>{error}</p>}

        {!loading && !error && characters.length === 0 && (
          <p style={styles.statusText}>No dossiers on file yet.</p>
        )}

        {!loading && !error && characters.length > 0 && (
          <ul style={styles.list}>
            {characters.map((c) => (
              <li key={c.id} style={styles.row}>
                <Link to={`/characters/${c.id}`} style={styles.rowLink}>
                  <span style={styles.rowName}>{c.name}</span>
                  <span style={styles.rowMeta}>
                    {c.isNpc ? "NPC" : "PC"} · updated{" "}
                    {new Date(c.updatedAt).toLocaleDateString()}
                    {c.activeBranch && c.activeBranch !== "main" && ` · branch ${c.activeBranch}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
    padding: "2rem 1.5rem",
  },
  container: {
    maxWidth: "720px",
    margin: "0 auto",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderBottom: "2px solid #B08D57",
    paddingBottom: "1rem",
    marginBottom: "1.5rem",
  },
  eyebrow: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "#B08D57",
    margin: "0 0 0.25rem",
  },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "28px",
    margin: 0,
  },
  newButton: {
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.6rem 1.1rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    letterSpacing: "0.03em",
    textDecoration: "none",
  },
  statusText: {
    color: "#8C8A7E",
    fontSize: "14px",
  },
  errorText: {
    color: "#D4564E",
    fontSize: "14px",
  },
  list: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
  },
  row: {
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    background: "#1C1C22",
  },
  rowLink: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "0.85rem 1rem",
    textDecoration: "none",
    color: "#E8E3D3",
  },
  rowName: {
    fontSize: "16px",
    fontFamily: "'Barlow Condensed', sans-serif",
  },
  rowMeta: {
    fontSize: "12px",
    color: "#7A786E",
    fontFamily: "'IBM Plex Mono', monospace",
  },
};
