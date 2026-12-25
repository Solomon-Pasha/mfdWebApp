// ---------------------------------------------------------------------------
// moveMode.ts
// Moving a unit on the board (rules: Movement). While a unit is picked up,
// the hovered zone shows whether it can go there and at what cost: each zone
// costs 1 + Border along the cheapest route, and in combat a unit spends its
// own shifts on its own turn. GM moves and moves before combat are free.
//
// Grid movement (G): an arrow shows the route, zone to zone. When several
// cost the same, the wheel cycles through them (Ctrl+wheel still zooms). On
// drop the cube hops along the chosen one. The server gets the same single
// move request either way, and has the last word.
// ---------------------------------------------------------------------------

import type * as PIXI from "pixi.js";
import { MAX_ENTITIES_PER_ZONE, type CombatZone } from "../lib/types";
import type { BoardEvents, BoardState } from "./boardScene";
import { drawMoveTarget, type MoveTargetState } from "./isoRenderer";
import type { BoardLayers } from "./layers";
import { budgetApplies, cheapestCost, findCheapestPaths } from "./movement";
import { animateCube, ARROW_COLOUR, ARROW_OVER, DEFAULT_CUBE_BOX, drawPathArrow, tileCentre } from "./routeRenderer";

const MAX_PATHS  = 5000;   // an 8×8 corner-to-corner move has 3432
const WHEEL_STEP = 60;     // accumulated wheel delta per path change

export interface MoveState {
  entityId: string;
  name: string;
  fromZoneId: string;
  /** GM move (shift + right-click during combat): ignores turn and budget, costs nothing. */
  gm?: boolean;
}

interface TargetInfo {
  state: MoveTargetState;
  /** Cheapest route cost in shifts (null = no route). */
  cost: number | null;
  /** Shifts left this round (null = budget not in force). */
  remaining: number | null;
}

export interface MoveHover extends TargetInfo {
  label: string;
  /** Units currently in the hovered zone. */
  count: number;
}

export interface RouteInfo {
  /** Which of the equally cheap routes is shown. */
  index: number;
  /** 0 when the target can't be reached over the grid. */
  count: number;
  steps: number;
}

interface Context {
  app: PIXI.Application;
  layers: BoardLayers;
  /** Shared with the scene; a move updates `zones` before the server answers. */
  board: BoardState;
  events: () => BoardEvents;
  signal: AbortSignal;
  redrawUnits: () => void;
}

export type MoveMode = ReturnType<typeof createMoveMode>;

