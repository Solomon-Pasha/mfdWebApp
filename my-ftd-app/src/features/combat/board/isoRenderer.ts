// ---------------------------------------------------------------------------
// features/combat/board/isoRenderer.ts
// Isometric projection math and Pixi.js drawing primitives.
//
// Coordinate system:
//   World grid (col, row) → screen (x, y):
//     screenX = (col - row) * (TW / 2)
//     screenY = (col + row) * (TH / 2)
//   TH = TW / 2 gives the classic 2:1 isometric ratio.
// ---------------------------------------------------------------------------

import * as PIXI from "pixi.js";
import type { ActiveConstruct, ActiveZoneEffect, CardinalDir, CombatEntity, CombatZone } from "../lib/types";
import { edgeBorder } from "./movement";

// ── Tile dimensions ──────────────────────────────────────────────────────────

export const TW     = 120;        // tile width in pixels
export const TH     = TW / 2;    // tile height (2:1 iso ratio)
export const CUBE_H = 40;         // cube height above the tile surface

// ── Pixi colour palette ──────────────────────────────────────────────────────

export const COL = {
  tileFill:         0x1C1C22,
  tileStroke:       0x3A3A40,
  tileCenter:       0x2A2820,
  tileCenterStroke: 0xB08D57,
  cubeTop:          0xA8332B,
  cubeLeft:         0x6B1F1B,
  cubeRight:        0x8C2926,
  label:            0x5C5A50,
  labelCenter:      0xB08D57,
  borderN:          0x4A90D9,   // blue
  borderS:          0x4CAF7A,   // green
  borderE:          0xD9A44A,   // amber
  borderW:          0xD94A4A,   // red
  // Taken-out entities are drawn in greys
  cubeOutTop:       0x5C5A50,
  cubeOutLeft:      0x2E2D28,
  cubeOutRight:     0x45433C,
  // Move-mode indicators
  moveTarget:       0xB08D57,   // gold — valid destination
  moveInvalid:      0x5C5A50,   // grey — current zone (no-op)
  moveFull:         0xD94A4A,   // red — zone at capacity
  moveFar:          0xD97A4A,   // orange — costs more shifts than are left / not their turn
  // Targeting: zones within an ability's range
  rangeFill:        0xD9774A,
  // Area targeting: what the hovered tile would catch
  splash:           0xE8483A,
  // Zone borders drawn on the board
  borderMark:       0xD9A44A,   // amber — border > 0 (costs extra shifts)
  borderWall:       0xD94A4A,   // red — impassable
  borderMerged:     0x5CC8C0,   // teal — Kamui: merged (border −1), one zone
  // Jutsu on the board: zone effects (mist, wind walls, hazards), constructs
  zoneEffect:       0x6FA8C9,   // pale blue — zone effect tint
  zoneHazard:       0xC9A04A,   // ochre — zone effect that hurts
  construct:        0x8FD0E0,   // cyan — barrier ring
  constructBroken:  0x5C5A50,
  activeTurn:       0xE8C27A,   // marker under the entity whose turn it is
  selected:         0xE8C27A,   // outline on the entity being moved
} as const;

// ── Iso projection ───────────────────────────────────────────────────────────

export function isoX(col: number, row: number): number {
  return (col - row) * (TW / 2);
}

export function isoY(col: number, row: number): number {
  return (col + row) * (TH / 2);
}

/**
 * Returns true when screen point (sx, sy) lies inside the diamond tile
 * at grid position (col, row). Uses the standard diamond hit test:
 *   |dx / half-width| + |dy / half-height| <= 1
 */
export function pointInTile(
  sx: number, sy: number,
  col: number, row: number
): boolean {
  const cx = isoX(col, row);
  const cy = isoY(col, row);
  return (
    Math.abs(sx - cx) / (TW / 2) +
    Math.abs(sy - cy) / (TH / 2)
  ) <= 1;
}

// ── Tile drawing ─────────────────────────────────────────────────────────────

