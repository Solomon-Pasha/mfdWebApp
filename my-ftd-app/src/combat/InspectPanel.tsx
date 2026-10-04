// ---------------------------------------------------------------------------
// combat/InspectPanel.tsx
// Right-click inspection panels for zones and entities.
// Rendered as fixed-position React components floating over the Pixi canvas.
// ---------------------------------------------------------------------------

import type { CombatAspect, CombatEntity, CombatZone, CardinalDir } from "./types";

// CSS colour equivalents for border highlights
export const BORDER_CSS: Record<CardinalDir, string> = {
  N: "#4A90D9",
  S: "#4CAF7A",
  E: "#D9A44A",
  W: "#D94A4A",
};

// ── Panel position helper ─────────────────────────────────────────────────────

/** Positions the panel near (x, y), nudging inward if it would overflow. */
export function panelPosition(x: number, y: number): React.CSSProperties {
  const PANEL_W = 260;
  const PANEL_H = 320;
  const OFFSET  = 12;
  const left = x + OFFSET + PANEL_W > window.innerWidth  ? x - PANEL_W - OFFSET : x + OFFSET;
  const top  = y + OFFSET + PANEL_H > window.innerHeight ? y - PANEL_H - OFFSET : y + OFFSET;
  return { left, top };
}

// ── Zone panel ───────────────────────────────────────────────────────────────

interface ZonePanelProps {
  zone: CombatZone;
  x: number;
  y: number;
  highlightEdge: CardinalDir | null;
  onHighlight: (edge: CardinalDir) => void;
  onClose: () => void;
}

export function ZonePanel({
  zone, x, y, highlightEdge, onHighlight, onClose,
}: ZonePanelProps) {
  const borders: { dir: CardinalDir; label: string; value: number }[] = [
    { dir: "N", label: "North", value: zone.borderNorth },
    { dir: "E", label: "East",  value: zone.borderEast  },
    { dir: "S", label: "South", value: zone.borderSouth },
    { dir: "W", label: "West",  value: zone.borderWest  },
  ];

  return (
    <div style={{ ...p.panel, ...panelPosition(x, y) }}>
      <div style={p.titleRow}>
        <span style={p.title}>{zone.label}</span>
        <button style={p.close} onClick={onClose}>✕</button>
      </div>

      <p style={p.sectionHead}>
        Borders
        <span style={p.hint}> click to highlight</span>
      </p>
      <div style={p.borderGrid}>
        {borders.map(b => {
          const active = highlightEdge === b.dir;
          const colour = BORDER_CSS[b.dir];
          return (
            <button
              key={b.dir}
              style={{
                ...p.borderBtn,
                borderColor: active ? colour : "#3A3A40",
                color:       active ? colour : "#8C8A7E",
                background:  active ? `${colour}18` : "transparent",
              }}
              onClick={() => onHighlight(b.dir)}
            >
              <span style={p.borderDir}>{b.dir}</span>
              <span style={p.borderLabel}>{b.label}</span>
              <span style={p.borderVal}>{b.value}</span>
            </button>
          );
        })}
      </div>

      <p style={p.sectionHead}>Zone aspects</p>
      {zone.zoneAspects.length === 0
        ? <p style={p.empty}>None</p>
        : zone.zoneAspects.map(a => <AspectRow key={a.id} aspect={a} />)
      }
    </div>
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
  return (
    <div style={{ ...p.panel, ...panelPosition(x, y) }}>
      <div style={p.titleRow}>
        <span style={p.title}>{entity.name}</span>
        {entity.isTakenOut && <span style={p.takenOut}>TAKEN OUT</span>}
        <button style={p.close} onClick={onClose}>✕</button>
      </div>

      <p style={p.sectionHead}>Consequences</p>
      {entity.consequences.length === 0
        ? <p style={p.empty}>None</p>
        : entity.consequences.map(c => (
          <div key={c.id} style={p.consequenceRow}>
            <span style={{
              ...p.sevBadge,
              color: SEV_COLOUR[c.severity],
              borderColor: SEV_COLOUR[c.severity],
            }}>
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
    </div>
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
  panel: {
    position: "fixed",
    width: "260px",
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "6px",
    padding: "0.75rem",
    zIndex: 100,
    fontFamily: "'IBM Plex Sans', sans-serif",
    boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    maxHeight: "420px",
    overflowY: "auto",
  },
  titleRow: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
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
};
