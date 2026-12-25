// ---------------------------------------------------------------------------
// features/combat/panels/InspectPanel.tsx
// Right-click inspection panels for zones and entities.
// Rendered as fixed-position React components floating over the Pixi canvas.
//
// A unit's own details live at the bottom of its SkillsPanel, built from
// EntityCondition (rules: Shifts and Stress, Consequences and Injury — both
// stress tracks box by box, stress waiting on consequences, and the Mild /
// Moderate / Severe slots of each track) and EntityDetails (chakra, Fate
// Points, buffs, armor, aspects). Picking a unit from a tile's list opens
// that same panel.
// ---------------------------------------------------------------------------

import { useState, useRef, useCallback } from "react";
import type { ActiveConstruct, ActiveZoneEffect, CombatAspect, CombatEntity, CombatZone, CardinalDir, Severity, StressTrack, StressTrackKind } from "../lib/types";
import { MAX_ENTITIES_PER_ZONE } from "../lib/types";
import type { KamuiEdge } from "../lib/types";
import { DIRS, edgeBorder } from "../board/movement";
import { neighbourZone, zoneDistance } from "../lib/zones";
import { bonusColour, signed } from "../../../shared/bonus/format";
import { buffTargetText, buffValue, describeSkills } from "../lib/abilities";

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

/** How long a buff / zone effect / construct lasts, for the panels. */
function untilText(last: number | null | undefined, round: number) {
  return last === null || last === undefined ? "rest of fight" : last <= round ? "ends this round" : `until end of round ${last}`;
}

// ── Zone panel ───────────────────────────────────────────────────────────────

/** Kamui controls for a zone's edges (CombatController.Kamui.cs). */
export interface KamuiControls {
  /** Uses left on the open Kamui (0 = closed). */
  uses: number;
  /** The unit with Kamui open: its zone decides which edges it may change. */
  userZone: CombatZone | null;
  zones: CombatZone[];
  edges: KamuiEdge[];
  onBend?: (dir: CardinalDir, delta: number) => void;
  onCancel?: (dir: CardinalDir) => void;
}

const kz = {
  head:  { color: "#8C8A7E", fontSize: 11, marginTop: 6 } as React.CSSProperties,
  row:   { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 12, color: "#C9C6B8", marginTop: 4 } as React.CSSProperties,
  label: { color: "#8C8A7E", minWidth: 120 } as React.CSSProperties,
  merged: { color: "#5CC8C0" } as React.CSSProperties,
  btn:   { background: "transparent", color: "#B08D57", borderRadius: 3, padding: "1px 6px", cursor: "pointer", fontSize: 11, fontFamily: "IBM Plex Mono, monospace", border: "1px solid #3A3A40" } as React.CSSProperties,
  off:   { opacity: 0.4, cursor: "default" } as React.CSSProperties,
};

/** Stretch / compress / cancel rows for the edges of a zone. Stretch and compress
 *  show only when Kamui is open and the edge touches the user's zone or one next
 *  to it; the server re-checks everything. */
