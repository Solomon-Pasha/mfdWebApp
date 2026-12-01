// ---------------------------------------------------------------------------
// CombatBoardPage.tsx
// Isometric combat board. Pixi.js rendering logic lives in isoRenderer.ts;
// inspection panel components live in InspectPanel.tsx; shared types in
// combat/types.ts. This file owns session fetch, Pixi lifecycle, pan/zoom,
// right-click hit testing, entity movement, and the page layout.
//
// Moving an entity:
//   before combat: right-click its cube → enter move mode (cube fades, cursor chip appears)
//   during combat: right-click its cube selects it (skills panel); press Move
//                  in the panel to enter move mode. Shift + right-click the
//                  cube is a GM move (any time, no cost).
//   right-click a zone     → move it there (POST .../entities/{id}/move)
//   left-click or Esc      → cancel
// Left-drag still pans while in move mode; only a click (no drag) cancels.
//
// Actions and movement (rules: Actions in Combat, Movement). Each unit has
// Standard / Supplemental pools that refill every round (skills panel); a
// reflexive action is one of these spent outside the unit's turn. Movement actions spend from those pools and generate movement
// shifts: Sprint (a Standard → 1 + Athletics SDC), quick step (a
// Supplemental → +1), plus GM adjustments. Once combat has started a unit
// may only move on its own turn, and every zone border it crosses spends
// (1 + Border) of those shifts. Moves are costed along the
// cheapest route; tiles the unit can't afford show orange. Shift +
// right-click is a GM override (any time, no cost). Before combat starts,
// placement is free. Borders are edited in the zone panel and drawn on the
// board (amber ticks = border value, red = wall).
//
// Grid movement (toggle in the header, or press G):
//   While moving, an arrow shows the cheapest route over adjacent zones
//   (no diagonals). When several routes cost the same, scroll to cycle
//   through them (fewest steps, then fewest turns first); Ctrl+scroll still
//   zooms. On drop the cube hops along the chosen route before landing. The
//   server receives the same single move request as direct movement.
//
// Attacks / maneuvers: the skills panel's attack / maneuver buttons enter
// targeting mode — zones within the ability's range are tinted, and
// right-clicking a unit there opens AttackDialog (defence choice, rolls,
// result). Left-click or Esc cancels. Overflowing stress is resolved in
// StressDialog.
//
// Skills panel: opens (right side) when a unit is selected — from the zone
// picker or by picking up its cube — and lists its skills and jutsu grouped
// by role tag (combat/abilities.ts).
//
// Zone capacity: a zone holds at most MAX_ENTITIES_PER_ZONE (16) units. Full
// zones show red while moving and the drop is refused with a warning (the
// server enforces the same cap).
//
// Turns: TurnTracker (top-left) shows initiative and drives start / next
// turn / end round; the current actor gets a gold ring on the board.
// Characters are added from saved sheets via AddCharacterDialog.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router";
import * as PIXI from "pixi.js";

import {
  TH, COL,
  isoX, isoY, pointInTile,
  drawTile, drawBorders, redrawTiles, drawEntities, drawMoveTarget, drawZoneHighlights,
  type EntityHit, type MoveTargetState,
} from "../combat/isoRenderer";
import { ZonePanel, EntityPanel, ZonePicker } from "../combat/InspectPanel";
import TurnTracker from "../combat/TurnTracker";
import SkillsPanel from "../combat/SkillsPanel";
import AttackDialog, { type AttackRequestBody } from "../combat/AttackDialog";
import StressDialog, { type AbsorbBody } from "../combat/StressDialog";
import { inRange, itemKey, itemName, rangeAt, rangeText, type AbilityItem } from "../combat/abilities";
import { budgetApplies, cheapestCost, findCheapestPaths } from "../combat/movement";
import AddCharacterDialog from "../combat/AddCharacterDialog";
import {
  MAX_ENTITIES_PER_ZONE,
  type CombatSession, type CombatEntity, type CombatZone, type CardinalDir, type PanelKind,
  type EntityAbilities, type AttackResult,
} from "../combat/types";

// ── Grid movement settings ────────────────────────────────────────────────────

const GRID_STORAGE_KEY = "combat.gridMovement";
const MAX_PATHS        = 5000;   // an 8×8 corner-to-corner move has 3432
const WHEEL_STEP       = 60;     // accumulated wheel delta per path change
const STEP_MS          = 170;    // animation time per zone step…
const MAX_ANIM_MS      = 1400;   // …capped for long routes
const HOP_HEIGHT       = 7;      // px the cube lifts between zones

const ARROW_COLOUR     = 0xE8C27A;
const ARROW_OVER       = 0xD97A4A;   // route the unit can't afford / not its turn
const ARROW_OUTLINE    = 0x15151A;
const ARROW_HEAD_LEN   = 12;
const ARROW_HEAD_WIDTH = 12;

// Used for the animated cube. Swap drawGhostCube for your renderer's own
// cube-drawing function if isoRenderer exposes one.
const CUBE_TOP   = 0xC4473E;
const CUBE_LEFT  = 0xA8332B;
const CUBE_RIGHT = 0x7E2620;
const DEFAULT_CUBE_BOX: CubeBox = { dx0: -12, dx1: 12, dy0: -30, dy1: 6 };

const SKILLS_PANEL_W = 300;

// ── Path drawing ──────────────────────────────────────────────────────────────

function tileCentre(z: CombatZone) {
  return { x: isoX(z.position.x, z.position.y), y: isoY(z.position.x, z.position.y) };
}

