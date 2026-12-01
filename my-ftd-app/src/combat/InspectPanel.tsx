// ---------------------------------------------------------------------------
// combat/InspectPanel.tsx
// Right-click inspection panels for zones and entities.
// Rendered as fixed-position React components floating over the Pixi canvas.
// ---------------------------------------------------------------------------

import { useState, useRef, useCallback } from "react";
import type { CombatAspect, CombatEntity, CombatZone, CardinalDir } from "./types";
import { MAX_ENTITIES_PER_ZONE } from "./types";

// ── useDraggable hook ─────────────────────────────────────────────────────────
// Returns pointer-event handlers for a drag handle and the current offset
// from the initial position. The panel applies this offset to its position.

function useDraggable() {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, select, textarea, a")) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseX:  offset.x,
      baseY:  offset.y,
    };
  }, [offset]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!drag.current) return;
    setOffset({
      x: drag.current.baseX + (e.clientX - drag.current.startX),
      y: drag.current.baseY + (e.clientY - drag.current.startY),
    });
  }, []);

  const onPointerUp = useCallback(() => {
    drag.current = null;
  }, []);

  return { offset, onPointerDown, onPointerMove, onPointerUp };
}

// ── DraggablePanel ────────────────────────────────────────────────────────────
// Wrapper that positions the panel, applies drag offset, and renders the
// title row with a grab handle. All three panels use this.

interface DraggablePanelProps {
  x: number;
  y: number;
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  extraStyle?: React.CSSProperties;
  /** Frame width in px (default 260). */
  width?: number;
}

