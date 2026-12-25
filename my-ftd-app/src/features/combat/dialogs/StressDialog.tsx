// ---------------------------------------------------------------------------
// features/combat/dialogs/StressDialog.tsx
// Resolves stress that overflowed a track (rules: Assigning Damage,
// Consequences and Injury).
//
// Take Consequences to bring the stress down until it fits — Mild −2,
// Moderate −3, Severe −4 — or choose to be Taken Out. Mild can be taken up
// to the track's Mild slots (one row per slot; more than one at key skill
// 60+); Moderate and Severe are one each per track while it heals. Whoever
// caused the stress gets a free tag on each new Consequence. The server
// checks the result fits before applying anything.
// ---------------------------------------------------------------------------

import { errorText } from "../../../shared/api";
import { useState } from "react";
import type { CombatEntity, PendingStress, Severity } from "../lib/types";
import { mildRowStates } from "../lib/stressSlots";
import DialogFrame from "./DialogFrame";

const SEVERITIES: { sev: Severity; reduce: number; example: string }[] = [
  { sev: "Mild",     reduce: 2, example: "Black Eye" },
  { sev: "Moderate", reduce: 3, example: "Twisted Ankle" },
  { sev: "Severe",   reduce: 4, example: "Broken Arm" },
];

export interface AbsorbBody {
  pendingId: string;
  consequences: { severity: Severity; text: string }[];
  takeOut: boolean;
}

interface StressDialogProps {
  entity: CombatEntity;
  pending: PendingStress;
  onSubmit: (body: AbsorbBody) => Promise<void>;
  onClose: () => void;
}

/** Mirrors StressTrack.TryAbsorb: would this much stress fit? */
function fits(filled: boolean[], stress: number): boolean {
  if (stress <= 0) return true;
  for (let i = stress - 1; i < filled.length; i++) if (!filled[i]) return true;
  return false;
}