function drawPathArrow(g: PIXI.Graphics, path: CombatZone[], colour = ARROW_COLOUR) {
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

/** Entity whose turn it is, or null outside an active combat. */
function activeEntityOf(s: CombatSession | null): string | null {
  if (!s || s.phase !== "Active") return null;
  return s.initiativeOrder[s.currentInitiativeIndex]?.entityId ?? null;
}

function zoneFullMessage(zone: CombatZone) {
  return `${zone.label} is full — a zone can hold at most ${MAX_ENTITIES_PER_ZONE} units.`;
}

/** Notice text for a move the budget / turn order / walls refuse. */
function refusalMessage(
  state: MoveTargetState, zone: CombatZone, name: string,
  cost: number | null, remaining: number | null,
) {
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

function prefersReducedMotion() {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function CombatBoardPage() {
  const { id }   = useParams<{ id: string }>();
  const navigate = useNavigate();

  const mountRef   = useRef<HTMLDivElement>(null);
  const appRef     = useRef<PIXI.Application | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const sceneRef   = useRef<{
    world: PIXI.Container;
    entityLayer: PIXI.Container;
    moveTargetG: PIXI.Graphics;
    rangeG: PIXI.Graphics;
    zones: CombatZone[];
    entities: Record<string, CombatEntity>;
    entityHits: EntityHit[];
    centreCol: number;
    centreRow: number;
  } | null>(null);

  const [session, setSession]             = useState<CombatSession | null>(null);
  const [loading, setLoading]             = useState(true);
  const [error, setError]                 = useState<string | null>(null);
  const [panel, setPanel]                 = useState<PanelKind | null>(null);
  const [highlightEdge, setHighlightEdge] = useState<CardinalDir | null>(null);

  // ── Move mode ───────────────────────────────────────────────────────────────
  // State drives rendering of the cursor chip; the ref mirror lets the Pixi
  // event handlers (created once, inside the init effect) read the current
  // value without being recreated.
  const [moving, setMovingState] = useState<MoveState | null>(null);
  const movingRef = useRef<MoveState | null>(null);
  const [moveHover, setMoveHover] = useState<MoveHover | null>(null);
  const [notice, setNotice]       = useState<Notice | null>(null);
  const [turnBusy, setTurnBusy]   = useState(false);
  const [addDialog, setAddDialog] = useState<{ zoneId: string | null } | null>(null);

  // Skills panel for the selected unit, and its abilities from the sheet
  const [skills, setSkills] = useState<{ entityId: string } | null>(null);
  const [abilities, setAbilities] = useState<AbilitiesState | null>(null);
  const abilityCache = useRef(new Map<string, EntityAbilities>());
  const [moveBusy, setMoveBusy] = useState(false);
  const openSkillsRef = useRef<(entityId: string) => void>(() => {});
  const startMoveRef = useRef<(entityId: string) => void>(() => {});

  // ── Targeting (attack / maneuver) ───────────────────────────────────────────
  const [targeting, setTargetingState] = useState<Targeting | null>(null);
  const targetingRef = useRef<Targeting | null>(null);
  const setTargeting = useCallback((t: Targeting | null) => {
    targetingRef.current = t;
    setTargetingState(t);
  }, []);
  const [attackDialog, setAttackDialog] = useState<AttackDialogState | null>(null);
  const [targetAbilities, setTargetAbilities] =
    useState<{ entityId: string; data: EntityAbilities | null; error: string | null } | null>(null);
  const [stressFor, setStressFor] = useState<{ entityId: string; pendingId: string | null } | null>(null);
  /** Called from Pixi when a unit is right-clicked while targeting. */
  const pickTargetRef = useRef<(targetId: string) => void>(() => {});
  const cursorPos  = useRef({ x: 0, y: 0 });
  const chipRef    = useRef<HTMLDivElement>(null);
  const cancelMoveRef = useRef<() => void>(() => {});

  // ── Grid movement ───────────────────────────────────────────────────────────
  const [gridMode, setGridMode] = useState<boolean>(() => {
    try { return localStorage.getItem(GRID_STORAGE_KEY) === "1"; } catch { return false; }
  });
  const gridModeRef = useRef(gridMode);
  const [pathInfo, setPathInfo] = useState<PathInfo | null>(null);
  const refreshMoveHoverRef = useRef<() => void>(() => {});

  // The init effect only runs once per session id; it reads the latest
  // session through this ref.
  const sessionRef = useRef<CombatSession | null>(null);
  sessionRef.current = session;

  // Read by the Pixi entity redraw (created inside the init effect)
  const activeRef = useRef<string | null>(null);
  const redrawEntitiesRef = useRef<() => void>(() => {});

  const showNotice = useCallback((text: string, tone: Notice["tone"] = "error") => {
    setNotice({ text, tone, key: Date.now() });
  }, []);

  /** Pushes fresh session data into React state and the Pixi scene. */
  const applySession = useCallback((data: CombatSession) => {
    const sc = sceneRef.current;
    if (sc) {
      sc.zones = data.zones;
      sc.entities = data.entities;
    }
    activeRef.current = activeEntityOf(data);
    redrawEntitiesRef.current();
    setSession(data);
    // Budget / turn may have changed under an in-progress move
    refreshMoveHoverRef.current();
  }, []);

  const refreshSession = useCallback(async () => {
    if (!id) return;
    const r = await fetch(`/api/combat/${id}`, { credentials: "include" });
    if (r.ok) applySession(await r.json());
  }, [id, applySession]);

  /** Calls a combat endpoint; throws with the server's message on failure. */
  const callCombat = useCallback(async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`/api/combat/${id}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      credentials: "include",
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      const b = await r.json().catch(() => null);
      const err = new Error(b?.message ?? `Request failed (${r.status})`) as Error & { status?: number };
      err.status = r.status;
      throw err;
    }
    return r.json().catch(() => null);
  }, [id]);

  const postCombat = useCallback(
    (path: string, body?: unknown) => callCombat("POST", path, body),
    [callCombat]);

  /** Runs a movement action from the skills panel (sprint / quick step / adjust). */
  const runMovementAction = useCallback(async (path: string, body?: unknown) => {
    setMoveBusy(true);
    try {
      await postCombat(path, body);
    } catch (err) {
      const status = (err as { status?: number }).status;
      showNotice(err instanceof Error ? err.message : "Action failed.", status === 409 ? "warn" : "error");
    } finally {
      await refreshSession();
      setMoveBusy(false);
    }
  }, [postCombat, refreshSession, showNotice]);

  /** Sets one zone border; the server mirrors it onto the neighbour. */
  const setBorder = useCallback(async (zoneId: string, dir: CardinalDir, value: number) => {
    try {
      await callCombat("PUT", `/zones/${zoneId}/border`, { direction: dir, value });
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Couldn't change the border.");
    } finally {
      await refreshSession();
    }
  }, [callCombat, refreshSession, showNotice]);

  const openSkills = useCallback((entityId: string) => {
    setSkills({ entityId });
  }, []);
  openSkillsRef.current = openSkills;

  /**
   * Ends the fight (POST /end — results are not committed) and opens the
   * summary page with every combatant's stats and the log download.
   * An already-ended fight just goes to the summary.
   */
  const endFight = useCallback(async () => {
    if (session?.phase !== "Ended") {
      if (!window.confirm("End this fight? No more turns or rolls can be made.")) return;
      try {
        await postCombat("/end");
      } catch (err) {
        showNotice(err instanceof Error ? err.message : "Couldn't end the fight.");
        return;
      }
    }
    navigate(`/combat/${id}/summary`);
  }, [session?.phase, postCombat, showNotice, navigate, id]);

  /** Runs a turn action (start / next-turn / end-round) and refreshes. */
  const runTurnAction = useCallback(async (path: string) => {
    setTurnBusy(true);
    try {
      await postCombat(path);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Action failed.");
    } finally {
      await refreshSession();
      setTurnBusy(false);
    }
  }, [postCombat, refreshSession, showNotice]);

  const addCharacter = useCallback(async (characterId: string, zoneId: string) => {
    try {
      await postCombat("/entities/from-character", { characterId, zoneId });
    } finally {
      await refreshSession();
    }
  }, [postCombat, refreshSession]);

  /** The default zone for new characters — the centre tile. */
  const defaultZoneId = (() => {
    if (!session || session.zones.length === 0) return null;
    const cx = Math.floor(Math.max(...session.zones.map(z => z.position.x)) / 2);
    const cy = Math.floor(Math.max(...session.zones.map(z => z.position.y)) / 2);
    return session.zones.find(z => z.position.x === cx && z.position.y === cy)?.id ?? null;
  })();

  // ── Fetch session ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (!id) return;
    fetch(`/api/combat/${id}`, { credentials: "include" })
      .then(async r => {
        if (!r.ok) throw new Error(`Session not found (${r.status})`);
        return r.json();
      })
      .then(data => { setSession(data); setLoading(false); })
      .catch(err => {
        setError(err instanceof Error ? err.message : "Failed to load session.");
        setLoading(false);
      });
  }, [id]);

  // ── Redraw tile layer when borders or the highlighted edge change ──────────

  const zonesData = session?.zones;
  const panelZoneId = panel?.kind === "zone" ? panel.zone.id : null;
  useEffect(() => {
    const sc = sceneRef.current;
    if (!sc) return;
    redrawTiles(
      sc.world, sc.zones,
      sc.centreCol, sc.centreRow,
      panelZoneId, panelZoneId ? highlightEdge : null
    );
  }, [highlightEdge, panelZoneId, zonesData]);

  // ── Load the selected unit's abilities (cached per entity) ─────────────────

  /** An entity's skills and jutsu with combat profiles (cached per entity). */
  const loadAbilities = useCallback(async (entityId: string): Promise<EntityAbilities> => {
    const cached = abilityCache.current.get(entityId);
    if (cached) return cached;
    const r = await fetch(`/api/combat/${id}/entities/${entityId}/abilities`, { credentials: "include" });
    if (!r.ok) throw new Error(`Couldn't load skills (${r.status})`);
    const data = await r.json() as EntityAbilities;
    abilityCache.current.set(entityId, data);
    return data;
  }, [id]);

  const skillsEntityId = skills?.entityId ?? null;
  useEffect(() => {
    if (!skillsEntityId || !id) { setAbilities(null); return; }
    const cached = abilityCache.current.get(skillsEntityId);
    if (cached) { setAbilities({ entityId: skillsEntityId, data: cached, loading: false, error: null }); return; }

    let cancelled = false;
    setAbilities({ entityId: skillsEntityId, data: null, loading: true, error: null });
    loadAbilities(skillsEntityId)
      .then(data => {
        if (!cancelled) setAbilities({ entityId: skillsEntityId, data, loading: false, error: null });
      })
      .catch(err => {
        if (!cancelled) setAbilities({
          entityId: skillsEntityId, data: null, loading: false,
          error: err instanceof Error ? err.message : "Couldn't load skills.",
        });
      });
    return () => { cancelled = true; };
  }, [skillsEntityId, id, loadAbilities]);

  // ── Targeting: tint zones in range, pick a target, open the roll dialog ────

  const cancelTargeting = useCallback(() => setTargeting(null), [setTargeting]);

  /** Zones the targeting ability can reach (at its highest Effect). */
  const targetZones = useMemo(() => {
    if (!targeting || !session) return [];
    const from = session.zones.find(z => z.entityIds.includes(targeting.entityId));
    if (!from) return [];
    const range = rangeAt(targeting.item.profile, targeting.item.profile.maxEffect);
    return session.zones.filter(z => {
      const dist = Math.abs(z.position.x - from.position.x) + Math.abs(z.position.y - from.position.y);
      return inRange(range, dist, false) || (range <= -2 && z.id === from.id);
    });
  }, [targeting, session]);

  useEffect(() => {
    const sc = sceneRef.current;
    if (sc) drawZoneHighlights(sc.rangeG, targetZones);
  }, [targetZones]);

  const startTargeting = useCallback((entityId: string, item: AbilityItem, maneuver: boolean) => {
    cancelMoveRef.current();
    setPanel(null);
    // Self-only abilities skip targeting
    if (item.profile.range <= -2 && !item.profile.rangeByEffect?.length) {
      setTargeting(null);
      setAttackDialog({ attackerId: entityId, targetId: entityId, item, maneuver });
      return;
    }
    setTargeting({ entityId, item, maneuver });
  }, [setTargeting]);

  const pickTarget = useCallback((targetId: string) => {
    const t = targetingRef.current;
    const sess = sessionRef.current;
    if (!t || !sess) return;
    const target = sess.entities[targetId];
    if (!target) return;
    if (target.isTakenOut) { showNotice(`${target.name} has already been taken out.`, "warn"); return; }
    const from = sess.zones.find(z => z.entityIds.includes(t.entityId));
    const to   = sess.zones.find(z => z.entityIds.includes(targetId));
    if (!from || !to) return;
    const dist = Math.abs(from.position.x - to.position.x) + Math.abs(from.position.y - to.position.y);
    const range = rangeAt(t.item.profile, t.item.profile.maxEffect);
    if (!inRange(range, dist, targetId === t.entityId)) {
      showNotice(
        targetId === t.entityId
          ? `${itemName(t.item)} can't target its user.`
          : `${target.name} is ${dist} zone${dist === 1 ? "" : "s"} away — ${itemName(t.item)} reaches: ${rangeText(range).toLowerCase()}.`,
        "warn");
      return;   // stay in targeting mode
    }
    setTargeting(null);
    setAttackDialog({ attackerId: t.entityId, targetId, item: t.item, maneuver: t.maneuver });
  }, [setTargeting, showNotice]);
  pickTargetRef.current = pickTarget;

  // Load the target's abilities for the defence choice
  const dialogTargetId = attackDialog?.targetId ?? null;
  useEffect(() => {
    if (!dialogTargetId) { setTargetAbilities(null); return; }
    let cancelled = false;
    setTargetAbilities({ entityId: dialogTargetId, data: null, error: null });
    loadAbilities(dialogTargetId)
      .then(data => { if (!cancelled) setTargetAbilities({ entityId: dialogTargetId, data, error: null }); })
      .catch(err => {
        if (!cancelled) setTargetAbilities({
          entityId: dialogTargetId, data: null,
          error: err instanceof Error ? err.message : "Couldn't load the target's skills.",
        });
      });
    return () => { cancelled = true; };
  }, [dialogTargetId, loadAbilities]);

  const rollAttack = useCallback(async (attackerId: string, body: AttackRequestBody): Promise<AttackResult> => {
    try {
      const res = await postCombat(`/entities/${attackerId}/attack`, body) as { result: AttackResult };
      return res.result;
    } finally {
      await refreshSession();
    }
  }, [postCombat, refreshSession]);

  const absorbStress = useCallback(async (entityId: string, body: AbsorbBody) => {
    try {
      await postCombat(`/entities/${entityId}/absorb`, body);
    } finally {
      await refreshSession();
    }
  }, [postCombat, refreshSession]);

  // ── Esc cancels targeting ─────────────────────────────────────────────────

  useEffect(() => {
    if (!targeting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancelTargeting(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [targeting, cancelTargeting]);

  // ── Esc cancels move mode ──────────────────────────────────────────────────

  useEffect(() => {
    if (!moving) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancelMoveRef.current(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moving]);

  // ── Grid toggle: sync ref, remember choice, refresh an in-progress move ─────

  useEffect(() => {
    gridModeRef.current = gridMode;
    try { localStorage.setItem(GRID_STORAGE_KEY, gridMode ? "1" : "0"); } catch { /* ignore */ }
    refreshMoveHoverRef.current();
  }, [gridMode]);

  // G toggles grid movement (ignored while typing in a field)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "g" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      setGridMode(g => !g);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Auto-dismiss notices
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // ── Pixi initialisation ────────────────────────────────────────────────────
  // Keyed on the session id only, so refreshing session data after a move
  // doesn't tear down the canvas (which would reset pan and zoom).

  const sessionId = session?.id;

  useEffect(() => {
    const initial = sessionRef.current;
    if (!initial || !mountRef.current) return;
    if (initial.zones.length === 0) return;

    const maxCol    = Math.max(...initial.zones.map(z => z.position.x));
    const maxRow    = Math.max(...initial.zones.map(z => z.position.y));
    const centreCol = Math.floor(maxCol / 2);
    const centreRow = Math.floor(maxRow / 2);

    const mountEl = mountRef.current;
    let cancelled = false;
    const app = new PIXI.Application();

    app.init({
      width:      mountEl.clientWidth  || 800,
      height:     mountEl.clientHeight || 600,
      background: 0x15151A,
      antialias:  true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      resizeTo:   mountEl,
    }).then(() => {
      if (cancelled) { app.destroy(true); return; }

      mountEl.innerHTML = "";
      mountEl.appendChild(app.canvas as HTMLCanvasElement);
      appRef.current = app;

      // World container — pan = position, zoom = scale.
      // Child order: [0] tiles, labels, move-target highlight, path arrow,
      // entity layer, animation layer.
      const world = new PIXI.Container();
      app.stage.addChild(world);
      world.x = (mountEl.clientWidth  || 800) / 2 - isoX(centreCol, centreRow);
      world.y = (mountEl.clientHeight || 600) / 2 - isoY(centreCol, centreRow);

      const sorted = [...initial.zones].sort(
        (a, b) => (a.position.x + a.position.y) - (b.position.x + b.position.y)
      );

      // Tiles (must remain at world child index 0 for redrawTiles)
      const tileG = new PIXI.Graphics();
      for (const z of sorted)
        drawTile(tileG, z.position.x, z.position.y,
          z.position.x === centreCol && z.position.y === centreRow, null);
      drawBorders(tileG, initial.zones);
      world.addChild(tileG);

      // Zone labels
      for (const z of sorted) {
        const { x: c, y: r } = z.position;
        const text = new PIXI.Text({
          text: z.label,
          style: {
            fontFamily: "'IBM Plex Mono', monospace",
            fontSize: 10,
            fill: (c === centreCol && r === centreRow) ? COL.labelCenter : COL.label,
            align: "center",
          },
        });
        text.anchor.set(0.5, 0.5);
        text.x = isoX(c, r);
        text.y = isoY(c, r) + TH / 4;
        world.addChild(text);
      }

      // Move-target highlight sits above tiles/labels, below entities
      const moveTargetG = new PIXI.Graphics();
      world.addChild(moveTargetG);

      // Targeting: zones in range of the chosen ability
      const rangeG = new PIXI.Graphics();
      world.addChild(rangeG);

      // Grid-movement route arrow, also below entities
      const arrowG = new PIXI.Graphics();
      world.addChild(arrowG);

      // Entities
      const entityLayer = new PIXI.Container();
      world.addChild(entityLayer);
      activeRef.current = activeEntityOf(initial);
      const entityHits = drawEntities(
        entityLayer, initial.zones, initial.entities, null, activeRef.current
      );

      // Cubes currently hopping along a route are drawn here instead
      const animLayer = new PIXI.Container();
      world.addChild(animLayer);

      sceneRef.current = {
        world, entityLayer, moveTargetG, rangeG,
        zones: initial.zones, entities: initial.entities, entityHits,
        centreCol, centreRow,
      };

      const canvas = app.canvas as HTMLCanvasElement;
      const idleCursor = () => (movingRef.current || targetingRef.current ? "crosshair" : "grab");

      // Entities mid-animation: hidden from the normal entity layer so the
      // optimistic update / server refresh can't show them early
      const animating = new Set<string>();

      // Current grid route options for the hovered zone
      let pathState: {
        targetId: string; paths: CombatZone[][]; index: number; affordable: boolean;
      } | null = null;
      let wheelAcc = 0;

      // ── Helpers ────────────────────────────────────────────────────────────

      function toWorld(clientX: number, clientY: number) {
        const rect = canvas.getBoundingClientRect();
        return {
          wx: (clientX - rect.left - world.x) / world.scale.x,
          wy: (clientY - rect.top  - world.y) / world.scale.y,
        };
      }

      function zoneAt(wx: number, wy: number): CombatZone | undefined {
        return sceneRef.current?.zones.find(z => pointInTile(wx, wy, z.position.x, z.position.y));
      }

      function entityAt(wx: number, wy: number): EntityHit | undefined {
        const hits = sceneRef.current?.entityHits ?? [];
        for (let i = hits.length - 1; i >= 0; i--) {
          const h = hits[i];
          if (wx >= h.x0 && wx <= h.x1 && wy >= h.y0 && wy <= h.y1) return h;
        }
        return undefined;
      }

      function redrawEntities() {
        const sc = sceneRef.current;
        if (!sc) return;
        const zones = animating.size === 0
          ? sc.zones
          : sc.zones.map(z => ({ ...z, entityIds: z.entityIds.filter(e => !animating.has(e)) }));
        sc.entityHits = drawEntities(
          sc.entityLayer, zones, sc.entities,
          movingRef.current?.entityId ?? null, activeRef.current
        );
      }
      redrawEntitiesRef.current = redrawEntities;

      function setMoving(m: MoveState | null) {
        movingRef.current = m;
        setMovingState(m);
        redrawEntities();
        canvas.style.cursor = idleCursor();
      }

      // ── Grid route preview ─────────────────────────────────────────────────

      function renderPath() {
        if (!pathState) { arrowG.clear(); setPathInfo(null); return; }
        const path = pathState.paths[pathState.index];
        if (!path) {
          arrowG.clear();
          setPathInfo({ index: 0, count: 0, steps: 0 });
          return;
        }
        drawPathArrow(arrowG, path, pathState.affordable ? ARROW_COLOUR : ARROW_OVER);
        setPathInfo({ index: pathState.index, count: pathState.paths.length, steps: path.length - 1 });
      }

      function updatePath(target: CombatZone | null, affordable = true) {
        const sc = sceneRef.current;
        const m  = movingRef.current;
        wheelAcc = 0;
        if (!target || !m || !sc || !gridModeRef.current) {
          pathState = null;
          renderPath();
          return;
        }
        // Keep the chosen route if only the budget changed
        const keep = pathState?.targetId === target.id ? pathState.index : 0;
        const { paths } = findCheapestPaths(sc.zones, m.fromZoneId, target.id, MAX_PATHS);
        pathState = {
          targetId: target.id,
          paths,
          index: Math.min(keep, Math.max(0, paths.length - 1)),
          affordable,
        };
        renderPath();
      }

      function cyclePath(dir: number) {
        if (!pathState || pathState.paths.length < 2) return;
        const n = pathState.paths.length;
        pathState.index = (pathState.index + dir + n) % n;
        renderPath();
      }

      function moveTargetState(zone: CombatZone, m: MoveState): TargetInfo {
        const sc = sceneRef.current;
        const none = { cost: null, remaining: null };
        if (zone.id === m.fromZoneId) return { state: "current", ...none };
        if (zone.entityIds.length >= MAX_ENTITIES_PER_ZONE) return { state: "full", ...none };
        if (!sc) return { state: "valid", ...none };

        const cost = cheapestCost(sc.zones, m.fromZoneId, zone.id);
        if (!budgetApplies(sessionRef.current) || m.gm) {
          // Setup / GM move: free placement (grid mode still needs a route to animate)
          return { state: cost === null && gridModeRef.current ? "blocked" : "valid", cost, remaining: null };
        }

        const remaining = sc.entities[m.entityId]?.movementRemaining ?? 0;
        if (cost === null)                    return { state: "blocked", cost, remaining };
        if (activeRef.current !== m.entityId) return { state: "turn", cost, remaining };
        if (cost > remaining)                 return { state: "far", cost, remaining };
        return { state: "valid", cost, remaining };
      }

      let hoverZoneId: string | null = null;
      let lastHoverZone: CombatZone | undefined;
      function updateMoveHover(zone: CombatZone | undefined, force = false) {
        const m = movingRef.current;
        const sc = sceneRef.current;
        if (!m || !sc) return;
        const zid = zone?.id ?? null;
        if (zid === hoverZoneId && !force) return;
        hoverZoneId = zid;
        lastHoverZone = zone;
        const info = zone ? moveTargetState(zone, m) : null;
        const state = info?.state ?? "current";
        drawMoveTarget(sc.moveTargetG, zone ?? null, state);
        setMoveHover(zone && info
          ? { label: zone.label, state, count: zone.entityIds.length, cost: info.cost, remaining: info.remaining }
          : null);
        // Preview a route to any zone there is one to; orange if unaffordable
        const routable = state === "valid" || state === "far" || state === "turn";
        updatePath(routable ? zone! : null, state === "valid");
      }
      // Lets the grid toggle redraw (or clear) the arrow mid-move
      refreshMoveHoverRef.current = () => updateMoveHover(lastHoverZone, true);

      function cancelMove() {
        if (!movingRef.current) return;
        hoverZoneId = null;
        lastHoverZone = undefined;
        pathState = null;
        arrowG.clear();
        setPathInfo(null);
        sceneRef.current?.moveTargetG.clear();
        setMoveHover(null);
        setMoving(null);
      }
      cancelMoveRef.current = cancelMove;

      /** Enters move mode for an entity — the skills panel's Move button. */
      function startMove(entityId: string) {
        const sc = sceneRef.current;
        if (!sc) return;
        const zone = sc.zones.find(z => z.entityIds.includes(entityId));
        if (!zone) { showNotice("That unit isn't on the board."); return; }
        setPanel(null);
        setHighlightEdge(null);
        setMoving({ entityId, name: sc.entities[entityId]?.name ?? "Entity", fromZoneId: zone.id });
        const { wx, wy } = toWorld(cursorPos.current.x, cursorPos.current.y);
        updateMoveHover(zoneAt(wx, wy), true);
      }
      startMoveRef.current = startMove;

      async function performMove(entityId: string, toZone: CombatZone, force = false) {
        const sc = sceneRef.current;
        if (!sc) return;

        // Optimistic: move the id locally so the cube jumps immediately
        sc.zones = sc.zones.map(z => ({
          ...z,
          entityIds: z.id === toZone.id
            ? [...z.entityIds.filter(e => e !== entityId), entityId]
            : z.entityIds.filter(e => e !== entityId),
        }));
        cancelMove();

        try {
          const r = await fetch(`/api/combat/${initial!.id}/entities/${entityId}/move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ zoneId: toZone.id, force }),
          });
          if (!r.ok) {
            const body = await r.json().catch(() => null);
            const err = new Error(body?.message ?? `Move failed (${r.status})`) as Error & { status?: number };
            err.status = r.status;
            throw err;
          }
        } catch (err) {
          const status = (err as { status?: number }).status;
          showNotice(
            err instanceof Error ? err.message : "Move failed.",
            status === 409 ? "warn" : "error",   // 409 = full / budget / turn / route
          );
        } finally {
          // Re-sync with the server either way (also picks up broken melee)
          await refreshSession();
        }
      }

      // ── Grid move animation ────────────────────────────────────────────────

      function animateAlong(
        points: { x: number; y: number }[],
        onFrame: (x: number, y: number) => void
      ): Promise<void> {
        return new Promise(resolve => {
          const segs   = points.length - 1;
          const stepMs = Math.min(STEP_MS, MAX_ANIM_MS / segs);
          const total  = stepMs * segs;
          let elapsed  = 0;

          const tick = (ticker: PIXI.Ticker) => {
            if (cancelled) { app.ticker.remove(tick); resolve(); return; }
            elapsed += ticker.deltaMS;
            const t = Math.min(1, elapsed / total);
            // Ease in/out over the whole route, with a small hop per zone
            const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
            const f     = eased * segs;
            const i     = Math.min(segs - 1, Math.floor(f));
            const local = f - i;
            const a = points[i], b = points[i + 1];
            const hop = Math.sin(local * Math.PI) * HOP_HEIGHT;
            onFrame(a.x + (b.x - a.x) * local, a.y + (b.y - a.y) * local - hop);
            if (t >= 1) { app.ticker.remove(tick); resolve(); }
          };
          app.ticker.add(tick);
        });
      }

      async function moveAlongPath(entityId: string, path: CombatZone[], force = false) {
        const sc = sceneRef.current;
        if (!sc) return;
        const dest = path[path.length - 1];

        if (prefersReducedMotion()) {
          await performMove(entityId, dest, force);
          return;
        }

        // Size and offset the animated cube from the real one's hit box
        const start = tileCentre(path[0]);
        const hit   = sc.entityHits.find(h => h.entityId === entityId);
        const box: CubeBox = hit
          ? { dx0: hit.x0 - start.x, dx1: hit.x1 - start.x, dy0: hit.y0 - start.y, dy1: hit.y1 - start.y }
          : DEFAULT_CUBE_BOX;

        animating.add(entityId);
        const ghost = new PIXI.Graphics();
        animLayer.addChild(ghost);
        drawGhostCube(ghost, start.x, start.y, box);

        // Send the move straight away; the entity stays hidden from the
        // normal layer until the animation lands
        const moveDone = performMove(entityId, dest, force);

        await animateAlong(path.map(tileCentre), (x, y) => drawGhostCube(ghost, x, y, box));

        if (!cancelled) {
          ghost.destroy();
          animating.delete(entityId);
          redrawEntities();
        }
        await moveDone;
      }

      // ── Pan and zoom ───────────────────────────────────────────────────────
      const ZOOM_MIN = 0.25, ZOOM_MAX = 4.0, ZOOM_STEP = 0.001;

      function onWheel(e: WheelEvent) {
        e.preventDefault();

        // While choosing a grid route with alternatives, scroll cycles them.
        // Ctrl+scroll (and trackpad pinch, which sets ctrlKey) still zooms.
        if (movingRef.current && gridModeRef.current && !e.ctrlKey &&
            pathState && pathState.paths.length > 1) {
          const delta = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
          wheelAcc += delta;
          if (Math.abs(wheelAcc) >= WHEEL_STEP) {
            cyclePath(Math.sign(wheelAcc));
            wheelAcc = 0;
          }
          return;
        }

        const rect     = canvas.getBoundingClientRect();
        const mx       = e.clientX - rect.left;
        const my       = e.clientY - rect.top;
        const oldScale = world.scale.x;
        const newScale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN,
          oldScale * (1 - e.deltaY * ZOOM_STEP)));
        const ratio    = newScale / oldScale;
        world.x = mx - (mx - world.x) * ratio;
        world.y = my - (my - world.y) * ratio;
        world.scale.set(newScale);
      }

      const CLICK_SLOP = 4; // px of movement before a press counts as a drag
      let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0;

      function onPointerDown(e: PointerEvent) {
        if (e.button !== 0) return;
        dragging = true;
        lastX = downX = e.clientX;
        lastY = downY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = "grabbing";
      }

      function onPointerMove(e: PointerEvent) {
        // Cursor chip follows the pointer without a React re-render
        cursorPos.current = { x: e.clientX, y: e.clientY };
        if (chipRef.current) {
          chipRef.current.style.left = `${e.clientX + 16}px`;
          chipRef.current.style.top  = `${e.clientY + 16}px`;
        }

        if (dragging) {
          world.x += e.clientX - lastX;
          world.y += e.clientY - lastY;
          lastX = e.clientX; lastY = e.clientY;
        }

        if (movingRef.current) {
          const { wx, wy } = toWorld(e.clientX, e.clientY);
          updateMoveHover(zoneAt(wx, wy));
        }
      }

      function onPointerUp(e: PointerEvent) {
        const wasClick =
          dragging &&
          Math.abs(e.clientX - downX) < CLICK_SLOP &&
          Math.abs(e.clientY - downY) < CLICK_SLOP;
        dragging = false;
        canvas.style.cursor = idleCursor();
        // A plain left-click (not a pan) cancels move mode / targeting
        if (wasClick && movingRef.current) cancelMove();
        if (wasClick && targetingRef.current) setTargeting(null);
      }

      function onPointerCancel() {
        dragging = false;
        canvas.style.cursor = idleCursor();
      }

      function onPointerLeave() {
        if (movingRef.current) updateMoveHover(undefined);
      }

      // ── Right-click ────────────────────────────────────────────────────────
      function onContextMenu(e: MouseEvent) {
        e.preventDefault();
        const sc = sceneRef.current;
        if (!sc) return;
        const { wx, wy } = toWorld(e.clientX, e.clientY);
        cursorPos.current = { x: e.clientX, y: e.clientY };

        // In move mode: right-click a zone to drop the entity there
        const m = movingRef.current;
        if (m) {
          const target = zoneAt(wx, wy);
          if (!target) return;                       // off the map — stay in move mode
          if (target.id === m.fromZoneId) { cancelMove(); return; } // dropped in place

          // Full zone: refuse, but stay in move mode so another can be picked
          if (target.entityIds.length >= MAX_ENTITIES_PER_ZONE) {
            showNotice(zoneFullMessage(target), "warn");
            return;
          }

          // Budget / turn / walls: refuse unless Shift is held or it's a GM move
          const force = e.shiftKey || !!m.gm;
          const info = moveTargetState(target, m);
          if (!force) {
            const msg = refusalMessage(info.state, target, m.name, info.cost, info.remaining);
            if (msg) { showNotice(msg, "warn"); return; }
          }

          if (gridModeRef.current) {
            const path = pathState?.targetId === target.id
              ? pathState.paths[pathState.index]
              : findCheapestPaths(sc.zones, m.fromZoneId, target.id, MAX_PATHS).paths[0];
            if (path) { void moveAlongPath(m.entityId, path, force); return; }
            if (!force) { showNotice(`No grid route to ${target.label}.`); return; }
            // Forced past walls: place directly
          }

          void performMove(m.entityId, target, force);
          return;
        }

        // Targeting: right-click a unit (or a zone holding one other unit)
        const t = targetingRef.current;
        if (t) {
          const tHit = entityAt(wx, wy);
          if (tHit) { pickTargetRef.current(tHit.entityId); return; }
          const z = zoneAt(wx, wy);
          const others = z?.entityIds.filter(eid => eid !== t.entityId) ?? [];
          if (others.length === 1) { pickTargetRef.current(others[0]); return; }
          showNotice(others.length > 1 ? "Right-click the unit's cube to choose who to target." : "No one there to target.", "warn");
          return;
        }

        // Right-click directly on a cube
        const hit = entityAt(wx, wy);
        if (hit) {
          const entity = sc.entities[hit.entityId];
          const inCombat = budgetApplies(sessionRef.current);
          openSkillsRef.current(hit.entityId);

          // During combat, moving starts from the skills panel's Move button;
          // a plain right-click just selects the unit. Shift = GM move.
          if (inCombat && !e.shiftKey) return;

          setPanel(null);
          setHighlightEdge(null);
          setMoving({
            entityId: hit.entityId, name: entity?.name ?? "Entity", fromZoneId: hit.zoneId,
            gm: inCombat,
          });
          updateMoveHover(zoneAt(wx, wy));
          return;
        }

        // Right-click elsewhere on a tile → inspect
        const hitZone = zoneAt(wx, wy);
        if (!hitZone) {
          setPanel(null);
          setHighlightEdge(null);
          return;
        }

        const zoneEntities = hitZone.entityIds
          .map(eid => sc.entities[eid])
          .filter(Boolean) as CombatEntity[];

        setHighlightEdge(null);
        if (zoneEntities.length === 0) {
          setPanel({ kind: "zone", zone: hitZone, x: e.clientX, y: e.clientY });
        } else {
          setPanel({
            kind: "picker", zone: hitZone, entities: zoneEntities,
            x: e.clientX, y: e.clientY,
          });
        }
      }

      canvas.addEventListener("wheel",        onWheel,       { passive: false });
      canvas.addEventListener("pointerdown",   onPointerDown);
      canvas.addEventListener("pointermove",   onPointerMove);
      canvas.addEventListener("pointerup",     onPointerUp);
      canvas.addEventListener("pointercancel", onPointerCancel);
      canvas.addEventListener("pointerleave",  onPointerLeave);
      canvas.addEventListener("contextmenu",   onContextMenu);
      canvas.style.cursor = "grab";

      cleanupRef.current = () => {
        canvas.removeEventListener("wheel",        onWheel);
        canvas.removeEventListener("pointerdown",   onPointerDown);
        canvas.removeEventListener("pointermove",   onPointerMove);
        canvas.removeEventListener("pointerup",     onPointerUp);
        canvas.removeEventListener("pointercancel", onPointerCancel);
        canvas.removeEventListener("pointerleave",  onPointerLeave);
        canvas.removeEventListener("contextmenu",   onContextMenu);
        refreshMoveHoverRef.current = () => {};
        startMoveRef.current = () => {};
      };

    }).catch(err => { if (!cancelled) setError(`Pixi init failed: ${err}`); });

    return () => {
      cancelled = true;
      cleanupRef.current?.();
      cleanupRef.current = null;
      sceneRef.current   = null;
      movingRef.current  = null;
      appRef.current?.destroy(true, { children: true });
      appRef.current = null;
    };
  }, [sessionId]);

  const closePanel = useCallback(() => {
    setPanel(null);
    setHighlightEdge(null);
  }, []);

  // ── Render ─────────────────────────────────────────────────────────────────

  const routeStates: MoveTargetState[] = ["valid", "far", "turn"];
  const showRoute = gridMode && !!moveHover && routeStates.includes(moveHover.state) && pathInfo;
  const budgetOn  = budgetApplies(session);

  // Panels hold a snapshot; show live data so edits (borders, sprints) appear
  const liveZone   = panel?.kind === "zone"   ? session?.zones.find(z => z.id === panel.zone.id) ?? panel.zone : null;
  const liveEntity = panel?.kind === "entity" ? session?.entities[panel.entity.id] ?? panel.entity : null;
  const skillsEntity = skills && session ? session.entities[skills.entityId] ?? null : null;
  const movingEntity = moving && session ? session.entities[moving.entityId] ?? null : null;

  return (
    <div style={s.page}>
      <header style={s.header}>
        <button style={s.backBtn} onClick={() => navigate("/combat/new")}>← Back</button>
        {session && (
          <div style={s.headerMeta}>
            <span style={s.sessionName}>{session.name}</span>
            <span style={s.pill}>{session.isCanonical ? "Canonical" : "Theoretical"}</span>
            <span style={s.pill}>
              {session.phase === "Setup" ? "Not started" : session.phase === "Ended" ? "Ended" : `Round ${session.round}`}
            </span>
            <span style={s.pill}>{session.zones.length} zones</span>
          </div>
        )}
        <button
          style={{ ...s.gridToggle, ...(gridMode ? s.gridToggleOn : {}) }}
          onClick={() => setGridMode(g => !g)}
          aria-pressed={gridMode}
          title="Move along the grid one zone at a time (G)"
        >
          <span style={{ ...s.gridToggleDot, ...(gridMode ? s.gridToggleDotOn : {}) }} />
          Grid movement {gridMode ? "on" : "off"}
        </button>
        {session && (
          <button style={s.endFightBtn} onClick={endFight}>
            {session.phase === "Ended" ? "View results" : "End fight"}
          </button>
        )}
      </header>

      <div style={s.boardWrap}>
        {loading && <div style={s.statusOverlay}><p style={s.status}>Loading session…</p></div>}
        {error   && <div style={s.statusOverlay}><p style={s.errorText}>{error}</p></div>}
        {!loading && !error && <div ref={mountRef} style={s.canvasMount} />}

        {session && (
          <TurnTracker
            session={session}
            busy={turnBusy}
            onStart={() => runTurnAction("/start")}
            onNextTurn={() => runTurnAction("/next-turn")}
            onEndRound={() => runTurnAction("/end-round")}
            onAddCharacter={() => setAddDialog({ zoneId: defaultZoneId })}
          />
        )}

        {session && addDialog && (
          <AddCharacterDialog
            zones={session.zones}
            entities={session.entities}
            defaultZoneId={addDialog.zoneId}
            onAdd={addCharacter}
            onClose={() => setAddDialog(null)}
          />
        )}

        {panel?.kind === "picker" && (
          <ZonePicker
            zone={panel.zone}
            entities={panel.entities}
            x={panel.x} y={panel.y}
            onSelectZone={() =>
              setPanel({ kind: "zone", zone: panel.zone, x: panel.x, y: panel.y })
            }
            onSelectEntity={entity => {
              setPanel({ kind: "entity", entity, x: panel.x, y: panel.y });
              openSkills(entity.id);
            }}
            onClose={closePanel}
          />
        )}

        {panel?.kind === "zone" && liveZone && (
          <ZonePanel
            zone={liveZone}
            x={panel.x} y={panel.y}
            highlightEdge={highlightEdge}
            onHighlight={edge => setHighlightEdge(prev => prev === edge ? null : edge)}
            onClose={closePanel}
            onAddCharacter={session?.phase === "Ended" ? undefined : () => {
              setAddDialog({ zoneId: panel.zone.id });
              closePanel();
            }}
            onSetBorder={session?.phase === "Ended" ? undefined :
              (dir, value) => void setBorder(liveZone.id, dir, value)}
          />
        )}

        {panel?.kind === "entity" && liveEntity && (
          <EntityPanel
            entity={liveEntity}
            x={panel.x} y={panel.y}
            onClose={closePanel}
          />
        )}

        {session && skillsEntity && (
          <SkillsPanel
            key={skillsEntity.id}
            entity={skillsEntity}
            phase={session.phase}
            isTurn={activeEntityOf(session) === skillsEntity.id}
            abilities={abilities?.entityId === skillsEntity.id ? abilities.data : null}
            loading={abilities?.entityId === skillsEntity.id ? abilities.loading : true}
            error={abilities?.entityId === skillsEntity.id ? abilities.error : null}
            busy={moveBusy}
            x={window.innerWidth - SKILLS_PANEL_W - 40}
            y={70}
            onSprint={() => runMovementAction(`/entities/${skillsEntity.id}/sprint`)}
            onQuickStep={() => runMovementAction(`/entities/${skillsEntity.id}/quick-step`)}
            onAdjust={delta => runMovementAction(`/entities/${skillsEntity.id}/movement-adjust`, { delta })}
            onSpendAction={(kind, reflexive) =>
              runMovementAction(`/entities/${skillsEntity.id}/actions/spend`, { kind, reflexive })}
            onAdjustAction={(kind, delta, perTurn) =>
              runMovementAction(`/entities/${skillsEntity.id}/actions/adjust`, { kind, delta, perTurn })}
            onUse={(item, maneuver) => startTargeting(skillsEntity.id, item, maneuver)}
            targetingKey={targeting?.entityId === skillsEntity.id ? itemKey(targeting.item) : null}
            onCancelTarget={cancelTargeting}
            onFullDefense={() => runMovementAction(`/entities/${skillsEntity.id}/full-defense`)}
            onResolveStress={pendingId => setStressFor({ entityId: skillsEntity.id, pendingId })}
            isMoving={moving?.entityId === skillsEntity.id}
            onMove={() => startMoveRef.current(skillsEntity.id)}
            onCancelMove={() => cancelMoveRef.current()}
            onClose={() => setSkills(null)}
          />
        )}

        {/* Cursor chip shown while moving an entity */}
        {targeting && !moving && session && (
          <div
            ref={chipRef}
            style={{ ...s.moveChip, left: cursorPos.current.x + 16, top: cursorPos.current.y + 16 }}
          >
            <div style={s.moveChipTitle}>
              <span style={{ ...s.moveChipIcon, color: "#D9774A" }}>◎</span>
              {targeting.maneuver ? "Maneuver" : "Attack"}: {itemName(targeting.item)}
            </div>
            <div style={s.moveChipRoute}>
              {session.entities[targeting.entityId]?.name} · reach: {rangeText(
                rangeAt(targeting.item.profile, targeting.item.profile.maxEffect)).toLowerCase()}
            </div>
            <div style={s.moveChipHint}>right-click a target · left-click / Esc to cancel</div>
          </div>
        )}

        {attackDialog && session
          && session.entities[attackDialog.attackerId] && session.entities[attackDialog.targetId] && (() => {
          const attacker = session.entities[attackDialog.attackerId];
          const target = session.entities[attackDialog.targetId];
          const from = session.zones.find(z => z.entityIds.includes(attacker.id));
          const to = session.zones.find(z => z.entityIds.includes(target.id));
          const distance = from && to
            ? Math.abs(from.position.x - to.position.x) + Math.abs(from.position.y - to.position.y)
            : 0;
          const ta = targetAbilities?.entityId === target.id ? targetAbilities : null;
          return (
            <AttackDialog
              attacker={attacker}
              target={target}
              item={attackDialog.item}
              maneuver={attackDialog.maneuver}
              distance={distance}
              sameZone={!!from && from.id === to?.id}
              reflexive={activeEntityOf(session) !== attacker.id}
              targetAbilities={ta?.data ?? null}
              targetAbilitiesError={ta?.error ?? null}
              sceneAspects={session.sceneAspects}
              attackerZone={from ?? null}
              targetZone={to ?? null}
              onRoll={body => rollAttack(attacker.id, body)}
              onResolveStress={entityId => setStressFor({ entityId, pendingId: null })}
              onClose={() => setAttackDialog(null)}
            />
          );
        })()}

        {stressFor && session && (() => {
          const ent = session.entities[stressFor.entityId];
          const pending = ent?.pendingStress.find(ps => ps.id === stressFor.pendingId) ?? ent?.pendingStress[0];
          if (!ent || !pending) return null;
          return (
            <StressDialog
              key={pending.id}
              entity={ent}
              pending={pending}
              onSubmit={body => absorbStress(ent.id, body)}
              onClose={() => setStressFor(null)}
            />
          );
        })()}

        {moving && (
          <div
            ref={chipRef}
            style={{
              ...s.moveChip,
              left: cursorPos.current.x + 16,
              top:  cursorPos.current.y + 16,
            }}
          >
            <div style={s.moveChipTitle}>
              <span style={s.moveChipIcon}>■</span>
              Moving {moving.name}
              {gridMode && <span style={s.moveChipMode}>grid</span>}
              {moving.gm
                ? <span style={s.moveChipMode}>GM move</span>
                : budgetOn && movingEntity && (
                  <span style={s.moveChipMode}>{movingEntity.movementRemaining} shifts</span>
                )}
            </div>
            <div style={{
              ...s.moveChipTarget,
              color: moveHover?.state === "valid" ? "#E8C27A"
                   : moveHover?.state === "full"  ? "#D94A4A"
                   : moveHover?.state === "far" || moveHover?.state === "turn" ? "#D97A4A" : "#5C5A50",
            }}>
              {!moveHover
                ? "Choose a zone"
                : moveHover.state === "full"
                  ? `⚠ ${moveHover.label} is full`
                  : moveHover.state === "current"
                    ? `${moveHover.label} (current)`
                    : `→ ${moveHover.label} (${moveHover.count}/${MAX_ENTITIES_PER_ZONE})`}
            </div>
            {moveHover && moveHover.state !== "current" && moveHover.state !== "full" && (
              <div style={{
                ...s.moveChipRoute,
                color: moveHover.state === "valid" ? "#8C8A7E" : "#D97A4A",
              }}>
                {moveHover.state === "blocked"
                  ? "No route — walls in the way"
                  : moveHover.state === "turn"
                    ? `Not ${moving.name}'s turn`
                    : moving.gm
                      ? "GM move — no cost"
                      : !budgetOn
                      ? `Free placement${moveHover.cost !== null ? ` (in combat: ${moveHover.cost} shift${moveHover.cost === 1 ? "" : "s"})` : ""}`
                      : moveHover.state === "far"
                        ? `Costs ${moveHover.cost} · only ${moveHover.remaining} left`
                        : `Costs ${moveHover.cost} · ${moveHover.remaining! - moveHover.cost!} left after`}
              </div>
            )}
            {showRoute && (
              <div style={s.moveChipRoute}>
                {pathInfo!.count === 0
                  ? "No grid route"
                  : `${pathInfo!.steps} step${pathInfo!.steps === 1 ? "" : "s"}` +
                    (pathInfo!.count > 1 ? ` · route ${pathInfo!.index + 1} of ${pathInfo!.count}` : "")}
              </div>
            )}
            <div style={s.moveChipHint}>
              {showRoute && pathInfo!.count > 1
                ? "scroll: change route · ctrl+scroll: zoom"
                : "right-click to place · left-click / Esc to cancel"}
            </div>
            {budgetOn && !moving.gm && (
              <div style={s.moveChipHint}>shift + right-click: GM override (no cost)</div>
            )}
          </div>
        )}

        {notice && (
          <div key={notice.key} style={{ ...s.notice, ...(notice.tone === "warn" ? s.noticeWarn : {}) }}>
            {notice.tone === "warn" ? "⚠ " : ""}{notice.text}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Local types ───────────────────────────────────────────────────────────────

interface MoveState {
  entityId: string;
  name: string;
  fromZoneId: string;
  /** GM move (shift + right-click during combat): ignores turn and budget, costs nothing. */
  gm?: boolean;
}

interface MoveHover {
  label: string;
  state: MoveTargetState;
  count: number;              // entities currently in the hovered zone
  cost: number | null;        // cheapest route cost in shifts (null = no route)
  remaining: number | null;   // shifts left this round (null = budget not in force)
}

/** Choosing a target for an attack / maneuver. */
interface Targeting {
  entityId: string;
  item: AbilityItem;
  maneuver: boolean;
}

interface AttackDialogState {
  attackerId: string;
  targetId: string;
  item: AbilityItem;
  maneuver: boolean;
}

interface TargetInfo {
  state: MoveTargetState;
  cost: number | null;
  remaining: number | null;
}

interface AbilitiesState {
  entityId: string;
  data: EntityAbilities | null;
  loading: boolean;
  error: string | null;
}

interface Notice {
  text: string;
  tone: "warn" | "error";
  key: number;      // forces a fresh element (and timer) for repeat messages
}

interface PathInfo {
  index: number;    // which of the equally cheap routes is shown
  count: number;    // 0 when the target can't be reached over the grid
  steps: number;
}

// Cube bounds relative to its zone's centre, in world pixels
interface CubeBox {
  dx0: number;
  dx1: number;
  dy0: number;
  dy1: number;
}

// ── Page styles ───────────────────────────────────────────────────────────────

const s: Record<string, React.CSSProperties> = {
  page: {
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
    fontFamily: "'IBM Plex Sans', sans-serif",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: "1.25rem",
    padding: "0.75rem 1.25rem",
    borderBottom: "1px solid #2A2A30",
    background: "#1C1C22",
    flexShrink: 0,
  },
  endFightBtn: {
    background: "transparent",
    border: "1px solid #A8332B",
    borderRadius: "4px",
    color: "#D4564E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    letterSpacing: "0.03em",
    padding: "0.3rem 0.9rem",
    cursor: "pointer",
  },
  backBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.3rem 0.75rem",
    cursor: "pointer",
  },
  headerMeta: { display: "flex", alignItems: "center", gap: "0.75rem" },
  sessionName: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "18px",
    color: "#E8E3D3",
  },
  pill: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#5C5A50",
    border: "1px solid #2A2A30",
    borderRadius: "3px",
    padding: "2px 6px",
  },
  gridToggle: {
    marginLeft: "auto",
    display: "flex",
    alignItems: "center",
    gap: "0.45rem",
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.3rem 0.75rem",
    cursor: "pointer",
  },
  gridToggleOn: {
    borderColor: "#B08D57",
    color: "#E8C27A",
  },
  gridToggleDot: {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    background: "#3A3A40",
  },
  gridToggleDotOn: {
    background: "#E8C27A",
  },
  boardWrap: {
    flex: 1,
    display: "flex",
    overflow: "hidden",
    position: "relative",
  },
  canvasMount: {
    flex: 1,
    overflow: "hidden",
    background: "#15151A",
  },
  statusOverlay: {
    flex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  status:    { color: "#5C5A50", fontFamily: "'Barlow Condensed', sans-serif", fontSize: "16px" },
  errorText: { color: "#D4564E", fontSize: "14px" },
  moveChip: {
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
  moveChipTitle: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    color: "#E8E3D3",
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  moveChipIcon: { color: "#A8332B", fontSize: "10px" },
  moveChipMode: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#E8C27A",
    border: "1px solid #5C4A2C",
    borderRadius: "3px",
    padding: "0 4px",
  },
  moveChipTarget: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "11px",
  },
  moveChipRoute: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#8C8A7E",
  },
  moveChipHint: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#5C5A50",
    marginTop: "2px",
  },
  notice: {
    position: "absolute",
    bottom: "1rem",
    left: "50%",
    transform: "translateX(-50%)",
    background: "#241A19",
    border: "1px solid #5A2420",
    color: "#D4564E",
    fontSize: "13px",
    padding: "0.5rem 0.9rem",
    borderRadius: "4px",
    zIndex: 150,
  },
  noticeWarn: {
    background: "#2A2415",
    border: "1px solid #5A4A2A",
    color: "#D9A44A",
  },
};
