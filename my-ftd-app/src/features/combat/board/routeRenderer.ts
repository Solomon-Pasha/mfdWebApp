// ---------------------------------------------------------------------------
// routeRenderer.ts
// Draws grid movement (rules: Movement): the arrow along the route a unit
// would take, and the cube hopping zone to zone when it moves.
// ---------------------------------------------------------------------------

import * as PIXI from "pixi.js";
import type { CombatZone } from "../lib/types";
import { isoX, isoY } from "./isoRenderer";

const STEP_MS          = 170;    // animation time per zone step…
const MAX_ANIM_MS      = 1400;   // …capped for long routes
const HOP_HEIGHT       = 7;      // px the cube lifts between zones

/** A route the unit can take, and one it can't afford / isn't its turn for. */
export const ARROW_COLOUR = 0xE8C27A;
export const ARROW_OVER   = 0xD97A4A;

const ARROW_OUTLINE    = 0x15151A;
const ARROW_HEAD_LEN   = 12;
const ARROW_HEAD_WIDTH = 12;

const CUBE_TOP   = 0xC4473E;
const CUBE_LEFT  = 0xA8332B;
const CUBE_RIGHT = 0x7E2620;
/** Cube bounds relative to its zone's centre, in world pixels. */
export interface CubeBox { dx0: number; dx1: number; dy0: number; dy1: number; }

export const DEFAULT_CUBE_BOX: CubeBox = { dx0: -12, dx1: 12, dy0: -30, dy1: 6 };

export function tileCentre(z: CombatZone) {
  return { x: isoX(z.position.x, z.position.y), y: isoY(z.position.x, z.position.y) };
}

export function drawPathArrow(g: PIXI.Graphics, path: CombatZone[], colour = ARROW_COLOUR) {
  g.clear();
  if (path.length < 2) return;

  const pts  = path.map(tileCentre);
  const tip  = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const len  = Math.hypot(tip.x - prev.x, tip.y - prev.y) || 1;
  const ux = (tip.x - prev.x) / len;
  const uy = (tip.y - prev.y) / len;

  // Stop the shaft where the arrowhead begins so it doesn't poke through
  const base  = { x: tip.x - ux * ARROW_HEAD_LEN, y: tip.y - uy * ARROW_HEAD_LEN };
  const shaft = [...pts.slice(0, -1), base];
  const trace = () => {
    g.moveTo(shaft[0].x, shaft[0].y);
    for (const p of shaft.slice(1)) g.lineTo(p.x, p.y);
  };

  // Dark outline first, then the gold line on top, for contrast on any tile
  trace();
  g.stroke({ width: 7, color: ARROW_OUTLINE, alpha: 0.55, cap: "round", join: "round" });
  trace();
  g.stroke({ width: 3, color: colour, alpha: 0.95, cap: "round", join: "round" });

  const hw = ARROW_HEAD_WIDTH / 2;
  g.poly([
    tip.x, tip.y,
    base.x - uy * hw, base.y + ux * hw,
    base.x + uy * hw, base.y - ux * hw,
  ])
    .fill({ color: colour, alpha: 0.95 })
    .stroke({ width: 1.5, color: ARROW_OUTLINE, alpha: 0.55 });

  // Small dot marking where the route starts
  g.circle(pts[0].x, pts[0].y, 3.5).fill({ color: colour, alpha: 0.95 });
}

function drawGhostCube(g: PIXI.Graphics, cx: number, cy: number, box: CubeBox) {
  const x0 = cx + box.dx0, x1 = cx + box.dx1;
  const y0 = cy + box.dy0, y1 = cy + box.dy1;
  const mid = (x0 + x1) / 2;
  const q   = (x1 - x0) / 4;   // 2:1 isometric top face

  g.clear();
  g.poly([x0, y0 + q, mid, y0 + 2 * q, mid, y1, x0, y1 - q]).fill(CUBE_LEFT);
  g.poly([x1, y0 + q, mid, y0 + 2 * q, mid, y1, x1, y1 - q]).fill(CUBE_RIGHT);
  g.poly([mid, y0, x1, y0 + q, mid, y0 + 2 * q, x0, y0 + q]).fill(CUBE_TOP);
}

/** Hops a stand-in cube along a route; ends early if the board goes away. */
export function animateCube(app: PIXI.Application, layer: PIXI.Container, path: CombatZone[], box: CubeBox, signal: AbortSignal): Promise<void> {
  const points = path.map(tileCentre);
  const segs   = points.length - 1;
  const total  = Math.min(STEP_MS, MAX_ANIM_MS / segs) * segs;
  const ghost  = new PIXI.Graphics();
  layer.addChild(ghost);
  drawGhostCube(ghost, points[0].x, points[0].y, box);

  return new Promise(resolve => {
    let elapsed = 0;
    const tick = (ticker: PIXI.Ticker) => {
      if (signal.aborted) { resolve(); return; }   // the app took its ticker with it
      elapsed += ticker.deltaMS;
      const t = Math.min(1, elapsed / total);
      // Ease in/out over the whole route, with a small hop per zone
      const f     = (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2) * segs;
      const i     = Math.min(segs - 1, Math.floor(f));
      const local = f - i;
      const a = points[i], b = points[i + 1];
      const hop = Math.sin(local * Math.PI) * HOP_HEIGHT;
      drawGhostCube(ghost, a.x + (b.x - a.x) * local, a.y + (b.y - a.y) * local - hop, box);
      if (t >= 1) { app.ticker.remove(tick); ghost.destroy(); resolve(); }
    };
    app.ticker.add(tick);
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}
