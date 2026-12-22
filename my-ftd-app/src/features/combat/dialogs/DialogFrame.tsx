// ---------------------------------------------------------------------------
// DialogFrame.tsx
// The frame every combat dialog shares: dimmed backdrop (click outside or
// Escape closes), title bar with ✕, and a scrolling column for the body.
// Also the Effect picker the jutsu dialogs share (Attack, Area attack,
// Cast): Effect level → CP (and range, for jutsu whose range scales), plus
// whether the user has the chakra (rules: Jutsu Design System — the caster
// picks the Effect and pays its CP).
// ---------------------------------------------------------------------------

import { useEffect, type CSSProperties, type ReactNode } from "react";
import { cpAt, effectLevels, rangeAt, rangeText } from "../lib/abilities";
import type { AbilityProfile } from "../lib/types";

interface DialogFrameProps {
  title: ReactNode;
  /** Accessible name. */
  label: string;
  onClose: () => void;
  width?: string;
  /** "danger": red border and title, drawn above other dialogs (stress). */
  tone?: "danger";
  children: ReactNode;
}

export default function DialogFrame({ title, label, onClose, width, tone, children }: DialogFrameProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const danger = tone === "danger";
  return (
    <div style={{ ...d.backdrop, zIndex: danger ? 310 : 300 }}
      onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ ...d.dialog, ...(width ? { width } : {}), ...(danger ? { borderColor: "#5A2420" } : {}) }}
        role="dialog" aria-label={label}>
        <div style={d.header}>
          <span style={{ ...d.title, ...(danger ? { color: "#D94A4A" } : {}) }}>{title}</span>
          <button style={d.close} onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Effect level picker for a jutsu, with its CP cost and the user's chakra. */
export function EffectPicker({ profile: p, effect, onChange, source, who, cost }: {
  profile: AbilityProfile;
  effect: number;
  onChange: (effect: number) => void;
  /** Elemental source used (cheaper CP — see AdvOptions). */
  source: boolean;
  who: { name: string; chakraCurrent: number };
  /** CP actually due, when it isn't the table's (a persistent jutsu already up costs 0). */
  cost?: number;
}) {
  const ok = (cost ?? cpAt(p, effect, source)) <= who.chakraCurrent;
  return (
    <label style={d.label}>
      Effect
      <select style={d.select} value={effect} disabled={!!p.adv?.staticEffect}
        onChange={e => onChange(parseInt(e.target.value))}>
        {effectLevels(p).map(lv => (
          <option key={lv} value={lv}>
            {lv} — {cpAt(p, lv, source)} CP{p.rangeByEffect?.length ? ` · ${rangeText(rangeAt(p, lv))}` : ""}
          </option>
        ))}
      </select>
      <span style={{ ...d.muted, color: ok ? undefined : "#D94A4A" }}>
        {who.name} has {who.chakraCurrent} CP{ok ? "" : " — not enough"}
      </span>
    </label>
  );
}

const mono = "'IBM Plex Mono', monospace";
const cond = "'Barlow Condensed', sans-serif";

/** Styles shared by the combat dialogs (frame, labels, rolls, buttons). */
export const dialogStyles: Record<string, CSSProperties> = {
  backdrop: {
    position: "fixed", inset: 0, background: "rgba(10, 10, 12, 0.45)", zIndex: 300,
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  dialog: {
    width: "380px", maxWidth: "calc(100vw - 32px)", maxHeight: "86vh", overflowY: "auto",
    display: "flex", flexDirection: "column", gap: "0.55rem",
    background: "#1C1C22", border: "1px solid #3A3A40", borderRadius: "6px", padding: "0.9rem",
    boxShadow: "0 12px 32px rgba(0,0,0,0.6)", fontFamily: "'IBM Plex Sans', sans-serif", color: "#E8E3D3",
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" },
  title: { fontFamily: cond, fontSize: "19px" },
  close: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px", color: "#8C8A7E",
    cursor: "pointer", fontSize: "12px", padding: "2px 5px",
  },
  abilityLine: { display: "flex", flexDirection: "column" },
  abilityName: { fontFamily: cond, fontSize: "16px", color: "#D9774A" },
  buffLine: { fontFamily: mono, fontSize: "11px", color: "#5CA88A" },
  check: { fontFamily: mono, fontSize: "11px" },
  label: { display: "flex", flexDirection: "column", gap: "0.25rem", fontFamily: cond, fontSize: "13px", color: "#8C8A7E" },
  small: { display: "flex", flexDirection: "column", gap: "0.2rem", fontFamily: cond, fontSize: "12px", color: "#8C8A7E" },
  grid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.4rem" },
  select: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3",
    fontSize: "13px", padding: "0.35rem 0.45rem",
  },
  input: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3",
    fontSize: "13px", padding: "0.3rem 0.45rem", minWidth: 0,
  },
  inline: { display: "flex", alignItems: "center", gap: "0.35rem" },
  muted: { fontFamily: mono, fontSize: "10px", color: "#5C5A50" },
  warn: { fontSize: "12px", color: "#D9A44A" },
  error: { fontSize: "12px", color: "#D4564E", margin: 0 },
  result: {
    display: "flex", flexDirection: "column", gap: "4px", padding: "8px",
    border: "1px solid #3A3A40", borderRadius: "4px", background: "#18181D",
  },
  rollLine: { display: "flex", alignItems: "baseline", gap: "0.5rem", fontFamily: mono, fontSize: "11px", color: "#B8B3A3" },
  rollWho: { fontFamily: cond, fontSize: "14px", color: "#E8E3D3", minWidth: "70px" },
  invokeLine: { fontFamily: mono, fontSize: "10px", color: "#B08D57", paddingLeft: "78px" },
  rollTotal: { marginLeft: "auto", fontSize: "14px", color: "#E8E3D3" },
  outcome: { fontFamily: cond, fontSize: "17px" },
  summary: { fontSize: "13px", margin: 0, color: "#E8E3D3" },
  footer: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" },
  primary: {
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px",
    padding: "0.5rem 1.1rem", fontFamily: cond, fontSize: "15px", cursor: "pointer", marginLeft: "auto",
  },
  secondary: {
    background: "transparent", color: "#D94A4A", border: "1px solid #5A2420", borderRadius: "4px",
    padding: "0.35rem 0.6rem", fontFamily: cond, fontSize: "14px", cursor: "pointer", alignSelf: "flex-start",
  },
  disabled: { opacity: 0.45, cursor: "default" },
};

const d = dialogStyles;
