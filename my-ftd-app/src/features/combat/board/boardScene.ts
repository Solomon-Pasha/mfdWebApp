// ---------------------------------------------------------------------------
// boardScene.ts
// The live isometric board: a Pixi canvas that draws a combat and turns
// clicks into events. No React in here — hooks/useBoardScene.ts creates one
// per combat, hands it fresh data (setSession, setTargeting, setGridMode)
// and listens through BoardEvents, so refreshing the session never resets
// the pan and zoom.
//
//   left-drag / wheel   pan / zoom (panZoom.ts)
//   left-click          cancels a move or targeting
//   right-click         moving: drop here (moveMode.ts) · targeting: pick it ·
//                       a cube: select it (before combat, or with Shift as a
//                       GM move, also picks it up) · a zone: inspect it
// ---------------------------------------------------------------------------

import * as PIXI from "pixi.js";
import { areaSplash, type Splash, type Targeting } from "../lib/targeting";
import type { CardinalDir, CombatEntity, CombatSession, CombatZone, PanelKind } from "../lib/types";
import { activeEntityOf, zoneOf } from "../lib/zones";
import {
  drawBoardJutsu, drawEntities, drawSplash, drawZoneHighlights, pointInTile, redrawTiles, type EntityHit,
} from "./isoRenderer";
import { buildLayers } from "./layers";
import { createMoveMode, type MoveHover, type MoveState, type RouteInfo } from "./moveMode";
import { budgetApplies } from "./movement";
import { addPanZoom } from "./panZoom";

/** What the board tells the page. */
export interface BoardEvents {
  onPointer: (x: number, y: number) => void;
  onNotice: (text: string, tone: "warn" | "error") => void;
  /** A zone was right-clicked (or something closed its panel: null). */
  onPanel: (panel: PanelKind | null) => void;
  onSelectUnit: (entityId: string) => void;
  onMoving: (move: MoveState | null) => void;
  onMoveHover: (hover: MoveHover | null) => void;
  onRoute: (route: RouteInfo | null) => void;
  /** Sends a move to the server, then refreshes the session. */
  onMove: (entityId: string, zoneId: string, force: boolean) => Promise<unknown>;
  onSplash: (splash: Splash | null) => void;
  onPickUnit: (entityId: string) => void;
  onPickArea: (zoneId: string, unitId: string | null) => void;
  onPickZone: (zoneId: string) => void;
  onCancelTargeting: () => void;
}

/** What is on the board now. */
export interface BoardState {
  session: CombatSession;
  /** The session's zones, except while a move waits for the server. */
  zones: CombatZone[];
  entities: Record<string, CombatEntity>;
  /** Where each cube was drawn, for clicks. */
  hits: EntityHit[];
  activeId: string | null;
  targeting: Targeting | null;
  gridMode: boolean;
}

export interface BoardScene {
  setSession: (session: CombatSession) => void;
  setTargeting: (targeting: Targeting | null, reach: CombatZone[]) => void;
  setGridMode: (on: boolean) => void;
  /** Borders, and the edge being edited in the zone panel. */
  drawTiles: (zoneId: string | null, edge: CardinalDir | null) => void;
  /** Picks a unit up — the skills panel's Move button. */
  startMove: (entityId: string) => void;
  cancelMove: () => void;
}

/** Builds the board in `mount`; aborting `signal` takes it down again.
 *  `events` is called each time, so handlers are never stale. */