function KamuiEdgeRows({ zone, kamui }: { zone: CombatZone; kamui: KamuiControls }) {
  const rows = DIRS.map(d => {
    const n = neighbourZone(kamui.zones, zone, d.dir);
    if (!n) return null;
    const value = edgeBorder(zone, n);
    if (value === null) return null;
    const changes = kamui.edges.filter(e =>
      (e.zoneAId === zone.id && e.zoneBId === n.id) || (e.zoneAId === n.id && e.zoneBId === zone.id));
    const near = !!kamui.userZone
      && Math.min(zoneDistance(kamui.userZone, zone, kamui.zones), zoneDistance(kamui.userZone, n, kamui.zones)) <= 1;
    const canBend = kamui.uses > 0 && value !== "wall" && near;
    const merged = value === -1;
    if (!canBend && changes.length === 0 && !merged) return null;
    return (
      <div key={d.dir} style={kz.row}>
        <span style={kz.label}>{d.dir} → {n.label}</span>
        <span style={merged ? kz.merged : undefined}>
          {value === "wall" ? "wall" : merged ? "one zone (merged)" : `border ${value}`}
        </span>
        {kamui.onBend && canBend && (
          <button style={kz.btn} onClick={e => { e.stopPropagation(); kamui.onBend?.(d.dir, 1); }}
            title="Kamui: +1 on this border (stays for the fight, or until cancelled)">stretch +1</button>
        )}
        {kamui.onBend && canBend && (
          <button style={{ ...kz.btn, ...(merged ? kz.off : {}) }} disabled={merged}
            onClick={e => { e.stopPropagation(); kamui.onBend?.(d.dir, -1); }}
            title={merged ? "Already one zone (border −1)" : "Kamui: −1 on this border (two zones at −1 are one)"}>compress −1</button>
        )}
        {kamui.onCancel && changes.length > 0 && (
          <button style={kz.btn} onClick={e => { e.stopPropagation(); kamui.onCancel?.(d.dir); }}
            title="Undo Kamui's changes on this border (free)">cancel</button>
        )}
      </div>
    );
  }).filter(Boolean);
  if (rows.length === 0) return null;
  return (
    <>
      <p style={kz.head}>
        Kamui{kamui.uses > 0 ? ` · ${kamui.uses} use${kamui.uses === 1 ? "" : "s"} left` : " · closed"}
      </p>
      {rows}
    </>
  );
}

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
  /** Kamui: stretch / compress / cancel rows on this zone's edges. */
  kamui?: KamuiControls;
  /** Zone effects covering this zone (Wind Wall, mist, hazards). */
  zoneEffects?: ActiveZoneEffect[];
  /** Constructs in this zone (barriers, persistent jutsu). */
  constructs?: ActiveConstruct[];
  nameOf?: (entityId: string) => string;
  round?: number;
  onEndZoneEffect?: (effectId: string) => void;
  onEndConstruct?: (constructId: string) => void;
  /** GM: put stress on a barrier or object by hand. */
  onDamageConstruct?: (constructId: string, amount: number) => void;
  /** GM: place a scene object (door, vase, crate) in this zone. */
  onAddObject?: (name: string, durability: number) => void;
  /** Attack an object with the active unit (opens the object attack dialog). */
  onAttackObject?: (constructId: string) => void;
  /** There is a unit to attack with. */
  canAttackObject?: boolean;
}

const BORDER_MIN = -1;   // impassable
const BORDER_MAX = 20;

/** GM: name and Durability for a new scene object in this zone. */
function AddObjectRow({ onAdd }: { onAdd: (name: string, durability: number) => void }) {
  const [name, setName] = useState("");
  const [durability, setDurability] = useState("50");
  const dur = parseInt(durability, 10);
  const ok = name.trim() !== "" && Number.isInteger(dur) && dur >= 1 && dur <= 1000;
  const field: React.CSSProperties = {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontSize: "12px", padding: "2px 4px",
  };
  return (
    <div style={{ display: "flex", gap: "4px", alignItems: "center", marginTop: "4px" }}>
      <input style={{ ...field, flex: 1, minWidth: 0 }} placeholder="Object (door, vase…)" value={name}
        onChange={e => setName(e.target.value)} />
      <input style={{ ...field, width: "56px" }} type="number" min={1} max={1000} title="Durability (TN and stress)"
        value={durability} onChange={e => setDurability(e.target.value)} />
      <button style={p.buffRemove} disabled={!ok}
        onClick={() => { onAdd(name.trim(), dur); setName(""); }}>Add object</button>
    </div>
  );
}

function borderText(v: number) {
  return v < 0 ? "wall" : String(v);
}