export function DraggablePanel({ x, y, title, onClose, children, extraStyle, width }: DraggablePanelProps) {
  const { offset, onPointerDown, onPointerMove, onPointerUp } = useDraggable();
  const base = panelPosition(x, y, width);

  const pos: React.CSSProperties = {
    left: (base.left as number) + offset.x,
    top:  (base.top  as number) + offset.y,
    ...(width ? { width: `${width}px` } : {}),
  };

  return (
    <div
      style={{ ...p.frame, ...pos }}
      // Only presses on the padding ring hit the frame itself
      onPointerDown={e => { if (e.target === e.currentTarget) onPointerDown(e); }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div style={{ ...p.panel, ...extraStyle }}>
        <div style={p.dragHandle} onPointerDown={onPointerDown} title="Drag to move">
          <span style={p.dragGrip}>⠿</span>
          <span style={p.title}>{title}</span>
          <button style={p.close} onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

// CSS colour equivalents for border highlights
export const BORDER_CSS: Record<CardinalDir, string> = {
  N: "#4A90D9",
  S: "#4CAF7A",
  E: "#D9A44A",
  W: "#D94A4A",
};

// ── Panel position helper ─────────────────────────────────────────────────────

export function panelPosition(x: number, y: number, width = 260): React.CSSProperties {
  const PANEL_W = width;
  const PANEL_H = 320;
  const OFFSET  = 12;
  const left = x + OFFSET + PANEL_W > window.innerWidth  ? x - PANEL_W - OFFSET : x + OFFSET;
  const top  = y + OFFSET + PANEL_H > window.innerHeight ? y - PANEL_H - OFFSET : y + OFFSET;
  return { left, top };
}

// ── Zone picker ───────────────────────────────────────────────────────────────
// Shown when right-clicking a tile that contains both a zone and entities.
// Lists all options; selecting one calls the appropriate callback.

interface ZonePickerProps {
  zone: CombatZone;
  entities: CombatEntity[];
  x: number;
  y: number;
  onSelectZone: () => void;
  onSelectEntity: (entity: CombatEntity) => void;
  onClose: () => void;
}

export function ZonePicker({
  zone, entities, x, y, onSelectZone, onSelectEntity, onClose,
}: ZonePickerProps) {
  return (
    <DraggablePanel x={x} y={y} title="Select target" onClose={onClose} extraStyle={{ gap: "4px" }}>
      <button style={p.pickerRow} onClick={onSelectZone}>
        <span style={p.pickerIcon}>◇</span>
        <span style={p.pickerLabel}>{zone.label}</span>
        <span style={p.pickerType}>zone</span>
      </button>
      {entities.map(entity => (
        <button key={entity.id} style={p.pickerRow} onClick={() => onSelectEntity(entity)}>
          <span style={{ ...p.pickerIcon, color: entity.isTakenOut ? "#D94A4A" : "#A8332B" }}>■</span>
          <span style={p.pickerLabel}>{entity.name}</span>
          <span style={p.pickerType}>{entity.isTakenOut ? "taken out" : "entity"}</span>
        </button>
      ))}
    </DraggablePanel>
  );
}

// ── Zone panel ───────────────────────────────────────────────────────────────

interface ZonePanelProps {
  zone: CombatZone;
  x: number;
  y: number;
  highlightEdge: CardinalDir | null;
  onHighlight: (edge: CardinalDir) => void;
  onClose: () => void;
  /** Opens the add-character dialog with this zone preselected. */
  onAddCharacter?: () => void;
  /** Sets a border (mirrored onto the neighbouring zone). Omit for read-only. */
  onSetBorder?: (dir: CardinalDir, value: number) => void;
}

const BORDER_MIN = -1;   // impassable
const BORDER_MAX = 20;

function borderText(v: number) {
  return v < 0 ? "wall" : String(v);
}

export function ZonePanel({
  zone, x, y, highlightEdge, onHighlight, onClose, onAddCharacter, onSetBorder,
}: ZonePanelProps) {
  const count = zone.entityIds.length;
  const full  = count >= MAX_ENTITIES_PER_ZONE;
  const borders: { dir: CardinalDir; label: string; value: number }[] = [
    { dir: "N", label: "North", value: zone.borderNorth },
    { dir: "E", label: "East",  value: zone.borderEast  },
    { dir: "S", label: "South", value: zone.borderSouth },
    { dir: "W", label: "West",  value: zone.borderWest  },
  ];

  return (
    <DraggablePanel x={x} y={y} title={zone.label} onClose={onClose}>
      <p style={p.sectionHead}>
        Borders
        <span style={p.hint}> click to highlight</span>
      </p>
      <div style={p.borderGrid}>
        {borders.map(b => {
          const active = highlightEdge === b.dir;
          const colour = BORDER_CSS[b.dir];
          const step = (delta: number) => (e: React.MouseEvent) => {
            e.stopPropagation();
            const next = Math.min(BORDER_MAX, Math.max(BORDER_MIN, b.value + delta));
            if (next !== b.value) onSetBorder?.(b.dir, next);
          };
          return (
            <div
              key={b.dir}
              role="button"
              tabIndex={0}
              style={{
                ...p.borderBtn,
                borderColor: active ? colour : "#3A3A40",
                color:       active ? colour : "#8C8A7E",
                background:  active ? `${colour}18` : "transparent",
              }}
              onClick={() => onHighlight(b.dir)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") onHighlight(b.dir); }}
              title={b.value < 0
                ? "Impassable"
                : `Crossing costs ${1 + b.value} shift${b.value === 0 ? "" : "s"}`}
            >
              <span style={p.borderDir}>{b.dir}</span>
              <span style={p.borderLabel}>{b.label}</span>
              <div style={p.borderStepper}>
                {onSetBorder && (
                  <button style={p.stepBtn} onClick={step(-1)} disabled={b.value <= BORDER_MIN}
                    aria-label={`Lower ${b.label} border`}>−</button>
                )}
                <span style={{ ...p.borderVal, color: b.value < 0 ? "#D94A4A" : undefined }}>
                  {borderText(b.value)}
                </span>
                {onSetBorder && (
                  <button style={p.stepBtn} onClick={step(1)} disabled={b.value >= BORDER_MAX}
                    aria-label={`Raise ${b.label} border`}>+</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p style={p.empty}>Cost to cross = 1 + border · −1 = wall</p>

      <p style={p.sectionHead}>Zone aspects</p>
      {zone.zoneAspects.length === 0
        ? <p style={p.empty}>None</p>
        : zone.zoneAspects.map(a => <AspectRow key={a.id} aspect={a} />)
      }

      <p style={p.sectionHead}>
        Occupants
        <span style={{ ...p.hint, color: full ? "#D94A4A" : "#5C5A50" }}>
          {" "}{count}/{MAX_ENTITIES_PER_ZONE}{full ? " — full" : ""}
        </span>
      </p>
      {onAddCharacter && (
        <button
          style={{ ...p.pickerRow, justifyContent: "center", opacity: full ? 0.4 : 1, cursor: full ? "not-allowed" : "pointer" }}
          onClick={onAddCharacter}
          disabled={full}
          title={full ? `This zone already holds ${MAX_ENTITIES_PER_ZONE} units` : undefined}
        >
          <span style={p.pickerLabel}>+ Add character here</span>
        </button>
      )}
    </DraggablePanel>
  );
}

// ── Entity panel ─────────────────────────────────────────────────────────────

interface EntityPanelProps {
  entity: CombatEntity;
  x: number;
  y: number;
  onClose: () => void;
}

const SEV_COLOUR = {
  Mild:     "#D9A44A",
  Moderate: "#D97A4A",
  Severe:   "#D94A4A",
} as const;

export function EntityPanel({ entity, x, y, onClose }: EntityPanelProps) {
  const title = (
    <>
      {entity.name}
      {entity.isTakenOut && <span style={p.takenOut}>TAKEN OUT</span>}
    </>
  );
  return (
    <DraggablePanel x={x} y={y} title={title} onClose={onClose}>
      <p style={p.sectionHead}>Consequences</p>
      {entity.consequences.length === 0
        ? <p style={p.empty}>None</p>
        : entity.consequences.map(c => (
          <div key={c.id} style={p.consequenceRow}>
            <span style={{ ...p.sevBadge, color: SEV_COLOUR[c.severity], borderColor: SEV_COLOUR[c.severity] }}>
              {c.severity}
            </span>
            <span style={p.consequenceText}>{c.text}</span>
          </div>
        ))
      }

      <p style={p.sectionHead}>Character aspects</p>
      {entity.characterAspectTexts.length === 0
        ? <p style={p.empty}>None</p>
        : entity.characterAspectTexts.map((text, i) => {
          const used = entity.usedCharacterAspects.includes(text);
          return (
            <div key={i} style={{ ...p.charAspectRow, opacity: used ? 0.4 : 1 }}>
              <span style={p.charAspectText}>{text}</span>
              {used && <span style={p.usedBadge}>used</span>}
            </div>
          );
        })
      }

      <p style={p.sectionHead}>Temporary aspects</p>
      {entity.temporaryAspects.length === 0
        ? <p style={p.empty}>None</p>
        : entity.temporaryAspects.map(a => <AspectRow key={a.id} aspect={a} />)
      }
    </DraggablePanel>
  );
}

// ── Aspect row ────────────────────────────────────────────────────────────────

function AspectRow({ aspect }: { aspect: CombatAspect }) {
  const totalTags = Object.values(aspect.tags).reduce((s, n) => s + n, 0);
  return (
    <div style={p.aspectRow}>
      <span style={p.aspectText}>{aspect.text}</span>
      <div style={p.aspectMeta}>
        {aspect.isFragile && <span style={p.fragile}>fragile</span>}
        {aspect.multiTaggable > 1 && <span style={p.multiTag}>×{aspect.multiTaggable}</span>}
        <span style={p.tags}>{totalTags} tag{totalTags !== 1 ? "s" : ""}</span>
      </div>
    </div>
  );
}

// ── Panel styles ──────────────────────────────────────────────────────────────

const p: Record<string, React.CSSProperties> = {
  frame: {
    position: "fixed",
    width: "260px",
    boxSizing: "border-box",
    padding: "6px",                 // the grab ring — widen for an easier target
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "6px",
    boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
    zIndex: 100,
    cursor: "move",
  },
  panel: {
    cursor: "auto",                 // stop the move cursor inheriting into content
    padding: "0.25rem 0.5rem 0.5rem",
    fontFamily: "'IBM Plex Sans', sans-serif",
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    maxHeight: "420px",
    overflowY: "auto",
  },
  dragHandle: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    cursor: "grab",
    userSelect: "none",
    padding: "2px 0 4px",
    borderBottom: "1px solid #2A2A30",
    marginBottom: "2px",
  },
  dragGrip: {
    color: "#3A3A40",
    fontSize: "14px",
    flexShrink: 0,
    lineHeight: 1,
  },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    color: "#E8E3D3",
    flex: 1,
  },
  close: {
    background: "transparent",
    border: "none",
    color: "#5C5A50",
    cursor: "pointer",
    fontSize: "14px",
    padding: "0 2px",
    lineHeight: 1,
  },
  sectionHead: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "11px",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "#5C5A50",
    margin: "4px 0 2px",
    borderTop: "1px solid #2A2A30",
    paddingTop: "6px",
  },
  hint: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#3A3838",
    textTransform: "none",
    letterSpacing: 0,
    marginLeft: "6px",
  },
  empty: {
    color: "#3A3838",
    fontSize: "12px",
    margin: 0,
    fontFamily: "'IBM Plex Mono', monospace",
  },
  borderGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "4px",
  },
  borderBtn: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    padding: "6px 4px",
    border: "1px solid",
    borderRadius: "4px",
    cursor: "pointer",
    gap: "2px",
    transition: "all 0.12s",
  },
  borderDir: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "18px",
    lineHeight: 1,
  },
  borderLabel: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#5C5A50",
  },
  borderVal: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "14px",
    fontWeight: "bold",
    minWidth: "30px",
    textAlign: "center",
  },
  borderStepper: {
    display: "flex",
    alignItems: "center",
    gap: "4px",
  },
  stepBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    color: "#8C8A7E",
    width: "18px",
    height: "18px",
    lineHeight: 1,
    padding: 0,
    cursor: "pointer",
  },
  consequenceRow: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    padding: "3px 0",
  },
  sevBadge: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    border: "1px solid",
    borderRadius: "3px",
    padding: "1px 4px",
    whiteSpace: "nowrap",
  },
  consequenceText: {
    fontSize: "13px",
    color: "#E8E3D3",
  },
  takenOut: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#D94A4A",
    border: "1px solid #D94A4A",
    borderRadius: "3px",
    padding: "1px 5px",
  },
  charAspectRow: {
    display: "flex",
    alignItems: "center",
    gap: "0.4rem",
    padding: "2px 0",
  },
  charAspectText: {
    fontSize: "13px",
    color: "#E8E3D3",
    flex: 1,
  },
  usedBadge: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#5C5A50",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  aspectRow: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    padding: "3px 0",
    borderBottom: "1px solid #1C1C22",
  },
  aspectText: {
    fontSize: "13px",
    color: "#E8E3D3",
  },
  aspectMeta: {
    display: "flex",
    gap: "0.35rem",
    alignItems: "center",
  },
  fragile: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#D9A44A",
    border: "1px solid #D9A44A",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  multiTag: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#5C7A6E",
    border: "1px solid #2A3A34",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  tags: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#5C5A50",
  },
  // Picker
  pickerRow: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    padding: "0.5rem 0.6rem",
    background: "transparent",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    cursor: "pointer",
    width: "100%",
    textAlign: "left",
    transition: "background 0.1s, border-color 0.1s",
  },
  pickerIcon: {
    fontSize: "12px",
    color: "#5C5A50",
    flexShrink: 0,
    width: "14px",
    textAlign: "center",
  },
  pickerLabel: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "15px",
    color: "#E8E3D3",
    flex: 1,
  },
  pickerType: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#5C5A50",
    flexShrink: 0,
  },
};
