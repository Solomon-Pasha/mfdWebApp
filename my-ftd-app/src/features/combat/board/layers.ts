// ---------------------------------------------------------------------------
// layers.ts
// The board's Pixi layers, bottom to top. Everything sits in `world`, which
// pans (position) and zooms (scale).
// ---------------------------------------------------------------------------

import * as PIXI from "pixi.js";
import type { CombatZone } from "../lib/types";
import { COL, TH, drawBorders, drawTile, isoX, isoY } from "./isoRenderer";

export type BoardLayers = ReturnType<typeof buildLayers>;

export function buildLayers(app: PIXI.Application, zones: CombatZone[], width: number, height: number) {
  const centreCol = Math.floor(Math.max(...zones.map(z => z.position.x)) / 2);
  const centreRow = Math.floor(Math.max(...zones.map(z => z.position.y)) / 2);

  const world = new PIXI.Container();
  app.stage.addChild(world);
  world.x = width  / 2 - isoX(centreCol, centreRow);
  world.y = height / 2 - isoY(centreCol, centreRow);
  const add = <T extends PIXI.Container>(layer: T): T => world.addChild(layer);

  // Tiles: must stay at world child index 0 for redrawTiles
  const sorted = [...zones].sort((a, b) => (a.position.x + a.position.y) - (b.position.x + b.position.y));
  const tiles = add(new PIXI.Graphics());
  for (const { position: { x, y } } of sorted)
    drawTile(tiles, x, y, x === centreCol && y === centreRow, null);
  drawBorders(tiles, zones);

  for (const { label, position: { x, y } } of sorted) {
    const text = add(new PIXI.Text({
      text: label,
      style: {
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: 10,
        fill: x === centreCol && y === centreRow ? COL.labelCenter : COL.label,
        align: "center",
      },
    }));
    text.anchor.set(0.5, 0.5);
    text.x = isoX(x, y);
    text.y = isoY(x, y) + TH / 4;
  }

  return {
    world, centreCol, centreRow,
    /** Zone effects / barriers on the ground (their names go above the cubes). */
    jutsuG: add(new PIXI.Graphics()),
    /** The zone a moving unit would drop into. */
    moveTargetG: add(new PIXI.Graphics()),
    /** Zones in range of the chosen ability. */
    rangeG: add(new PIXI.Graphics()),
    /** Area targeting: the hovered zone's splash. */
    splashG: add(new PIXI.Graphics()),
    /** Grid-movement route. */
    arrowG: add(new PIXI.Graphics()),
    unitLayer: add(new PIXI.Container()),
    /** Cubes hopping along a route are drawn here instead. */
    animLayer: add(new PIXI.Container()),
    /** Area targeting: rings round the units the splash would catch. */
    splashRingG: add(new PIXI.Graphics()),
    jutsuLabels: add(new PIXI.Container()),
  };
}