const BORDER_PIX: Record<CardinalDir, number> = {
  N: COL.borderN,
  S: COL.borderS,
  E: COL.borderE,
  W: COL.borderW,
};

/**
 * Draws a single isometric diamond tile onto the given Graphics object.
 * If `highlightEdge` is set, that edge is redrawn in the matching colour
 * at 3px width on top of the normal border.
 *
 * Edge → vertex mapping (top-right-bottom-left = T-R-B-L):
 *   N = T→R (top-right edge)
 *   E = R→B (bottom-right edge)
 *   S = B→L (bottom-left edge)
 *   W = L→T (top-left edge)
 */
export function drawTile(
  g: PIXI.Graphics,
  col: number,
  row: number,
  isCentre: boolean,
  highlightEdge?: CardinalDir | null
): void {
  const cx = isoX(col, row);
  const cy = isoY(col, row);
  const hw = TW / 2;
  const hh = TH / 2;

  const T: [number, number] = [cx,      cy - hh];
  const R: [number, number] = [cx + hw, cy     ];
  const B: [number, number] = [cx,      cy + hh];
  const L: [number, number] = [cx - hw, cy     ];

  g.poly([...T, ...R, ...B, ...L])
    .fill({ color: isCentre ? COL.tileCenter : COL.tileFill })
    .stroke({ color: isCentre ? COL.tileCenterStroke : COL.tileStroke, width: 1 });

  if (highlightEdge) {
    const edgeVerts: Record<CardinalDir, [[number, number], [number, number]]> = {
      N: [T, R], E: [R, B], S: [B, L], W: [L, T],
    };
    const [from, to] = edgeVerts[highlightEdge];
    g.moveTo(from[0], from[1]).lineTo(to[0], to[1]);
    g.stroke({ color: BORDER_PIX[highlightEdge], width: 3 });
  }
}

/**
 * Tints a set of zones — used to show which zones an ability can reach
 * while targeting. Clears `g` first; pass an empty list to clear.
 */
export function drawZoneHighlights(g: PIXI.Graphics, zones: CombatZone[], colour = COL.rangeFill): void {
  g.clear();
  for (const z of zones) {
    const cx = isoX(z.position.x, z.position.y);
    const cy = isoY(z.position.x, z.position.y);
    g.poly([cx, cy - TH / 2, cx + TW / 2, cy, cx, cy + TH / 2, cx - TW / 2, cy])
      .fill({ color: colour, alpha: 0.13 })
      .stroke({ color: colour, width: 1.5, alpha: 0.45 });
  }
}

/**
 * Area-attack splash preview: fills the zone the AOE would cover (below the
 * cubes, in `ground`) and rings every unit it would catch (above the cubes,
 * in `rings`). Grey when the spot can't be picked (out of range, nobody to
 * hit). Pass zone null and no boxes to clear.
 */
export function drawSplash(
  ground: PIXI.Graphics, rings: PIXI.Graphics,
  zone: CombatZone | null, boxes: Box[], ok: boolean,
): void {
  ground.clear();
  rings.clear();
  const colour = ok ? COL.splash : COL.moveInvalid;
  if (zone) {
    const cx = isoX(zone.position.x, zone.position.y);
    const cy = isoY(zone.position.x, zone.position.y);
    ground.poly([cx, cy - TH / 2, cx + TW / 2, cy, cx, cy + TH / 2, cx - TW / 2, cy])
      .fill({ color: colour, alpha: ok ? 0.26 : 0.1 })
      .stroke({ color: colour, width: 2.5, alpha: 0.9 });
  }
  for (const b of boxes) {
    rings.roundRect(b.x0 - 3, b.y0 - 3, b.x1 - b.x0 + 6, b.y1 - b.y0 + 6, 4)
      .stroke({ color: colour, width: 2 });
  }
}

