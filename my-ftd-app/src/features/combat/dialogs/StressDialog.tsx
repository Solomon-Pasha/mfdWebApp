// ---------------------------------------------------------------------------
// features/combat/dialogs/StressDialog.tsx
// Resolves stress that overflowed a track (rules: Assigning Damage,
// Consequences and Injury).
//
// Take Consequences to bring the stress down until it fits — Mild −2,
// Moderate −3, Severe −4, one of each per track while it heals — or choose
// to be Taken Out. Whoever caused the stress gets a free tag on each new
// Consequence. The server checks the result fits before applying anything.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import type { CombatEntity, PendingStress, Severity } from "../lib/types";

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
  const used = new Set(entity.consequences.filter(c => c.track === pending.track).map(c => c.severity));

  const [picked, setPicked] = useState<Record<Severity, boolean>>({ Mild: false, Moderate: false, Severe: false });
  const [text, setText] = useState<Record<Severity, string>>({ Mild: "", Moderate: "", Severe: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const reduce = SEVERITIES.filter(x => picked[x.sev]).reduce((n, x) => n + x.reduce, 0);
  const remaining = Math.max(0, pending.amount - reduce);
  const ok = fits(track.filled, remaining);
  const namesOk = SEVERITIES.every(x => !picked[x.sev] || text[x.sev].trim() !== "");

  async function submit(takeOut: boolean) {
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        pendingId: pending.id,
        takeOut,
        consequences: takeOut ? [] : SEVERITIES
          .filter(x => picked[x.sev])
          .map(x => ({ severity: x.sev, text: text[x.sev].trim() })),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't apply that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={d.backdrop} onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={d.dialog} role="dialog" aria-label="Resolve stress">
        <div style={d.header}>
          <span style={d.title}>{entity.name}: {pending.amount} {pending.track.toLowerCase()} stress</span>
          <button style={d.close} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div style={d.boxes} aria-label="Stress track">
          {track.filled.map((f, i) => (
            <span key={i} style={{ ...d.box, ...(f ? d.boxFilled : {}) }}>{i + 1}</span>
          ))}
        </div>
        <p style={d.muted}>
          That's more than the {track.boxCount}-box track can take. Take consequences until the rest fits,
          or be Taken Out.
        </p>

        {SEVERITIES.map(x => {
          const taken = used.has(x.sev);
          return (
            <div key={x.sev} style={{ ...d.sevRow, opacity: taken ? 0.4 : 1 }}>
              <label style={d.inline}>
                <input
                  type="checkbox" disabled={taken} checked={picked[x.sev]}
                  onChange={e => setPicked(p => ({ ...p, [x.sev]: e.target.checked }))}
                />
                <span style={d.sevName}>{x.sev}</span>
                <span style={d.muted}>−{x.reduce}{taken ? " · slot in use" : ""}</span>
              </label>
              {picked[x.sev] && (
                <input
                  style={d.input} placeholder={`e.g. "${x.example}"`} value={text[x.sev]} autoFocus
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
      </div>
    </div>
  );
}

const mono = "'IBM Plex Mono', monospace";
const cond = "'Barlow Condensed', sans-serif";

const d: Record<string, React.CSSProperties> = {
  backdrop: {
    position: "fixed", inset: 0, background: "rgba(10, 10, 12, 0.45)", zIndex: 310,
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  dialog: {
    width: "340px", maxWidth: "calc(100vw - 32px)", display: "flex", flexDirection: "column", gap: "0.5rem",
    background: "#1C1C22", border: "1px solid #5A2420", borderRadius: "6px", padding: "0.9rem",
    boxShadow: "0 12px 32px rgba(0,0,0,0.6)", fontFamily: "'IBM Plex Sans', sans-serif", color: "#E8E3D3",
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" },
  title: { fontFamily: cond, fontSize: "18px", color: "#D94A4A" },
  close: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px", color: "#8C8A7E",
    cursor: "pointer", fontSize: "12px", padding: "2px 5px",
  },
  boxes: { display: "flex", gap: "4px" },
  box: {
    width: "22px", height: "22px", display: "flex", alignItems: "center", justifyContent: "center",
    border: "1px solid #3A3A40", borderRadius: "3px", fontFamily: mono, fontSize: "10px", color: "#5C5A50",
  },
  boxFilled: { background: "#5A2420", color: "#E8E3D3", borderColor: "#D94A4A" },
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
