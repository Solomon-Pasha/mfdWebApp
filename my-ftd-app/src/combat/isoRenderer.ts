// ---------------------------------------------------------------------------
// combat/isoRenderer.ts
// Isometric projection math and Pixi.js drawing primitives.
//
// Coordinate system:
//   World grid (col, row) → screen (x, y):
//     screenX = (col - row) * (TW / 2)
//     screenY = (col + row) * (TH / 2)
//   TH = TW / 2 gives the classic 2:1 isometric ratio.
// ---------------------------------------------------------------------------

import * as PIXI from "pixi.js";
import type { CardinalDir } from "./types";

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

// ── Cube drawing ─────────────────────────────────────────────────────────────

/**
 * Draws an isometric cube centred on the tile at (col, row).
 * The cube footprint is half the tile width and height, so it fits neatly
 * inside the diamond. Three faces are drawn (top, left, right) with
 * distinct shades to convey depth without textures.
 */
export function drawCube(
  g: PIXI.Graphics,
  col: number,
  row: number
): void {
  const cx = isoX(col, row);
  const cy = isoY(col, row);
  const hw = TW / 4;
  const hh = TH / 4;
  const ch = CUBE_H;

  // Top face
  g.poly([cx, cy - ch - hh,  cx + hw, cy - ch,  cx, cy - ch + hh,  cx - hw, cy - ch])
    .fill({ color: COL.cubeTop })
    .stroke({ color: 0x000000, alpha: 0.4, width: 1 });

  // Left face
  g.poly([cx - hw, cy - ch,  cx, cy - ch + hh,  cx, cy + hh,  cx - hw, cy])
    .fill({ color: COL.cubeLeft })
    .stroke({ color: 0x000000, alpha: 0.4, width: 1 });

  // Right face
  g.poly([cx, cy - ch + hh,  cx + hw, cy - ch,  cx + hw, cy,  cx, cy + hh])
    .fill({ color: COL.cubeRight })
    .stroke({ color: 0x000000, alpha: 0.4, width: 1 });
}

// ── Tile layer redraw ─────────────────────────────────────────────────────────

/**
 * Replaces the tile Graphics layer at index 0 of a world container.
 * Called when the highlighted edge changes so the canvas updates without
 * reinitialising the whole Pixi application.
 */
export function redrawTiles(
  world: PIXI.Container,
  zones: { id: string; position: { x: number; y: number } }[],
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

  world.addChildAt(g, 0);
}