/** Screen-space endpoints of a tile edge (see drawTile for the mapping). */
function edgeVerts(col: number, row: number, dir: CardinalDir): [[number, number], [number, number]] {
  const cx = isoX(col, row);
  const cy = isoY(col, row);
  const T: [number, number] = [cx,          cy - TH / 2];
  const R: [number, number] = [cx + TW / 2, cy         ];
  const B: [number, number] = [cx,          cy + TH / 2];
  const L: [number, number] = [cx - TW / 2, cy         ];
  return { N: [T, R], E: [R, B], S: [B, L], W: [L, T] }[dir] as [[number, number], [number, number]];
}

/**
 * Marks every non-zero border between adjacent zones:
 *   wall (-1) — thick red line
 *   n > 0     — amber line with n tick marks (capped at 6), so a border's
 *               cost (1 + n) can be read straight off the board
 * Each shared edge is drawn once (from the zone on its north / west side).
 * Map edges have nothing to cross and aren't drawn.
 */
export function drawBorders(g: PIXI.Graphics, zones: CombatZone[]): void {
  const byPos = new Map(zones.map(z => [`${z.position.x},${z.position.y}`, z]));
  for (const z of zones) {
    const { x: col, y: row } = z.position;
    // E and S edges of each zone cover every shared edge exactly once
    for (const [dir, dx, dy] of [["E", 1, 0], ["S", 0, 1]] as const) {
      const n = byPos.get(`${col + dx},${row + dy}`);
      if (!n) continue;
      const value = edgeBorder(z, n);
      if (value === null || value === 0) continue;   // not adjacent, or open

      const [[x0, y0], [x1, y1]] = edgeVerts(col, row, dir);
      // Three looks: wall (red, solid), merged by Kamui (teal, one zone, no ticks), raised (amber ticks)
      if (value === "wall") {
        g.moveTo(x0, y0).lineTo(x1, y1);
        g.stroke({ color: 0x000000, width: 7, alpha: 0.45, cap: "round" });
        g.moveTo(x0, y0).lineTo(x1, y1);
        g.stroke({ color: COL.borderWall, width: 4, alpha: 0.95, cap: "round" });
        continue;
      }
      if (value === -1) {
        g.moveTo(x0, y0).lineTo(x1, y1);
        g.stroke({ color: 0x000000, width: 6, alpha: 0.35, cap: "round" });
        g.moveTo(x0, y0).lineTo(x1, y1);
        g.stroke({ color: COL.borderMerged, width: 3, alpha: 0.9, cap: "round" });
        // Two short gaps mark it as a seam, not a wall
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        g.circle(mx, my, 3).fill({ color: COL.borderMerged, alpha: 0.95 });
        continue;
      }
      {
        const colour = COL.borderMark;
        g.moveTo(x0, y0).lineTo(x1, y1);
        g.stroke({ color: 0x000000, width: 5, alpha: 0.45, cap: "round" });
        g.moveTo(x0, y0).lineTo(x1, y1);
        g.stroke({ color: colour, width: 2.5, alpha: 0.95, cap: "round" });

        // Ticks perpendicular to the edge, spread along its middle
        const ticks = Math.min(value, 6);
        const len = Math.hypot(x1 - x0, y1 - y0);
        const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
        const px = -uy * 5, py = ux * 5;
        for (let i = 0; i < ticks; i++) {
          const t = ticks === 1 ? 0.5 : 0.3 + (0.4 * i) / (ticks - 1);
          const mx = x0 + (x1 - x0) * t, my = y0 + (y1 - y0) * t;
          g.moveTo(mx - px, my - py).lineTo(mx + px, my + py);
          g.stroke({ color: colour, width: 2, alpha: 0.95, cap: "round" });
        }
      }
    }
  }
}

// ── Cube drawing ─────────────────────────────────────────────────────────────

export interface CubeStyle {
  /** Scale factor for the cube (1 = half a tile wide). */
  size?: number;
  /** Fill opacity — used for the faded "lifted" entity and the ghost preview. */
  alpha?: number;
  /** Draw a bright outline (the entity currently being moved). */
  selected?: boolean;
  /** Draw in greys (taken out). */
  takenOut?: boolean;
}

export interface Box { x0: number; x1: number; y0: number; y1: number; }