export function ZonePanel({
  zone, x, y, highlightEdge, onHighlight, onClose, onAddCharacter, onSetBorder, kamui,
  zoneEffects = [], constructs = [], nameOf = id => id, round = 0,
  onEndZoneEffect, onEndConstruct, onDamageConstruct, onAddObject, onAttackObject, canAttackObject,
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
      <p style={p.empty}>
        Cost to cross = 1 + border · −1 = wall
        {(zone.borderAtLeast ?? 0) > 0 || (zone.borderAdd ?? 0) > 0
          ? ` · jutsu: ${zone.borderAtLeast ? `at least ${zone.borderAtLeast}` : ""}${zone.borderAtLeast && zone.borderAdd ? ", " : ""}${zone.borderAdd ? `+${zone.borderAdd}` : ""} on every side`
          : ""}
      </p>
      {kamui && <KamuiEdgeRows zone={zone} kamui={kamui} />}

      {(zoneEffects.length > 0 || constructs.length > 0) && <p style={p.sectionHead}>Jutsu here</p>}
      {zoneEffects.map(e => (
        <div key={e.id} style={p.buffRow}>
          <span style={p.buffText}>
            {e.name}
            <span style={p.buffSub}>
              from {nameOf(e.casterId)} (Effect {e.effect}) · {e.zoneLabel}
              {e.borderAtLeast > 0 ? ` · borders ≥ ${e.borderAtLeast}` : ""}
              {e.borderAdd > 0 ? ` · borders +${e.borderAdd}` : ""}
              {e.buffs.map(b => ` · ${signed(b.bonus)} ${b.element ?? describeSkills(b.skills)}`).join("")}
              {e.hazardStress > 0 ? ` · ${e.hazardStress} stress / round` : ""}
              {e.hazardAttack != null ? ` · attacks at ${e.hazardAttack}${e.hazardDefence ? ` vs ${e.hazardDefence}` : ""} / round` : ""}
              {" · "}{untilText(e.expiresAfterRound, round)}
            </span>
          </span>
          {onEndZoneEffect && (
            <button style={p.buffRemove} onClick={() => onEndZoneEffect(e.id)} title="End this zone effect now">✕</button>
          )}
        </div>
      ))}
      {constructs.map(c => (
        <div key={c.id} style={p.buffRow}>
          <span style={p.buffText}>
            {c.name}
            <span style={p.buffSub}>
              {c.kind === "barrier"
                ? `barrier · TN ${c.tn} · ${c.boxes.map(b => (b ? "■" : "□")).join("")}`
                : c.kind === "object"
                  ? `object · TN ${c.tn} · ${c.boxes.map(b => (b ? "■" : "□")).join("")}`
                  : "persistent — no CP to use again"}
              {c.casterId ? ` · from ${nameOf(c.casterId)}` : " · placed by the GM"}
              {c.protectedIds.length ? ` · shields ${c.protectedIds.map(nameOf).join(", ")}` : ""}
              {c.trappedIds.length ? ` · holds ${c.trappedIds.map(nameOf).join(", ")}` : ""}
              {" · "}{untilText(c.expiresAfterRound, round)}
            </span>
          </span>
          {c.kind === "object" && onAttackObject && canAttackObject && (
            <button style={p.buffRemove} title="Attack it with the active unit"
              onClick={() => onAttackObject(c.id)}>Attack</button>
          )}
          {(c.kind === "barrier" || c.kind === "object") && onDamageConstruct && (
            <button style={p.buffRemove} title="GM: 1 stress to it"
              onClick={() => onDamageConstruct(c.id, 1)}>−1</button>
          )}
          {onEndConstruct && (
            <button style={p.buffRemove} onClick={() => onEndConstruct(c.id)} title={c.kind === "object" ? "Destroy it now" : "Break / dismiss it now"}>✕</button>
          )}
        </div>
      ))}
      {onAddObject && <AddObjectRow onAdd={onAddObject} />}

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

/** One stress track, box by box, with any stress waiting on consequences. */
function StressRow({ label, track, pending }: { label: string; track: StressTrack; pending: number }) {
  const used = track.filled.filter(Boolean).length;
  return (
    <div style={p.stressRow}>
      <span style={p.stressLabel}>{label}</span>
      <span style={p.stressBoxes}>
        {track.filled.map((f, i) => (
          <span key={i} style={{ ...p.stressBox, ...(f ? p.stressBoxFilled : {}) }} title={`Box ${i + 1}${f ? " — marked" : ""}`}>
            {i + 1}
          </span>
        ))}
      </span>
      <span style={p.stressCount}>{used}/{track.boxCount}</span>
      {pending > 0 && <span style={p.stressPending} title="Stress that overflowed — needs consequences">+{pending} over</span>}
    </div>
  );
}

// ── Entity condition and details ─────────────────────────────────────────────
// Shown at the bottom of the unit's SkillsPanel (the one panel a unit opens,
// whether clicked on the board or picked from a tile's list).

const SEVERITIES: { sev: Severity; penalty: number }[] = [
  { sev: "Mild", penalty: -2 },
  { sev: "Moderate", penalty: -3 },
  { sev: "Severe", penalty: -4 },
];

const SEV_COLOUR = {
  Mild:     "#D9A44A",
  Moderate: "#D97A4A",
  Severe:   "#D94A4A",
} as const;

/** Stress tracks box by box (with overflow waiting on consequences) and the
 *  Mild / Moderate / Severe consequence slots of each track. */
export function EntityCondition({ entity }: { entity: CombatEntity }) {
  const pending = (track: StressTrackKind) =>
    entity.pendingStress.filter(ps => ps.track === track).reduce((n, ps) => n + ps.amount, 0);
  return (
    <>
      <p style={p.sectionHead}>Stress</p>
      <StressRow label="Physical" track={entity.physicalStress} pending={pending("Physical")} />
      <StressRow label="Mental" track={entity.mentalStress} pending={pending("Mental")} />

      <p style={p.sectionHead}>Consequences</p>
      {(["Physical", "Mental"] as StressTrackKind[]).map(track => (
        <div key={track} style={p.consTrack}>
          <span style={p.consTrackLabel}>{track}</span>
          {SEVERITIES.flatMap(({ sev, penalty }) => {
            const taken = entity.consequences.filter(x => x.track === track && x.severity === sev);
            // Mild has one slot plus the extra at key skill 60+; the others have one
            const slots = sev === "Mild"
              ? (track === "Physical" ? entity.physicalMildSlots : entity.mentalMildSlots)
              : 1;
            return Array.from({ length: Math.max(slots, taken.length) }, (_, i) => {
              const c = taken[i];
              const used = c !== undefined;
              return (
                <div key={`${sev}-${i}`} style={{ ...p.consequenceRow, opacity: used ? 1 : 0.5 }}>
                  <span style={{ ...p.sevBadge, color: SEV_COLOUR[sev], borderColor: SEV_COLOUR[sev] }}>
                    {sev} {penalty}
                  </span>
                  <span style={used ? p.consequenceText : p.empty}>{used ? c.text : "open"}</span>
                </div>
              );
            });
          })}
        </div>
      ))}
    </>
  );
}

interface EntityDetailsProps {
  entity: CombatEntity;
  /** Current round, to show when buffs run out. */
  round: number;
  /** Names of units by id, for "cast by …". */
  nameOf: (entityId: string) => string;
  /** End a buff early (dispelled / GM). Omitted once the fight is over. */
  onRemoveBuff?: (buffId: string) => void;
  /** Switch a buff to / from its alternate value (e.g. while moving). */
  onToggleAlt?: (buffId: string, useAlt: boolean) => void;
  /** End jutsu armor early. */
  onRemoveArmor?: (armorId: string) => void;
}

/** Chakra, Fate Points, active buffs, armor, initiative bonuses and aspects. */
export function EntityDetails({ entity, round, nameOf, onRemoveBuff, onToggleAlt, onRemoveArmor }: EntityDetailsProps) {
  const until = (last: number | null | undefined) => untilText(last, round);
  return (
    <>
      <div style={p.resourceRow}>
        {entity.chakraMax > 0 && (
          <span>
            <span style={p.resourceLabel}>Chakra </span>
            <span style={{ color: entity.chakraCurrent < 0 ? "#D94A4A" : "#E8E3D3" }}>
              {entity.chakraCurrent}/{entity.chakraMax}
            </span>
          </span>
        )}
        <span><span style={p.resourceLabel}>Fate </span>{entity.fatePoints}</span>
      </div>

      <p style={p.sectionHead}>Buffs &amp; debuffs</p>
      {entity.buffs.length === 0
        ? <p style={p.empty}>None</p>
        : entity.buffs.map(b => {
          const v = buffValue(b, entity);
          return (
          <div key={b.id} style={p.buffRow}>
            <span style={{ ...p.buffBonus, color: bonusColour(v) }}>{signed(v)}</span>
            <span style={p.buffText}>
              {buffTargetText(b)}
              <span style={p.buffSub}>
                {b.sourceName} (Effect {b.effect}){b.casterId !== entity.id ? ` · from ${nameOf(b.casterId)}` : ""}
                {b.linkedArmorId ? " · = armor" : ""}
                {" · "}{until(b.expiresAfterRound)}
              </span>
              {b.altBonus !== null && onToggleAlt && (
                <label style={p.altToggle} title="GM: switch to the alternate value">
                  <input type="checkbox" checked={b.useAlt} onChange={e => onToggleAlt(b.id, e.target.checked)} />
                  {b.altLabel ?? "alt"} ({signed(b.altBonus)})
                </label>
              )}
            </span>
            {onRemoveBuff && (
              <button style={p.buffRemove} onClick={() => onRemoveBuff(b.id)} title="End this buff now (dispelled / GM)">
                ✕
              </button>
            )}
          </div>
          );
        })
      }

      {(entity.armors ?? []).length > 0 && (
        <>
          <p style={p.sectionHead}>Armor</p>
          {entity.armors.map(a => (
            <div key={a.id} style={p.buffRow}>
              <span style={p.buffBonus}>{a.rating}</span>
              <span style={p.buffText}>
                {a.sourceName}
                <span style={p.buffSub}>
                  {a.ablative ? "ablative" : "non-ablative"}
                  {a.stopsPhysical === false ? " · vs energy only" : a.energy ? " · vs energy too" : " · not vs energy"}
                  {a.itemId != null ? ` · worn, −${3 * a.rating} to Athletics, Taijutsu, Melee and Ranged Weapons` : ""}
                  {" · "}{until(a.expiresAfterRound)}
                </span>
              </span>
              {onRemoveArmor && (
                <button style={p.buffRemove} onClick={() => onRemoveArmor(a.id)} title="End this armor now">✕</button>
              )}
            </div>
          ))}
          <p style={p.empty}>Highest rating applies; halved vs Lightning / armor-piercing.</p>
        </>
      )}

      {(entity.initiativeBonuses ?? []).length > 0 && (
        <p style={p.buffSub}>
          Initiative: {entity.initiativeBonuses.map(b => `${signed(b.bonus)} ${b.sourceName}`).join(", ")} (highest counts at start)
        </p>
      )}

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
    </>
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
      {(aspect.tagSkills?.length || aspect.refreshTags != null || aspect.boundZoneId || aspect.stressAtMax) && (
        <span style={p.buffSub}>
          {[
            aspect.tagSkills?.length ? `only ${describeSkills(aspect.tagSkills)}` : null,
            aspect.refreshTags != null ? `refills to ${aspect.refreshTags} each round` : null,
            aspect.boundZoneId ? "lost on leaving the zone" : null,
            aspect.stressAtMax ? `${aspect.multiTaggable} on one roll = 1 stress` : null,
          ].filter(Boolean).join(" · ")}
        </span>
      )}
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
  stressRow: { display: "flex", alignItems: "center", gap: "0.4rem", padding: "2px 0" },
  stressLabel: { width: "56px", fontSize: "12px", color: "#B8B3A3" },
  stressBoxes: { display: "flex", gap: "3px", flexWrap: "wrap" },
  stressBox: {
    width: "18px", height: "18px", display: "inline-flex", alignItems: "center", justifyContent: "center",
    border: "1px solid #4A4A52", borderRadius: "2px", background: "#15151A",
    fontFamily: "'IBM Plex Mono', monospace", fontSize: "9px", color: "#5C5A50",
  },
  stressBoxFilled: { background: "#A8332B", borderColor: "#D4564E", color: "#E8E3D3" },
  stressCount: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px", color: "#8C8A7E" },
  stressPending: {
    fontFamily: "'IBM Plex Mono', monospace", fontSize: "9px", color: "#D94A4A",
    border: "1px solid #D94A4A", borderRadius: "3px", padding: "0 4px",
  },
  consTrack: { display: "flex", flexDirection: "column", marginBottom: "2px" },
  consTrackLabel: { fontSize: "11px", color: "#8C8A7E" },
  resourceRow: {
    display: "flex", gap: "1rem", fontFamily: "'IBM Plex Mono', monospace", fontSize: "12px",
    color: "#E8E3D3", margin: "6px 0 2px",
  },
  resourceLabel: { color: "#5C5A50" },
  buffRow: { display: "flex", alignItems: "center", gap: "0.45rem", padding: "2px 0" },
  buffBonus: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "12px", color: "#5CA88A", minWidth: "26px" },
  buffText: { display: "flex", flexDirection: "column", flex: 1, fontSize: "13px", color: "#E8E3D3" },
  buffSub: { fontSize: "10px", color: "#8C8A7E" },
  altToggle: {
    display: "flex", alignItems: "center", gap: "4px", fontSize: "11px", color: "#B08D57", cursor: "pointer",
  },
  buffRemove: {
    background: "transparent", border: "1px solid #3A3A40", borderRadius: "3px", color: "#8C8A7E",
    cursor: "pointer", fontSize: "10px", padding: "1px 4px",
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
