// ---------------------------------------------------------------------------
// CombatBoardPage.tsx
// Isometric combat board. Pixi.js rendering logic lives in isoRenderer.ts;
// inspection panel components live in InspectPanel.tsx; shared types in
// combat/types.ts. This file owns session fetch, Pixi lifecycle, pan/zoom,
// right-click hit testing, and the page layout.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router";
import * as PIXI from "pixi.js";

import {
  TW, TH, CUBE_H, COL,
  isoX, isoY, pointInTile,
  drawTile, drawCube, redrawTiles,
} from "../combat/isoRenderer";
import { ZonePanel, EntityPanel } from "../combat/InspectPanel";
import type {
  CombatSession, CombatEntity, CombatZone, CardinalDir, PanelKind,
} from "../combat/types";

// ── Component ─────────────────────────────────────────────────────────────────

export default function CombatBoardPage() {
  const { id }   = useParams<{ id: string }>();
  const navigate = useNavigate();

  const mountRef   = useRef<HTMLDivElement>(null);
  const appRef     = useRef<PIXI.Application | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const sceneRef   = useRef<{
    world: PIXI.Container;
    zones: CombatZone[];
    entities: Record<string, CombatEntity>;
    centreCol: number;
    centreRow: number;
  } | null>(null);

  const [session, setSession]             = useState<CombatSession | null>(null);
  const [loading, setLoading]             = useState(true);
  const [error, setError]                 = useState<string | null>(null);
  const [panel, setPanel]                 = useState<PanelKind | null>(null);
  const [highlightEdge, setHighlightEdge] = useState<CardinalDir | null>(null);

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

  // ── Redraw tile layer when highlighted edge changes ────────────────────────

  useEffect(() => {
    const sc = sceneRef.current;
    if (!sc || !panel || panel.kind !== "zone") return;
    redrawTiles(
      sc.world, sc.zones,
      sc.centreCol, sc.centreRow,
      panel.zone.id, highlightEdge
    );
  }, [highlightEdge, panel]);

  // ── Pixi initialisation ────────────────────────────────────────────────────

  useEffect(() => {
    if (!session || !mountRef.current) return;

    const { zones, entities } = session;
    if (zones.length === 0) return;

    const maxCol    = Math.max(...zones.map(z => z.position.x));
    const maxRow    = Math.max(...zones.map(z => z.position.y));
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

      // World container — pan = position, zoom = scale
      const world = new PIXI.Container();
      app.stage.addChild(world);
      world.x = (mountEl.clientWidth  || 800) / 2 - isoX(centreCol, centreRow);
      world.y = (mountEl.clientHeight || 600) / 2 - isoY(centreCol, centreRow);

      sceneRef.current = { world, zones, entities, centreCol, centreRow };

      const sorted = [...zones].sort(
        (a, b) => (a.position.x + a.position.y) - (b.position.x + b.position.y)
      );

      // Tiles (must remain at world child index 0 for redrawTiles)
      const tileG = new PIXI.Graphics();
      for (const z of sorted)
        drawTile(tileG, z.position.x, z.position.y,
          z.position.x === centreCol && z.position.y === centreRow, null);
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

      // Placeholder cube entity
      const cubeG = new PIXI.Graphics();
      drawCube(cubeG, centreCol, centreRow);
      world.addChild(cubeG);

      const entityLabel = new PIXI.Text({
        text: "Entity",
        style: { fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, fill: 0xE8E3D3 },
      });
      entityLabel.anchor.set(0.5, 1);
      entityLabel.x = isoX(centreCol, centreRow);
      entityLabel.y = isoY(centreCol, centreRow) - CUBE_H - TH / 4 - 6;
      world.addChild(entityLabel);

      // ── Pan and zoom ───────────────────────────────────────────────────────
      const ZOOM_MIN = 0.25, ZOOM_MAX = 4.0, ZOOM_STEP = 0.001;
      const canvas   = app.canvas as HTMLCanvasElement;

      function onWheel(e: WheelEvent) {
        e.preventDefault();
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

      let dragging = false, lastX = 0, lastY = 0;
      function onPointerDown(e: PointerEvent) {
        if (e.button !== 0) return;
        dragging = true; lastX = e.clientX; lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = "grabbing";
      }
      function onPointerMove(e: PointerEvent) {
        if (!dragging) return;
        world.x += e.clientX - lastX;
        world.y += e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY;
      }
      function onPointerUp() { dragging = false; canvas.style.cursor = "grab"; }

      // ── Right-click hit testing ────────────────────────────────────────────
      function onContextMenu(e: MouseEvent) {
        e.preventDefault();
        const rect  = canvas.getBoundingClientRect();
        const scale = world.scale.x;
        const wx    = (e.clientX - rect.left  - world.x) / scale;
        const wy    = (e.clientY - rect.top   - world.y) / scale;

        // Entity hit (checked first — it renders on top)
        const ecx      = isoX(centreCol, centreRow);
        const ecy      = isoY(centreCol, centreRow);
        const inEntity =
          wx >= ecx - TW / 4 && wx <= ecx + TW / 4 &&
          wy >= ecy - CUBE_H - TH / 4 && wy <= ecy + TH / 4;

        if (inEntity) {
          const entityList = Object.values(entities);
          const entity: CombatEntity = entityList[0] ?? {
            id: "placeholder", characterId: "", name: "Entity",
            isTakenOut: false, fatePoints: 0,
            consequences: [], characterAspectTexts: [],
            usedCharacterAspects: [], temporaryAspects: [],
          };
          setPanel({ kind: "entity", entity, x: e.clientX, y: e.clientY });
          setHighlightEdge(null);
          return;
        }

        // Zone hit
        for (const zone of zones) {
          if (pointInTile(wx, wy, zone.position.x, zone.position.y)) {
            setPanel({ kind: "zone", zone, x: e.clientX, y: e.clientY });
            setHighlightEdge(null);
            return;
          }
        }

        // Empty space — dismiss
        setPanel(null);
        setHighlightEdge(null);
      }

      canvas.addEventListener("wheel",        onWheel,       { passive: false });
      canvas.addEventListener("pointerdown",   onPointerDown);
      canvas.addEventListener("pointermove",   onPointerMove);
      canvas.addEventListener("pointerup",     onPointerUp);
      canvas.addEventListener("pointercancel", onPointerUp);
      canvas.addEventListener("contextmenu",   onContextMenu);
      canvas.style.cursor = "grab";

      cleanupRef.current = () => {
        canvas.removeEventListener("wheel",        onWheel);
        canvas.removeEventListener("pointerdown",   onPointerDown);
        canvas.removeEventListener("pointermove",   onPointerMove);
        canvas.removeEventListener("pointerup",     onPointerUp);
        canvas.removeEventListener("pointercancel", onPointerUp);
        canvas.removeEventListener("contextmenu",   onContextMenu);
      };

    }).catch(err => { if (!cancelled) setError(`Pixi init failed: ${err}`); });

    return () => {
      cancelled = true;
      cleanupRef.current?.();
      cleanupRef.current = null;
      sceneRef.current   = null;
      appRef.current?.destroy(true, { children: true });
      appRef.current = null;
    };
  }, [session]);

  const closePanel = useCallback(() => {
    setPanel(null);
    setHighlightEdge(null);
  }, []);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div style={s.page}>
      <header style={s.header}>
        <button style={s.backBtn} onClick={() => navigate("/combat/new")}>← Back</button>
        {session && (
          <div style={s.headerMeta}>
            <span style={s.sessionName}>{session.name}</span>
            <span style={s.pill}>{session.isCanonical ? "Canonical" : "Theoretical"}</span>
            <span style={s.pill}>Round {session.round}</span>
            <span style={s.pill}>{session.zones.length} zones</span>
          </div>
        )}
      </header>

      <div style={s.boardWrap}>
        {loading && <div style={s.statusOverlay}><p style={s.status}>Loading session…</p></div>}
        {error   && <div style={s.statusOverlay}><p style={s.errorText}>{error}</p></div>}
        {!loading && !error && <div ref={mountRef} style={s.canvasMount} />}

        {panel?.kind === "zone" && (
          <ZonePanel
            zone={panel.zone}
            x={panel.x} y={panel.y}
            highlightEdge={highlightEdge}
            onHighlight={edge => setHighlightEdge(prev => prev === edge ? null : edge)}
            onClose={closePanel}
          />
        )}

        {panel?.kind === "entity" && (
          <EntityPanel
            entity={panel.entity}
            x={panel.x} y={panel.y}
            onClose={closePanel}
          />
        )}
      </div>
    </div>
  );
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
};