export function createMoveMode({ app, layers, board, events, signal, redrawUnits }: Context) {
  let moving: MoveState | null = null;
  let hoverZone: CombatZone | undefined;
  let route: { targetId: string; paths: CombatZone[][]; index: number; affordable: boolean } | null = null;
  let wheel = 0;
  // Hidden from the unit layer while they hop, so a refresh can't show them early
  const animating = new Set<string>();

  function set(m: MoveState | null) {
    moving = m;
    events().onMoving(m);
    redrawUnits();
  }

  function begin(m: MoveState, over: CombatZone | undefined) {
    set(m);
    hover(over, true);
  }

  function cancel() {
    if (!moving) return;
    hoverZone = undefined;
    layers.moveTargetG.clear();
    events().onMoveHover(null);
    setRoute(null);
    set(null);
  }

  // ── Where can it go ──────────────────────────────────────────────────────

  function targetInfo(zone: CombatZone, m: MoveState): TargetInfo {
    const none = { cost: null, remaining: null };
    if (zone.id === m.fromZoneId) return { state: "current", ...none };
    if (zone.entityIds.length >= MAX_ENTITIES_PER_ZONE) return { state: "full", ...none };

    const cost = cheapestCost(board.zones, m.fromZoneId, zone.id);
    // Setup / GM move: free placement (grid mode still needs a route to animate)
    if (!budgetApplies(board.session) || m.gm)
      return { state: cost === null && board.gridMode ? "blocked" : "valid", cost, remaining: null };

    const remaining = board.entities[m.entityId]?.movementRemaining ?? 0;
    const state = cost === null ? "blocked"
      : board.activeId !== m.entityId ? "turn"
      : cost > remaining ? "far" : "valid";
    return { state, cost, remaining };
  }

  function hover(zone: CombatZone | undefined, force = false) {
    if (!moving || (zone?.id === hoverZone?.id && !force)) return;
    hoverZone = zone;
    const info = zone ? targetInfo(zone, moving) : null;
    const state = info?.state ?? "current";
    drawMoveTarget(layers.moveTargetG, zone ?? null, state);
    events().onMoveHover(zone && info ? { ...info, label: zone.label, count: zone.entityIds.length } : null);
    // Preview a route to any zone there is one to; orange if unaffordable
    const routable = state === "valid" || state === "far" || state === "turn";
    updateRoute(routable ? zone : undefined, state === "valid");
  }

  // ── Grid route ───────────────────────────────────────────────────────────

  function setRoute(r: typeof route) {
    route = r;
    const path = r?.paths[r.index];
    if (path) drawPathArrow(layers.arrowG, path, r!.affordable ? ARROW_COLOUR : ARROW_OVER);
    else layers.arrowG.clear();
    events().onRoute(!r ? null
      : path ? { index: r.index, count: r.paths.length, steps: path.length - 1 }
      : { index: 0, count: 0, steps: 0 });
  }

  function updateRoute(target: CombatZone | undefined, affordable: boolean) {
    wheel = 0;
    if (!target || !moving || !board.gridMode) { setRoute(null); return; }
    const { paths } = findCheapestPaths(board.zones, moving.fromZoneId, target.id, MAX_PATHS);
    // Keep the chosen route if only the budget changed
    const keep = route?.targetId === target.id ? route.index : 0;
    setRoute({ targetId: target.id, paths, index: Math.min(keep, Math.max(0, paths.length - 1)), affordable });
  }

  /** The wheel picks between equally cheap routes; true if it did. */
  function scrollRoute(e: WheelEvent): boolean {
    if (!moving || !board.gridMode || e.ctrlKey || !route || route.paths.length < 2) return false;
    wheel += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    if (Math.abs(wheel) >= WHEEL_STEP) {
      const n = route.paths.length;
      setRoute({ ...route, index: (route.index + Math.sign(wheel) + n) % n });
      wheel = 0;
    }
    return true;
  }

  // ── Dropping it ──────────────────────────────────────────────────────────

  /** Right-click on a zone in move mode. Refusals stay in move mode so
   *  another zone can be picked; Shift is the GM's override. */
  function drop(target: CombatZone, shift: boolean) {
    const m = moving;
    if (!m) return;
    if (target.id === m.fromZoneId) { cancel(); return; }
    const force = shift || !!m.gm;
    const refusal = refusalMessage(targetInfo(target, m), target, m.name, force);
    if (refusal) { events().onNotice(refusal, "warn"); return; }

    if (board.gridMode) {
      const path = route?.targetId === target.id
        ? route.paths[route.index]
        : findCheapestPaths(board.zones, m.fromZoneId, target.id, MAX_PATHS).paths[0];
      if (path) { void moveAlong(m.entityId, path, force); return; }
      if (!force) { events().onNotice(`No grid route to ${target.label}.`, "error"); return; }
      // Forced past walls: place directly
    }
    void place(m.entityId, target, force);
  }

  /** Shows the unit in its new zone at once; the refresh after the request
   *  puts it back if the server refused. */
  function place(entityId: string, to: CombatZone, force: boolean): Promise<unknown> {
    board.zones = board.zones.map(z => {
      const rest = z.entityIds.filter(e => e !== entityId);
      return { ...z, entityIds: z.id === to.id ? [...rest, entityId] : rest };
    });
    cancel();
    return events().onMove(entityId, to.id, force);
  }

  async function moveAlong(entityId: string, path: CombatZone[], force: boolean) {
    const dest = path[path.length - 1];
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      await place(entityId, dest, force);
      return;
    }
    // Size and offset the animated cube from the real one's hit box
    const start = tileCentre(path[0]);
    const hit   = board.hits.find(h => h.entityId === entityId);
    const box   = hit
      ? { dx0: hit.x0 - start.x, dx1: hit.x1 - start.x, dy0: hit.y0 - start.y, dy1: hit.y1 - start.y }
      : DEFAULT_CUBE_BOX;

    animating.add(entityId);
    void place(entityId, dest, force);   // sent straight away, hops meanwhile
    await animateCube(app, layers.animLayer, path, box, signal);
    if (signal.aborted) return;
    animating.delete(entityId);
    redrawUnits();
  }

  window.addEventListener("keydown", e => { if (e.key === "Escape") cancel(); }, { signal });

  return {
    current: () => moving,
    isHopping: (entityId: string) => animating.has(entityId),
    begin, cancel, hover, scrollRoute, drop,
    /** The budget, turn, borders or grid mode changed under a move. */
    refresh: () => hover(board.zones.find(z => z.id === hoverZone?.id), true),
  };
}

/** Why a drop is refused, or null. A full zone refuses even the GM. */
function refusalMessage({ state, cost, remaining }: TargetInfo, zone: CombatZone, name: string, force: boolean): string | null {
  if (state === "full") return `${zone.label} is full — a zone can hold at most ${MAX_ENTITIES_PER_ZONE} units.`;
  if (force) return null;
  switch (state) {
    case "far":
      return `Reaching ${zone.label} costs ${cost} shift${cost === 1 ? "" : "s"}; ` +
             `${name} has ${remaining} left. Sprint or quick step for more, or shift + right-click to override.`;
    case "turn":
      return `It isn't ${name}'s turn — shift + right-click to move anyway.`;
    case "blocked":
      return `No route to ${zone.label} — walls are in the way. Shift + right-click to place anyway.`;
    default:
      return null;
  }
}