/**
 * Draws an isometric cube whose base is centred on grid point (col, row).
 * col/row may be fractional, so several cubes can share a tile.
 * Returns the cube's screen-space bounding box (in world coordinates) for
 * hit testing.
 */
export function drawCube(
  g: PIXI.Graphics,
  col: number,
  row: number,
  style: CubeStyle = {}
): Box {
  const size  = style.size  ?? 1;
  const alpha = style.alpha ?? 1;
  const cx = isoX(col, row);
  const cy = isoY(col, row);
  const hw = (TW / 4) * size;
  const hh = (TH / 4) * size;
  const ch = CUBE_H * size;

  const top   = style.takenOut ? COL.cubeOutTop   : COL.cubeTop;
  const left  = style.takenOut ? COL.cubeOutLeft  : COL.cubeLeft;
  const right = style.takenOut ? COL.cubeOutRight : COL.cubeRight;
  const edge  = style.selected
    ? { color: COL.selected, width: 2, alpha: 1 }
    : { color: 0x000000, width: 1, alpha: 0.4 * alpha };

  g.poly([cx, cy - ch - hh,  cx + hw, cy - ch,  cx, cy - ch + hh,  cx - hw, cy - ch])
    .fill({ color: top, alpha }).stroke(edge);
  g.poly([cx - hw, cy - ch,  cx, cy - ch + hh,  cx, cy + hh,  cx - hw, cy])
    .fill({ color: left, alpha }).stroke(edge);
  g.poly([cx, cy - ch + hh,  cx + hw, cy - ch,  cx + hw, cy,  cx, cy + hh])
    .fill({ color: right, alpha }).stroke(edge);

  return { x0: cx - hw, x1: cx + hw, y0: cy - ch - hh, y1: cy + hh };
}

// ── Entity layout ─────────────────────────────────────────────────────────────

/**
 * Grid-space offsets for n entities sharing one tile (n ≤ 16).
 *   1      → dead centre
 *   2–6    → evenly spaced on a small ring
 *   7–16   → a square grid (3×3 or 4×4) filling the middle of the tile
 */
export function entityOffsets(n: number): [number, number][] {
  if (n <= 1) return [[0, 0]];
  if (n <= 6) {
    const r = 0.22;
    return Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n - Math.PI / 4;
      return [r * Math.cos(a), r * Math.sin(a)] as [number, number];
    });
  }
  const side = Math.ceil(Math.sqrt(n));   // 3 for 7–9, 4 for 10–16
  const span = 0.62;                      // fraction of the tile the grid covers
  const step = span / (side - 1);
  return Array.from({ length: n }, (_, i) => {
    const c = i % side;
    const r = Math.floor(i / side);
    return [-span / 2 + c * step, -span / 2 + r * step] as [number, number];
  });
}

/** Cube scale for a tile holding n entities. */
export function entitySize(n: number): number {
  if (n <= 1) return 1;
  if (n <= 4) return 0.6;
  if (n <= 6) return 0.5;
  if (n <= 9) return 0.4;
  return 0.32;
}

/** Above this many entities in a tile, names are only shown for the active
 *  or moving entity — otherwise the labels pile on top of each other. */
const LABEL_CROWD_LIMIT = 6;

export interface EntityHit extends Box {
  entityId: string;
  zoneId: string;
}

/**
 * Clears `layer` and draws every entity in every zone, back-to-front.
 * The entity being moved (if any) is drawn faded with a bright outline.
 * Returns hit boxes in draw order — test them in reverse so the cube drawn
 * on top wins.
 */
