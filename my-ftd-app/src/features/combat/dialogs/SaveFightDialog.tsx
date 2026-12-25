// ---------------------------------------------------------------------------
// features/combat/dialogs/SaveFightDialog.tsx
// The panel behind "Save to character sheets" on the summary page. It says
// what the save writes. For a fight with meaningful stakes it takes the
// winners (not for sparring, rules.md "Fate Points from Conflicts") and
// previews the Fate Points each player character earns. The server makes the
// real award, from the same numbers (CombatController.Results.cs).
// ---------------------------------------------------------------------------

import { useState, type CSSProperties } from "react";
import type { CombatSummary } from "../lib/types";
import { fateAward, fateAwardText } from "../lib/fatePoints";
import DialogFrame from "./DialogFrame";

/** Body of POST /api/combat/{id}/commit. Winners only go with meaningful stakes. */
export interface SaveBody {
  meaningfulStakes: boolean;
  winnerIds?: string[];
}

interface SaveFightDialogProps {
  summary: CombatSummary;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (body: SaveBody) => void;
}

export default function SaveFightDialog({ summary, busy, error, onCancel, onSave }: SaveFightDialogProps) {
  const [stakes, setStakes] = useState(false);
  const [allowTakenOut, setAllowTakenOut] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const players = summary.combatants.filter((c) => !c.isNpc);
  const hasNpcs = summary.combatants.some((c) => c.isNpc);
  const unresolved = summary.combatants.filter((c) => c.pendingStress > 0).map((c) => c.name);

  // A Taken Out unit is no winner unless the GM says so. A pick that gets
  // hidden by that is dropped here too, so the preview and the save agree.
  const winners = players.filter((c) => picked.has(c.id) && (allowTakenOut || !c.isTakenOut)).map((c) => c.id);

  function togglePick(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function save() {
    onSave(stakes ? { meaningfulStakes: true, winnerIds: winners } : { meaningfulStakes: false });
  }

  return (
    <DialogFrame title="Save to character sheets" label="Save to character sheets" onClose={onCancel} width="560px">
      <div style={st.body}>
        <p style={st.text}>
          Stress and consequences are added to the sheets; chakra and fate points are replaced
          {stakes ? ", plus any Fate Points earned below" : ""}. NPCs are skipped.
          This can only be done once.
        </p>
        {unresolved.length > 0 && (
          <p style={st.warn}>Stress still waiting on consequences won&apos;t be saved: {unresolved.join(", ")}.</p>
        )}

        <label style={st.checkRow}>
          <input type="checkbox" checked={stakes} onChange={(e) => setStakes(e.target.checked)} disabled={busy} />
          <span>This fight had meaningful stakes</span>
        </label>
        {!stakes && (
          <p style={st.muted}>Sparring or a friendly bout earns no Fate Points. Tick this for a fight that mattered.</p>
        )}

        {stakes && (
          <>
            <p style={st.muted}>
              Each character gets 1 Fate Point per Consequence taken in this fight; a winner gets 1 more.
              Mark the winners below; the server never guesses them.
            </p>
            <label style={st.checkRow}>
              <input type="checkbox" checked={allowTakenOut} onChange={(e) => setAllowTakenOut(e.target.checked)} disabled={busy} />
              <span>Taken-out units can win</span>
            </label>

            {players.length === 0 ? (
              <p style={st.muted}>No player characters took part.</p>
            ) : (
              <div style={st.list}>
                {players.map((c) => {
                  const isWinner = winners.includes(c.id);
                  const cantWin = c.isTakenOut && !allowTakenOut;
                  const award = fateAward(c.consequences, isWinner);
                  const why = fateAwardText(award);
                  return (
                    <div key={c.id} style={st.row}>
                      <label style={st.winRow}>
                        <input
                          type="checkbox"
                          checked={isWinner}
                          disabled={busy || cantWin}
                          onChange={() => togglePick(c.id)}
                          aria-label={`${c.name} won`}
                        />
                        <span>won</span>
                      </label>
                      <span style={st.name}>
                        {c.name}
                        {c.isTakenOut && <span style={st.out}> · taken out</span>}
                      </span>
                      <span style={st.preview}>
                        {c.fatePoints} → {c.fatePoints + award.points} FP
                        <span style={st.why}>{why ? ` (${why})` : " (nothing earned)"}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {hasNpcs && <p style={st.muted}>NPCs are skipped and earn nothing.</p>}
        {error && <p style={st.error}>{error}</p>}

        <div style={st.actions}>
          <button style={st.ghostBtn} onClick={onCancel} disabled={busy}>Cancel</button>
          <button style={st.primaryBtn} onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </DialogFrame>
  );
}

const st: Record<string, CSSProperties> = {
  body: { display: "flex", flexDirection: "column", gap: "0.75rem", fontFamily: "'IBM Plex Sans', sans-serif", color: "#E8E3D3" },
  text: { fontSize: "14px", margin: 0, lineHeight: 1.5 },
  warn: { fontSize: "13px", color: "#D9A441", margin: 0 },
  error: { fontSize: "13px", color: "#D4564E", margin: 0 },
  muted: { fontSize: "13px", color: "#8C8A7E", margin: 0 },
  checkRow: { display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "14px", cursor: "pointer" },
  list: { display: "flex", flexDirection: "column", gap: "0.4rem", borderTop: "1px solid #2A2A30", paddingTop: "0.6rem" },
  row: { display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: "0.75rem", fontSize: "14px" },
  winRow: { display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "12px", color: "#A8A595", cursor: "pointer" },
  name: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "16px" },
  out: { fontSize: "12px", color: "#D4564E" },
  preview: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "13px", textAlign: "right" },
  why: { color: "#8C8A7E", fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "12px" },
  actions: { display: "flex", justifyContent: "flex-end", gap: "0.6rem", marginTop: "0.5rem" },
  ghostBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    padding: "0.35rem 0.9rem",
    cursor: "pointer",
  },
  primaryBtn: {
    background: "#B08D57",
    border: "none",
    borderRadius: "4px",
    color: "#15151A",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    padding: "0.35rem 0.9rem",
    cursor: "pointer",
  },
};
