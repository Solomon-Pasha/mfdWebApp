// ---------------------------------------------------------------------------
// features/combat/panels/TurnTracker.tsx
// Initiative list pinned to the top-left of the combat board.
//
//   Setup  → preview of the order (Alertness, then Athletics) + Start button
//   Active → fixed order for the session, current actor highlighted,
//            Next turn / End round buttons
//   Ended  → read-only
//
// Rules: initiative is Alertness, ties broken by Athletics, and the order is
// locked once combat starts. Taken-out entities are skipped automatically
// by the server.
// ---------------------------------------------------------------------------

import type { CombatSession } from "../lib/types";

interface TurnTrackerProps {
  session: CombatSession;
  busy: boolean;
  onStart: () => void;
  onAmbush: () => void;
  onNextTurn: () => void;
  onEndRound: () => void;
  onAddCharacter: () => void;
}

interface Row {
  entityId: string;
  name: string;
  score: number;
  isCurrent: boolean;
  hasActed: boolean;
  isTakenOut: boolean;
}

export default function TurnTracker({
  session, busy, onStart, onAmbush, onNextTurn, onEndRound, onAddCharacter,
}: TurnTrackerProps) {
  const { phase, entities } = session;

  // Before combat starts, show the order initiative *would* produce.
  const rows: Row[] = phase === "Setup"
    ? Object.values(entities)
        .slice()
        .sort((a, b) =>
          b.initiativeScore - a.initiativeScore ||
          b.athleticsTiebreak - a.athleticsTiebreak)
        .map(e => ({
          entityId: e.id, name: e.name, score: e.initiativeScore,
          isCurrent: false, hasActed: false, isTakenOut: e.isTakenOut,
        }))
    : session.initiativeOrder.map((entry, i) => {
        const e = entities[entry.entityId];
        return {
          entityId: entry.entityId,
          name: e?.name ?? entry.name,
          score: entry.score,
          isCurrent: phase === "Active" && i === session.currentInitiativeIndex,
          hasActed: e?.hasActedThisRound ?? false,
          isTakenOut: e?.isTakenOut ?? false,
        };
      });

  const current = rows.find(r => r.isCurrent);

  return (
    <div style={t.wrap}>
      <div style={t.header}>
        <span style={t.title}>
          {phase === "Setup" ? "Initiative" : phase === "Active" ? `Round ${session.round}` : "Combat over"}
        </span>
        <button style={t.addBtn} onClick={onAddCharacter} disabled={phase === "Ended"} title="Add a character">
          + Add
        </button>
      </div>

      {phase === "Active" && current && (
        <div style={t.nowActing}>
          <span style={t.nowLabel}>Acting</span>
          <span style={t.nowName}>{current.name}</span>
        </div>
      )}

      {rows.length === 0 ? (
        <p style={t.empty}>No characters yet. Use + Add or right-click a zone.</p>
      ) : (
        <ol style={t.list}>
          {rows.map((r, i) => (
            <li
              key={r.entityId}
              style={{
                ...t.row,
                ...(r.isCurrent ? t.rowCurrent : {}),
                opacity: r.isTakenOut ? 0.4 : r.hasActed && !r.isCurrent ? 0.55 : 1,
              }}
            >
              <span style={t.pos}>{i + 1}</span>
              <span style={{ ...t.name, textDecoration: r.isTakenOut ? "line-through" : "none" }}>
                {r.name}
              </span>
              {r.isTakenOut
                ? <span style={t.outBadge}>out</span>
                : r.hasActed && !r.isCurrent && <span style={t.doneMark} title="Acted this round">✓</span>}
              <span style={t.score} title="Initiative (Alertness)">{r.score}</span>
            </li>
          ))}
        </ol>
      )}

      <div style={t.actions}>
        {phase === "Setup" && (
          <button
            style={{ ...t.primary, ...(busy || rows.length === 0 ? t.disabled : {}) }}
            onClick={onStart}
            disabled={busy || rows.length === 0}
          >
            Start combat
          </button>
        )}
        {phase === "Setup" && (
          <button
            style={{ ...t.secondary, ...(busy || rows.length === 0 ? t.disabled : {}) }}
            onClick={onAmbush}
            disabled={busy || rows.length === 0}
          >
            Start with an ambush…
          </button>
        )}
        {phase === "Active" && (
          <>
            <button style={{ ...t.primary, ...(busy ? t.disabled : {}) }} onClick={onNextTurn} disabled={busy}>
              Next turn →
            </button>
            <button style={{ ...t.secondary, ...(busy ? t.disabled : {}) }} onClick={onEndRound} disabled={busy}>
              End round
            </button>
          </>
        )}
      </div>
      {phase === "Setup" && rows.length > 0 && (
        <p style={t.hint}>Order locks when combat starts.</p>
      )}
    </div>
  );
}

const t: Record<string, React.CSSProperties> = {
  wrap: {
    position: "absolute",
    top: "1rem",
    left: "1rem",
    width: "220px",
    maxHeight: "calc(100% - 2rem)",
    overflowY: "auto",
    background: "rgba(28, 28, 34, 0.94)",
    border: "1px solid #3A3A40",
    borderRadius: "6px",
    padding: "0.65rem",
    zIndex: 50,
    fontFamily: "'IBM Plex Sans', sans-serif",
    boxShadow: "0 6px 18px rgba(0,0,0,0.45)",
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "17px", color: "#E8E3D3" },
  addBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#B08D57",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "1px 8px",
    cursor: "pointer",
  },
  nowActing: {
    display: "flex",
    flexDirection: "column",
    padding: "0.4rem 0.5rem",
    border: "1px solid #5A4A2A",
    borderRadius: "4px",
    background: "#2A2415",
  },
  nowLabel: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#B08D57",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
  },
  nowName: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "18px", color: "#E8C27A" },
  empty: { fontSize: "12px", color: "#5C5A50", margin: 0, lineHeight: 1.4 },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "2px" },
  row: {
    display: "flex",
    alignItems: "center",
    gap: "0.4rem",
    padding: "4px 6px",
    borderRadius: "3px",
    border: "1px solid transparent",
  },
  rowCurrent: { background: "#2A2415", border: "1px solid #B08D57" },
  pos: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px", color: "#5C5A50", width: "14px" },
  name: {
    flex: 1,
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "15px",
    color: "#E8E3D3",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  score: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "11px", color: "#8C8A7E" },
  doneMark: { fontSize: "11px", color: "#5C7A6E" },
  outBadge: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#D94A4A",
    border: "1px solid #5A2420",
    borderRadius: "3px",
    padding: "0 4px",
  },
  actions: { display: "flex", gap: "0.4rem" },
  primary: {
    flex: 1,
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.45rem 0.5rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    cursor: "pointer",
  },
  secondary: {
    background: "transparent",
    color: "#8C8A7E",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    padding: "0.45rem 0.6rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    cursor: "pointer",
  },
  disabled: { opacity: 0.45, cursor: "default" },
  hint: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "9px", color: "#4A4840", margin: 0 },
};