export function drawEntities(
  layer: PIXI.Container,
  zones: CombatZone[],
  entities: Record<string, CombatEntity>,
  movingEntityId: string | null,
  activeEntityId: string | null = null
): EntityHit[] {
  for (const child of layer.removeChildren()) child.destroy();

  const placed: {
    entity: CombatEntity; zoneId: string; col: number; row: number;
    size: number; crowded: boolean;
  }[] = [];

  for (const zone of zones) {
    const ids = zone.entityIds.filter(id => entities[id]);
    const offsets = entityOffsets(ids.length);
    const size = entitySize(ids.length);
    ids.forEach((id, i) => placed.push({
      entity: entities[id],
      zoneId: zone.id,
      col: zone.position.x + offsets[i][0],
      row: zone.position.y + offsets[i][1],
      size,
      crowded: ids.length > LABEL_CROWD_LIMIT,
    }));
  }

  // Painter's order: furthest from the viewer first
  placed.sort((a, b) => (a.col + a.row) - (b.col + b.row));

  const hits: EntityHit[] = [];
  for (const p of placed) {
    const moving = p.entity.id === movingEntityId;
    const active = p.entity.id === activeEntityId;
    const g = new PIXI.Graphics();

    // Turn marker: a gold diamond ring on the ground under the active entity
    if (active) {
      const cx = isoX(p.col, p.row);
      const cy = isoY(p.col, p.row);
      const rw = (TW / 4) * p.size * 1.6;
      const rh = (TH / 4) * p.size * 1.6;
      g.poly([cx, cy - rh,  cx + rw, cy,  cx, cy + rh,  cx - rw, cy])
        .fill({ color: COL.activeTurn, alpha: 0.18 })
        .stroke({ color: COL.activeTurn, width: 2 });
    }

    const box = drawCube(g, p.col, p.row, {
      size: p.size,
      alpha: moving ? 0.35 : 1,
      selected: moving,
      takenOut: p.entity.isTakenOut,
    });
    layer.addChild(g);

    if (p.crowded && !active && !moving) {
      hits.push({ ...box, entityId: p.entity.id, zoneId: p.zoneId });
      continue;
    }

    const label = new PIXI.Text({
      text: p.entity.name,
      style: {
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: p.size < 1 ? 9 : 11,
        fill: moving || active ? COL.selected : 0xE8E3D3,
      },
    });
    label.anchor.set(0.5, 1);
    label.x = isoX(p.col, p.row);
    label.y = box.y0 - 4;
    label.alpha = moving ? 0.8 : 1;
    layer.addChild(label);

    hits.push({ ...box, entityId: p.entity.id, zoneId: p.zoneId });
  }
  return hits;
}

// ── Move-target indicator ─────────────────────────────────────────────────────

export type MoveTargetState =
  | "valid"     // can move here
  | "current"   // the entity's own zone
  | "full"      // zone at capacity
  | "far"       // costs more shifts than the entity has left
  | "turn"      // combat running and it isn't this entity's turn
  | "blocked";  // no route — walls in the way

/**
 * Redraws the hover graphic shown while moving an entity: an outlined,
 * lightly-filled tile, plus a translucent "ghost" cube where the entity
 * will land when the drop is allowed.
 *   valid   — gold, ghost cube shown
 *   current — grey: the entity's own zone (dropping cancels)
 *   full    — red: zone already holds the maximum number of entities
 *   far     — orange: not enough movement shifts left
 *   turn    — orange: not this entity's turn
 *   blocked — grey: walls cut the zone off
 */
export function drawMoveTarget(
  g: PIXI.Graphics,
  zone: CombatZone | null,
  state: MoveTargetState
): void {
  g.clear();
  if (!zone) return;
  const { x: col, y: row } = zone.position;
  const cx = isoX(col, row);
  const cy = isoY(col, row);
  const hw = TW / 2;
  const hh = TH / 2;
  const colour =
    state === "valid" ? COL.moveTarget :
    state === "full"  ? COL.moveFull   :
    state === "far" || state === "turn" ? COL.moveFar : COL.moveInvalid;

  g.poly([cx, cy - hh,  cx + hw, cy,  cx, cy + hh,  cx - hw, cy])
    .fill({ color: colour, alpha: state === "current" ? 0.06 : 0.14 })
    .stroke({ color: colour, width: 2 });

  if (state === "valid") drawCube(g, col, row, { alpha: 0.3 });
}

// ── Tile layer redraw ─────────────────────────────────────────────────────────