export default function StressDialog({ entity, pending, onSubmit, onClose }: StressDialogProps) {
  const track = pending.track === "Mental" ? entity.mentalStress : entity.physicalStress;
  const used = new Set(
    entity.consequences.filter(c => c.track === pending.track && c.severity !== "Mild").map(c => c.severity),
  );
  const mildSlots = pending.track === "Mental" ? entity.mentalMildSlots : entity.physicalMildSlots;
  const mildUsed = entity.consequences.filter(c => c.track === pending.track && c.severity === "Mild").length;
  // One row per Mild slot; the first `mildUsed` are shown as taken.
  const mildRows = mildRowStates(mildSlots, mildUsed);

  // Moderate and Severe: one row each, as before. Mild: one entry per row.
  const [picked, setPicked] = useState<Record<"Moderate" | "Severe", boolean>>({ Moderate: false, Severe: false });
  const [text, setText] = useState<Record<"Moderate" | "Severe", string>>({ Moderate: "", Severe: "" });
  const [mildPicked, setMildPicked] = useState<boolean[]>(() => mildRows.map(() => false));
  const [mildText, setMildText] = useState<string[]>(() => mildRows.map(() => ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const takenMild = mildRows.map((free, i) => (free && mildPicked[i] ? i : -1)).filter(i => i >= 0);
  const reduce =
    takenMild.length * 2 +
    SEVERITIES.filter(x => x.sev !== "Mild" && picked[x.sev]).reduce((n, x) => n + x.reduce, 0);
  const remaining = Math.max(0, pending.amount - reduce);
  const ok = fits(track.filled, remaining);
  const namesOk =
    takenMild.every(i => mildText[i].trim() !== "") &&
    SEVERITIES.every(x => x.sev === "Mild" || !picked[x.sev] || text[x.sev].trim() !== "");

  async function submit(takeOut: boolean) {
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        pendingId: pending.id,
        takeOut,
        consequences: takeOut ? [] : [
          ...takenMild.map(i => ({ severity: "Mild" as Severity, text: mildText[i].trim() })),
          ...SEVERITIES
            .filter(x => x.sev !== "Mild" && picked[x.sev as "Moderate" | "Severe"])
            .map(x => ({ severity: x.sev, text: text[x.sev as "Moderate" | "Severe"].trim() })),
        ],
      });
      onClose();
    } catch (err) {
      setError(errorText(err, "Couldn't apply that."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogFrame title={<>{entity.name}: {pending.amount} {pending.track.toLowerCase()} stress</>} label="Resolve stress" onClose={onClose} tone="danger">

      <div style={d.boxes} aria-label="Stress track">
        {track.filled.map((f, i) => (
          <span key={i} style={{ ...d.box, ...(f ? d.boxFilled : {}) }}>{i + 1}</span>
        ))}
      </div>
      <p style={d.muted}>
        That's more than the {track.boxCount}-box track can take. Take consequences until the rest fits,
        or be Taken Out.
      </p>

      {mildRows.map((free, i) => {
        const mild = SEVERITIES[0];
        return (
          <div key={`mild-${i}`} style={{ ...d.sevRow, opacity: free ? 1 : 0.4 }}>
            <label style={d.inline}>
              <input
                type="checkbox" disabled={!free} checked={mildPicked[i]}
                onChange={e => setMildPicked(p => p.map((v, j) => (j === i ? e.target.checked : v)))}
              />
              <span style={d.sevName}>{mild.sev}</span>
              <span style={d.muted}>−{mild.reduce}{free ? "" : " · slot in use"}</span>
            </label>
            {mildPicked[i] && (
              <input
                style={d.input} placeholder={`e.g. "${mild.example}"`} value={mildText[i]} autoFocus
                onChange={e => setMildText(t => t.map((v, j) => (j === i ? e.target.value : v)))}
              />
            )}
          </div>
        );
      })}
      {mildSlots > 1 && (
        <p style={d.muted}>Mild slots on this track: {Math.min(mildUsed, mildSlots)} of {mildSlots} in use.</p>
      )}

      {SEVERITIES.filter(x => x.sev !== "Mild").map(x => {
        const taken = used.has(x.sev);
        return (
          <div key={x.sev} style={{ ...d.sevRow, opacity: taken ? 0.4 : 1 }}>
            <label style={d.inline}>
              <input
                type="checkbox" disabled={taken} checked={picked[x.sev as "Moderate" | "Severe"]}
                onChange={e => setPicked(p => ({ ...p, [x.sev]: e.target.checked }))}
              />
              <span style={d.sevName}>{x.sev}</span>
              <span style={d.muted}>−{x.reduce}{taken ? " · slot in use" : ""}</span>
            </label>
            {picked[x.sev as "Moderate" | "Severe"] && (
              <input
                style={d.input} placeholder={`e.g. "${x.example}"`} value={text[x.sev as "Moderate" | "Severe"]} autoFocus
                onChange={e => setText(t => ({ ...t, [x.sev]: e.target.value }))}
              />
            )}
          </div>
        );
      })}

      <p style={{ ...d.status, color: ok ? "#5CA88A" : "#D9A44A" }}>
        {remaining === 0 ? "All stress absorbed by consequences."
          : ok ? `${remaining} stress left — fits on the track.`
          : `${remaining} stress left — still doesn't fit.`}
      </p>
      {error && <p style={d.error}>{error}</p>}

      <div style={d.footer}>
        <button style={d.takeOut} disabled={busy} onClick={() => submit(true)}>Taken Out</button>
        <button
          style={{ ...d.primary, ...(ok && namesOk && !busy ? {} : d.disabled) }}
          disabled={!ok || !namesOk || busy}
          onClick={() => submit(false)}
        >
          Take consequences
        </button>
      </div>
    </DialogFrame>
  );
}

const mono = "'IBM Plex Mono', monospace";
const cond = "'Barlow Condensed', sans-serif";

const d: Record<string, React.CSSProperties> = {
  boxes: { display: "flex", gap: "4px" },
  box: {
    width: "22px", height: "22px", display: "flex", alignItems: "center", justifyContent: "center",
    border: "1px solid #3A3A40", borderRadius: "3px", fontFamily: mono, fontSize: "10px", color: "#5C5A50",
  },
  boxFilled: { background: "#5A2420", color: "#E8E3D3", border: "1px solid #D94A4A" },
  sevRow: { display: "flex", flexDirection: "column", gap: "3px" },
  inline: { display: "flex", alignItems: "center", gap: "0.4rem" },
  sevName: { fontFamily: cond, fontSize: "15px" },
  input: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3",
    fontSize: "13px", padding: "0.3rem 0.45rem",
  },
  muted: { fontFamily: mono, fontSize: "10px", color: "#5C5A50", margin: 0 },
  status: { fontFamily: mono, fontSize: "11px", margin: 0 },
  error: { fontSize: "12px", color: "#D4564E", margin: 0 },
  footer: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" },
  takeOut: {
    background: "transparent", color: "#D94A4A", border: "1px solid #5A2420", borderRadius: "4px",
    padding: "0.45rem 0.8rem", fontFamily: cond, fontSize: "14px", cursor: "pointer",
  },
  primary: {
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px",
    padding: "0.45rem 1rem", fontFamily: cond, fontSize: "15px", cursor: "pointer",
  },
  disabled: { opacity: 0.45, cursor: "default" },
};