export async function createBoardScene(
  mount: HTMLElement, session: CombatSession, events: () => BoardEvents, signal: AbortSignal,
): Promise<BoardScene | null> {
  const width = mount.clientWidth || 800, height = mount.clientHeight || 600;
  const app = new PIXI.Application();
  await app.init({
    width, height,
    background: 0x15151A,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    resizeTo: mount,
  });
  if (signal.aborted) { app.destroy(true); return null; }

  const canvas = app.canvas as HTMLCanvasElement;
  mount.replaceChildren(canvas);
  const layers = buildLayers(app, session.zones, width, height);
  const { world } = layers;
  const board: BoardState = {
    session, zones: session.zones, entities: session.entities, hits: [],
    activeId: activeEntityOf(session), targeting: null, gridMode: false,
  };
  const move = createMoveMode({
    app, layers, board, signal, redrawUnits,
    // Picking a unit up or dropping it also changes the cursor
    events: () => ({ ...events(), onMoving: m => { events().onMoving(m); updateCursor(); } }),
  });
  const pointer = { x: 0, y: 0 };

  // ── Drawing ──────────────────────────────────────────────────────────────

  function redrawUnits() {
    const zones = board.zones.map(z => ({ ...z, entityIds: z.entityIds.filter(e => !move.isHopping(e)) }));
    board.hits = drawEntities(layers.unitLayer, zones, board.entities, move.current()?.entityId ?? null, board.activeId);
  }

  const idleCursor = () => (move.current() || board.targeting ? "crosshair" : "grab");
  function updateCursor() { canvas.style.cursor = idleCursor(); }
  updateCursor();

  // Area targeting: what the hovered spot would catch, from the first pointer
  // move on. Redrawn only when the spot changes.
  let splashKey: string | null = null;
  function updateSplash(force = false) {
    if (!board.targeting?.area) return;
    const { zone, unit } = under(pointer);
    const key = `${zone?.id ?? ""}|${unit?.entityId ?? ""}`;
    if (key === splashKey && !force) return;
    splashKey = key;
    const splash = areaSplash(board.session, board.targeting, zone, unit?.entityId ?? null);
    drawSplash(layers.splashG, layers.splashRingG, splash?.zone ?? null,
      board.hits.filter(h => splash?.ids.includes(h.entityId)), splash?.ok ?? false);
    events().onSplash(splash);
  }

  function clearSplash() {
    splashKey = null;
    drawSplash(layers.splashG, layers.splashRingG, null, [], false);
    events().onSplash(null);
  }

  // ── What is under the pointer ────────────────────────────────────────────

  function toWorld({ x, y }: { x: number; y: number }) {
    const rect = canvas.getBoundingClientRect();
    return { x: (x - rect.left - world.x) / world.scale.x, y: (y - rect.top - world.y) / world.scale.y };
  }

  function zoneAt(client: { x: number; y: number }): CombatZone | undefined {
    const { x, y } = toWorld(client);
    return board.zones.find(z => pointInTile(x, y, z.position.x, z.position.y));
  }

  /** The cube there (the one in front), and the zone: the cube's own, since
   *  a cube stands taller than its tile. */
  function under(client: { x: number; y: number }): { unit?: EntityHit; zone?: CombatZone } {
    const { x, y } = toWorld(client);
    const unit = [...board.hits].reverse().find(h => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
    return { unit, zone: unit ? zoneOf(board.zones, unit.entityId) : zoneAt(client) };
  }

  function track(e: MouseEvent) {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    events().onPointer(e.clientX, e.clientY);
  }

  // ── Input ────────────────────────────────────────────────────────────────

  addPanZoom(canvas, world, {
    signal, idleCursor,
    onWheel: move.scrollRoute,
    onClick: () => {
      move.cancel();
      if (board.targeting) events().onCancelTargeting();
    },
  });

  canvas.addEventListener("pointermove", e => {
    track(e);
    if (move.current()) move.hover(zoneAt(pointer));
    else updateSplash();
  }, { signal });

  canvas.addEventListener("pointerleave", () => move.hover(undefined), { signal });

  canvas.addEventListener("contextmenu", e => {
    e.preventDefault();
    track(e);
    const tile = zoneAt(pointer);
    if (move.current()) {
      if (tile) move.drop(tile, e.shiftKey);   // off the map: keep moving
      return;
    }
    const { unit, zone } = under(pointer);
    if (board.targeting) pickTarget(board.targeting, tile, zone, unit);
    else if (unit) selectUnit(unit, tile, e.shiftKey);
    else inspect(tile);
  }, { signal });

  function pickTarget(t: Targeting, tile: CombatZone | undefined, zone: CombatZone | undefined, unit: EntityHit | undefined) {
    if (t.castZone) { if (tile) events().onPickZone(tile.id); return; }
    if (t.area) { if (zone) events().onPickArea(zone.id, unit?.entityId ?? null); return; }
    if (unit) { events().onPickUnit(unit.entityId); return; }
    // A zone holding one other unit means that unit; a buff on your own
    // zone with nobody else there means yourself
    const others = tile?.entityIds.filter(id => id !== t.entityId) ?? [];
    if (others.length === 1) events().onPickUnit(others[0]);
    else if (t.buff && others.length === 0 && tile?.entityIds.includes(t.entityId)) events().onPickUnit(t.entityId);
    else events().onNotice(others.length > 1 ? "Right-click the unit's cube to choose who to target." : "No one there to target.", "warn");
  }

  function selectUnit(unit: EntityHit, tile: CombatZone | undefined, shift: boolean) {
    events().onSelectUnit(unit.entityId);
    // During combat, moving starts from the skills panel's Move button; a
    // plain right-click just selects the unit. Shift = GM move.
    const inCombat = budgetApplies(board.session);
    if (!inCombat || shift) pickUp(unit.entityId, unit.zoneId, tile, inCombat);
  }

  function inspect(tile: CombatZone | undefined) {
    if (!tile) { events().onPanel(null); return; }
    const entities = tile.entityIds.map(id => board.entities[id]).filter(Boolean);
    const at = { zone: tile, x: pointer.x, y: pointer.y };
    events().onPanel(entities.length === 0 ? { kind: "zone", ...at } : { kind: "picker", entities, ...at });
  }

  function pickUp(entityId: string, fromZoneId: string, over: CombatZone | undefined, gm?: boolean) {
    events().onPanel(null);
    move.begin({ entityId, name: board.entities[entityId]?.name ?? "Entity", fromZoneId, gm }, over);
  }

  // ── Updates from the page ────────────────────────────────────────────────

  function setSession(next: CombatSession) {
    board.session = next;
    board.zones = next.zones;
    board.entities = next.entities;
    board.activeId = activeEntityOf(next);
    redrawUnits();
    drawBoardJutsu(layers.jutsuG, layers.jutsuLabels, next.zones, next.zoneEffects ?? [], next.constructs ?? []);
    move.refresh();
    if (splashKey !== null) updateSplash(true);
  }
  setSession(session);

  signal.addEventListener("abort", () => app.destroy(true, { children: true }), { once: true });

  return {
    setSession,
    setTargeting(targeting, reach) {
      drawZoneHighlights(layers.rangeG, reach);
      if (targeting === board.targeting) return;   // only the board changed
      board.targeting = targeting;
      clearSplash();
      updateCursor();
    },
    setGridMode(on) {
      board.gridMode = on;
      move.refresh();
    },
    drawTiles: (zoneId, edge) =>
      redrawTiles(world, board.zones, layers.centreCol, layers.centreRow, zoneId, zoneId ? edge : null),
    startMove(entityId) {
      const zone = zoneOf(board.zones, entityId);
      if (zone) pickUp(entityId, zone.id, zoneAt(pointer));
      else events().onNotice("That unit isn't on the board.", "error");
    },
    cancelMove: move.cancel,
  };
}