/**
 * Replaces the tile Graphics layer at index 0 of a world container.
 * Called when the highlighted edge or any border changes so the canvas
 * updates without reinitialising the whole Pixi application.
 */
export function redrawTiles(
  world: PIXI.Container,
  zones: CombatZone[],
  centreCol: number,
  centreRow: number,
  selectedZoneId: string | null,
  highlightEdge: CardinalDir | null
): void {
  const old = world.getChildAt(0) as PIXI.Graphics;
  world.removeChildAt(0);
  old.destroy();

  const g = new PIXI.Graphics();
  const sorted = [...zones].sort(
    (a, b) => (a.position.x + a.position.y) - (b.position.x + b.position.y)
  );

  for (const zone of sorted) {
    const c = zone.position.x;
    const r = zone.position.y;
    const isCentre   = c === centreCol && r === centreRow;
    const isSelected = zone.id === selectedZoneId;
    drawTile(g, c, r, isCentre, isSelected ? highlightEdge : null);
  }
  drawBorders(g, zones);

  world.addChildAt(g, 0);
}

/**
 * Jutsu on the board (combat.md → Zone effects / Constructs). Zone effects
 * tint their zones (ochre when they hurt); barriers draw an inset diamond
 * ring with "Name ■■□" (its stress track) at the tile's top corner;
 * persistent jutsu (Water Whip) just get a label. `ground` sits below the
 * cubes, `labels` above them. Several on one zone stack their labels.
 */
export function drawBoardJutsu(
  ground: PIXI.Graphics, labels: PIXI.Container,
  zones: CombatZone[], effects: ActiveZoneEffect[], constructs: ActiveConstruct[],
): void {
  ground.clear();
  for (const c of labels.removeChildren()) c.destroy();
  const byId = new Map(zones.map(z => [z.id, z]));
  const stack = new Map<string, number>();
  const label = (z: CombatZone, text: string, colour: number) => {
    const n = stack.get(z.id) ?? 0;
    stack.set(z.id, n + 1);
    const t = new PIXI.Text({
      text,
      style: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 9, fill: colour, align: "center" },
    });
    t.anchor.set(0.5, 1);
    t.x = isoX(z.position.x, z.position.y);
    t.y = isoY(z.position.x, z.position.y) - TH / 2 - 2 - n * 11;
    labels.addChild(t);
  };
  const diamond = (z: CombatZone, inset: number) => {
    const cx = isoX(z.position.x, z.position.y), cy = isoY(z.position.x, z.position.y);
    const w = TW / 2 - inset, h = TH / 2 - inset / 2;
    return [cx, cy - h, cx + w, cy, cx, cy + h, cx - w, cy];
  };

  for (const e of effects) {
    const hurts = e.hazardStress > 0 || e.hazardAttack != null;
    const colour = hurts ? COL.zoneHazard : COL.zoneEffect;
    e.zoneIds.forEach((id, i) => {
      const z = byId.get(id);
      if (!z) return;
      ground.poly(diamond(z, 0)).fill({ color: colour, alpha: 0.16 }).stroke({ color: colour, width: 1, alpha: 0.5 });
      if (i === 0) label(z, e.name, colour);
    });
  }
  for (const c of constructs) {
    const z = byId.get(c.zoneId);
    if (!z) continue;
    if (c.kind === "barrier") {
      const left = c.boxes.filter(b => !b).length;
      const colour = left > 0 ? COL.construct : COL.constructBroken;
      ground.poly(diamond(z, 10)).stroke({ color: colour, width: 2.5, alpha: 0.85 });
      label(z, `${c.name} ${c.boxes.map(b => (b ? "■" : "□")).join("")}`, colour);
    } else if (c.kind === "object") {
      // A scene object: a label with its boxes, no shielding ring (it shields nobody)
      label(z, `${c.name} ${c.boxes.map(b => (b ? "■" : "□")).join("")}`, COL.construct);
    } else {
      label(z, c.name, COL.construct);
    }
  }
}
