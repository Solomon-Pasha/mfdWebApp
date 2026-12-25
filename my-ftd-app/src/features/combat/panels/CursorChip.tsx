// ---------------------------------------------------------------------------
// CursorChip.tsx
// The label that follows the pointer while something is being picked on the
// board: MoveChip (where a unit would go and what it costs; rules: Movement)
// and TargetingChip (what an ability would hit). It is moved directly by
// useCursorChip, without a React render per pointer move.
// ---------------------------------------------------------------------------

import { useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { MoveHover, MoveState, RouteInfo } from "../board/moveMode";
import { itemName, rangeAt, rangeText } from "../lib/abilities";
import type { Splash, Targeting } from "../lib/targeting";
import { MAX_ENTITIES_PER_ZONE } from "../lib/types";

const OFFSET = 16;

export interface ChipAnchor {
  el: RefObject<HTMLDivElement | null>;
  at: RefObject<{ x: number; y: number }>;
  moveTo: (x: number, y: number) => void;
}

export function useCursorChip(): ChipAnchor {
  const el = useRef<HTMLDivElement>(null);
  const at = useRef({ x: 0, y: 0 });
  return {
    el, at,
    moveTo: (x, y) => {
      at.current = { x, y };
      if (!el.current) return;
      el.current.style.left = `${x + OFFSET}px`;
      el.current.style.top  = `${y + OFFSET}px`;
    },
  };
}

function Chip({ anchor, children }: { anchor: ChipAnchor; children: ReactNode }) {
  return (
    <div ref={anchor.el} style={{ ...c.chip, left: anchor.at.current.x + OFFSET, top: anchor.at.current.y + OFFSET }}>
      {children}
    </div>
  );
}

const shifts = (n: number) => `${n} shift${n === 1 ? "" : "s"}`;

export function MoveChip({ anchor, moving, hover, route, gridMode, shiftsLeft }: {
  anchor: ChipAnchor;
  moving: MoveState;
  hover: MoveHover | null;
  route: RouteInfo | null;
  gridMode: boolean;
  /** Null when moving is free (before combat). */
  shiftsLeft: number | null;
}) {
  const budgetOn = shiftsLeft !== null;
  const shown = gridMode && hover && ["valid", "far", "turn"].includes(hover.state) ? route : null;
  return (
    <Chip anchor={anchor}>
      <div style={c.title}>
        <span style={c.icon}>■</span>
        Moving {moving.name}
        {gridMode && <span style={c.badge}>grid</span>}
        {moving.gm ? <span style={c.badge}>GM move</span>
          : budgetOn && <span style={c.badge}>{shiftsLeft} shifts</span>}
      </div>
      <div style={{ ...c.target, color: hoverColour(hover) }}>{hoverText(hover)}</div>
      {hover && hover.state !== "current" && hover.state !== "full" && (
        <div style={{ ...c.detail, color: hover.state === "valid" ? "#8C8A7E" : "#D97A4A" }}>
          {costText(hover, moving, budgetOn)}
        </div>
      )}
      {shown && (
        <div style={c.detail}>
          {shown.count === 0 ? "No grid route"
            : `${shown.steps} step${shown.steps === 1 ? "" : "s"}` +
              (shown.count > 1 ? ` · route ${shown.index + 1} of ${shown.count}` : "")}
        </div>
      )}
      <div style={c.hint}>
        {shown && shown.count > 1
          ? "scroll: change route · ctrl+scroll: zoom"
          : "right-click to place · left-click / Esc to cancel"}
      </div>
      {budgetOn && !moving.gm && <div style={c.hint}>shift + right-click: GM override (no cost)</div>}
    </Chip>
  );
}

function hoverColour(hover: MoveHover | null): string {
  switch (hover?.state) {
    case "valid": return "#E8C27A";
    case "full": return "#D94A4A";
    case "far": case "turn": return "#D97A4A";
    default: return "#5C5A50";
  }
}

function hoverText(hover: MoveHover | null): string {
  if (!hover) return "Choose a zone";
  if (hover.state === "full") return `⚠ ${hover.label} is full`;
  if (hover.state === "current") return `${hover.label} (current)`;
  return `→ ${hover.label} (${hover.count}/${MAX_ENTITIES_PER_ZONE})`;
}

function costText({ state, cost, remaining }: MoveHover, moving: MoveState, budgetOn: boolean): string {
  if (state === "blocked") return "No route — walls in the way";
  if (state === "turn") return `Not ${moving.name}'s turn`;
  if (moving.gm) return "GM move — no cost";
  if (!budgetOn) return `Free placement${cost !== null ? ` (in combat: ${shifts(cost)})` : ""}`;
  if (state === "far") return `Costs ${cost} · only ${remaining} left`;
  return `Costs ${cost} · ${remaining! - cost!} left after`;
}

export function TargetingChip({ anchor, targeting: t, userName, splash }: {
  anchor: ChipAnchor;
  targeting: Targeting;
  userName?: string;
  /** Area targeting: what the hovered spot would catch. */
  splash: Splash | null;
}) {
  const p = t.item.profile;
  return (
    <Chip anchor={anchor}>
      <div style={c.title}>
        <span style={{ ...c.icon, color: "#D9774A" }}>◎</span>
        {actionName(t)}: {itemName(t.item)}
      </div>
      <div style={c.detail}>{userName} · reach: {rangeText(rangeAt(p, p.maxEffect)).toLowerCase()}</div>
      {t.area && splash && (
        <div style={{ ...c.detail, color: splash.ok ? "#E8483A" : "#8A877C" }}>✸ {splash.text}</div>
      )}
      <div style={c.hint}>{targetingHint(t)} · left-click / Esc to cancel</div>
    </Chip>
  );
}

function actionName(t: Targeting): string {
  if (t.castZone) return t.castZone === "move" ? "Move" : "Zone effect";
  if (t.buff) return "Buff";
  if (t.area) return t.maneuver ? "Area maneuver" : "Area attack";
  return t.maneuver ? "Maneuver" : "Attack";
}

function targetingHint(t: Targeting): string {
  if (t.castZone === "move") return "right-click where to go (tinted zones are in reach)";
  if (t.castZone === "zone") return "right-click the zone";
  if (!t.area) return "right-click a target";
  switch (t.item.profile.area?.mode) {
    case "zone": return "right-click a zone (or a unit in it)";
    case "zones": return "right-click the first zone — pick the rest in the dialog";
    case "melee": return "right-click the main target";
    default: return "right-click a target — pick the rest in the dialog";
  }
}

const c: Record<string, CSSProperties> = {
  chip: {
    position: "fixed",
    pointerEvents: "none",          // never intercept clicks meant for the canvas
    zIndex: 200,
    background: "rgba(28, 28, 34, 0.94)",
    border: "1px solid #B08D57",
    borderRadius: "4px",
    padding: "6px 9px",
    boxShadow: "0 4px 14px rgba(0,0,0,0.5)",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    whiteSpace: "nowrap",
  },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    color: "#E8E3D3",
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  icon: { color: "#A8332B", fontSize: "10px" },
  badge: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#E8C27A",
    border: "1px solid #5C4A2C",
    borderRadius: "3px",
    padding: "0 4px",
  },
  target: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "11px",
  },
  detail: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#8C8A7E",
  },
  hint: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#5C5A50",
    marginTop: "2px",
  },
};
