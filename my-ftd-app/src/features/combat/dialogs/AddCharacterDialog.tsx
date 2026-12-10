// ---------------------------------------------------------------------------
// features/combat/dialogs/AddCharacterDialog.tsx
// Picks a saved character and a zone, then adds it to the combat.
//
// The list comes from GET /api/characters. Stats (initiative, stress boxes,
// chakra, fate points, aspects) are read from the sheet server-side by
// POST /api/combat/{id}/entities/from-character, so nothing here needs the
// full character data.
//
//   Player characters: may only appear once per combat.
//   NPCs:              may be added repeatedly ("Bandit", "Bandit 2", …).
//   Zones:             full zones (16 units) are shown but can't be chosen.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import {
  MAX_ENTITIES_PER_ZONE,
  type CharacterSummary, type CombatEntity, type CombatZone,
} from "../lib/types";

interface AddCharacterDialogProps {
  zones: CombatZone[];
  entities: Record<string, CombatEntity>;
  defaultZoneId: string | null;
  onAdd: (characterId: string, zoneId: string) => Promise<void>;
  onClose: () => void;
}

export default function AddCharacterDialog({
  zones, entities, defaultZoneId, onAdd, onClose,
}: AddCharacterDialogProps) {
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [loading, setLoading]       = useState(true);
  const [loadError, setLoadError]   = useState<string | null>(null);
  const [query, setQuery]           = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoneId, setZoneId]         = useState<string>(defaultZoneId ?? zones[0]?.id ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError]           = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/characters", { credentials: "include" })
      .then(async r => {
        if (!r.ok) throw new Error(`Couldn't load characters (${r.status})`);
        return r.json() as Promise<CharacterSummary[]>;
      })
      .then(data => { if (!cancelled) { setCharacters(data); setLoading(false); } })
      .catch(err => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Couldn't load characters.");
          setLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, []);

  // Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // How many times each character already appears in this combat
  const inCombat = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of Object.values(entities))
      if (e.characterId) counts[e.characterId] = (counts[e.characterId] ?? 0) + 1;
    return counts;
  }, [entities]);

  const filtered = characters.filter(c =>
    c.name.toLowerCase().includes(query.trim().toLowerCase()));

  const selected   = characters.find(c => c.id === selectedId) ?? null;
  const targetZone = zones.find(z => z.id === zoneId) ?? null;
  const zoneFull   = !!targetZone && targetZone.entityIds.length >= MAX_ENTITIES_PER_ZONE;
  const canAdd     = !!selected && !!targetZone && !zoneFull && !submitting;

  async function handleAdd() {
    if (!selected || !targetZone) return;
    if (zoneFull) {
      setError(`${targetZone.label} is full (${MAX_ENTITIES_PER_ZONE}/${MAX_ENTITIES_PER_ZONE}).`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onAdd(selected.id, targetZone.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add character.");
    } finally {
      setSubmitting(false);
    }
  }

  const sortedZones = [...zones].sort((a, b) =>
    a.position.y - b.position.y || a.position.x - b.position.x);

  return (
    <div style={d.backdrop} onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={d.dialog} role="dialog" aria-label="Add character to combat">
        <div style={d.header}>
          <span style={d.title}>Add character</span>
          <button style={d.close} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <input
          style={d.search}
          placeholder="Search characters…"
          value={query}
          onChange={e => setQuery(e.target.value)}
          autoFocus
        />

        <div style={d.list}>
          {loading && <p style={d.muted}>Loading characters…</p>}
          {loadError && <p style={d.error}>{loadError}</p>}
          {!loading && !loadError && filtered.length === 0 && (
            <p style={d.muted}>{characters.length === 0 ? "No characters exist yet." : "No matches."}</p>
          )}
          {filtered.map(c => {
            const count     = inCombat[c.id] ?? 0;
            const blocked   = !c.isNpc && count > 0;   // PCs only once
            const isChosen  = c.id === selectedId;
            return (
              <button
                key={c.id}
                style={{
                  ...d.row,
                  ...(isChosen ? d.rowChosen : {}),
                  opacity: blocked ? 0.4 : 1,
                  cursor: blocked ? "not-allowed" : "pointer",
                }}
                onClick={() => !blocked && setSelectedId(c.id)}
                disabled={blocked}
                title={blocked ? `${c.name} is already in this combat` : undefined}
              >
                <span style={d.rowName}>{c.name}</span>
                <span style={{ ...d.badge, ...(c.isNpc ? d.badgeNpc : d.badgePc) }}>
                  {c.isNpc ? "NPC" : "PC"}
                </span>
                {count > 0 && (
                  <span style={d.count}>{c.isNpc ? `×${count} in combat` : "in combat"}</span>
                )}
              </button>
            );
          })}
        </div>

        <label style={d.label}>
          Place in
          <select style={d.select} value={zoneId} onChange={e => setZoneId(e.target.value)}>
            {sortedZones.map(z => {
              const n = z.entityIds.length;
              const full = n >= MAX_ENTITIES_PER_ZONE;
              return (
                <option key={z.id} value={z.id} disabled={full}>
                  {z.label} — {n}/{MAX_ENTITIES_PER_ZONE}{full ? " (full)" : ""}
                </option>
              );
            })}
          </select>
        </label>

        {zoneFull && (
          <p style={d.warn}>
            ⚠ {targetZone!.label} already holds {MAX_ENTITIES_PER_ZONE} units. Choose another zone.
          </p>
        )}
        {error && <p style={d.error}>{error}</p>}

        <div style={d.footer}>
          <span style={d.muted}>Initiative, stress and chakra are read from the sheet.</span>
          <button
            style={{ ...d.primary, ...(canAdd ? {} : d.disabled) }}
            onClick={handleAdd}
            disabled={!canAdd}
          >
            {submitting ? "Adding…" : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
}

const d: Record<string, React.CSSProperties> = {
  backdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(10, 10, 12, 0.45)",
    zIndex: 300,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  dialog: {
    width: "360px",
    maxHeight: "80vh",
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "6px",
    padding: "0.9rem",
    boxShadow: "0 12px 32px rgba(0,0,0,0.6)",
    fontFamily: "'IBM Plex Sans', sans-serif",
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "20px", color: "#E8E3D3" },
  close: { background: "transparent", border: "none", color: "#5C5A50", cursor: "pointer", fontSize: "14px" },
  search: {
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontSize: "14px",
    padding: "0.45rem 0.6rem",
    outline: "none",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: "3px",
    overflowY: "auto",
    minHeight: "120px",
    maxHeight: "300px",
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    padding: "0.45rem 0.6rem",
    background: "transparent",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    textAlign: "left",
  },
  rowChosen: { borderColor: "#B08D57", background: "#2A2415" },
  rowName: {
    flex: 1,
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    color: "#E8E3D3",
  },
  badge: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    border: "1px solid",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  badgePc: { color: "#B08D57", borderColor: "#5A4A2A" },
  badgeNpc: { color: "#8C8A7E", borderColor: "#3A3A40" },
  count: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "9px", color: "#5C7A6E" },
  label: {
    display: "flex",
    flexDirection: "column",
    gap: "0.3rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    color: "#8C8A7E",
  },
  select: {
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontSize: "14px",
    padding: "0.4rem 0.5rem",
  },
  footer: { display: "flex", alignItems: "center", gap: "0.75rem", justifyContent: "space-between" },
  primary: {
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.5rem 1.1rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "15px",
    cursor: "pointer",
    flexShrink: 0,
  },
  disabled: { opacity: 0.45, cursor: "default" },
  muted: { fontSize: "11px", color: "#5C5A50", margin: 0 },
  warn: {
    fontSize: "12px",
    color: "#D9A44A",
    margin: 0,
    padding: "0.4rem 0.5rem",
    border: "1px solid #5A4A2A",
    borderRadius: "4px",
    background: "#2A2415",
  },
  error: { fontSize: "12px", color: "#D4564E", margin: 0 },
};
