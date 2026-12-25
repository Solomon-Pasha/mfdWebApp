// ---------------------------------------------------------------------------
// CharacterList.tsx
// Base screen: fetches GET /api/characters and renders each as a row
// linking to its edit screen, plus a button to create a new character.
// Everyone's characters are listed, but only sheets the player may open
// (canOpen: owner, shared with them, or admin) are links. The server
// enforces it (Middleware/CharacterAccessFilter.cs).
// A sheet checked out on a branch other than main (version history) shows
// the branch name, since that branch is what combat uses.
// Header and status lines come from the shared registry list. A search box
// filters by name (and NPC), see shared/registry/search.ts.
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react";
import { Link } from "react-router";
import { RegistryHeader, rs } from "../../../shared/registry/RegistryList";
import SearchBox from "../../../shared/registry/SearchBox";
import { filterBySearch } from "../../../shared/registry/search";
import { useApi } from "../../../shared/useApi";

interface CharacterSummary {
  id: string;
  ownerId: string;
  name: string;
  isNpc: boolean;
  updatedAt: string;
  activeBranch?: string;
  canOpen: boolean;
}

interface CharacterListProps {
  apiBaseUrl?: string;
}

export default function CharacterList({ apiBaseUrl = "/api" }: CharacterListProps) {
  const { data: characters, loading, error } = useApi<CharacterSummary[]>(`${apiBaseUrl}/characters`, []);
  const [query, setQuery] = useState("");
  const shown = useMemo(
    () => filterBySearch(characters, query, (c) => [c.name, c.isNpc ? "NPC" : null]),
    [characters, query],
  );
  const trimmed = query.trim();

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <RegistryHeader eyebrow="Archive" title="Character dossiers" newLabel="+ New character"
          newTo="/characters/new" titleAs="h1" marginBottom="1rem" />

        <SearchBox value={query} onChange={setQuery} label="Search characters"
          placeholder="Search characters by name or NPC…" />

        {loading && <p style={rs.statusText}>Pulling the archive…</p>}
        {error && <p style={rs.errorText}>{error}</p>}

        {!loading && !error && characters.length === 0 && (
          <p style={rs.statusText}>No dossiers on file yet.</p>
        )}

        {!loading && !error && characters.length > 0 && shown.length === 0 && (
          <p style={rs.statusText}>Nothing matches "{trimmed}".</p>
        )}

        {!loading && !error && shown.length > 0 && (
          <ul style={styles.list}>
            {shown.map((c) => {
              const row = (
                <>
                  <span style={styles.rowName}>{c.name}</span>
                  <span style={rs.rowMeta}>
                    {c.isNpc ? "NPC" : "PC"} · updated{" "}
                    {new Date(c.updatedAt).toLocaleDateString()}
                    {c.activeBranch && c.activeBranch !== "main" && ` · branch ${c.activeBranch}`}
                    {!c.canOpen && " · not shared with you"}
                  </span>
                </>
              );
              return (
                <li key={c.id} style={rs.row}>
                  {c.canOpen
                    ? <Link to={`/characters/${c.id}`} style={styles.rowLink}>{row}</Link>
                    : <div style={{ ...styles.rowLink, opacity: 0.55 }}>{row}</div>}
                </li>
              );
            })}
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
  container: { maxWidth: "720px", margin: "0 auto" },
  list: { ...rs.list, gap: "0.5rem" },
  rowLink: { ...rs.rowLink, padding: "0.85rem 1rem" },
  rowName: { fontSize: "16px", fontFamily: "'Barlow Condensed', sans-serif" },
};
