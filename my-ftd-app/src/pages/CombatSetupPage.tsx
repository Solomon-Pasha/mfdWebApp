// ---------------------------------------------------------------------------
// CombatSetupPage.tsx
// Lets the GM define the combat map before launching.
// Shows a live 2D top-down canvas preview that updates as the grid
// dimensions change. Characters are chosen from saved character sheets and
// can be removed and moved:
//   • right-click a character to pick it up (it turns semi-transparent)
//   • right-click any zone to drop it there
//   • Escape (or right-clicking its own zone) cancels the move
// A zone holds at most MAX_ENTITIES_PER_ZONE (16) characters; adding to or
// dropping into a full zone shows a warning and is refused.
// Launch POSTs to /api/combat, adds each character from its sheet
// (POST .../entities/from-character) and navigates to the isometric board.
// ---------------------------------------------------------------------------

import { useRef, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { MAX_ENTITIES_PER_ZONE, type CharacterSummary } from "../combat/types";

const MIN = 1;
const MAX = 8;
const CELL = 52;   // px per cell in the 2D preview
const GAP  = 3;    // gap between cells
const MARKER_RADIUS = 5;
const MARKER_RADIUS_CROWDED = 4;   // used when a cell holds more than 8
const MARKERS_PER_ROW = 4;
const MARKER_SPACING = 12;
const MARKER_SPACING_CROWDED = 10;

const PLAYER_COLOURS = ["#A8332B", "#3B7DD8", "#4CA35A", "#C9A227", "#8E5BC2", "#D9762B"];

interface ZoneSetup {
  col: number;
  row: number;
  label: string;
}

interface Cell {
  col: number;
  row: number;
}

interface PlayerMarker extends Cell {
  id: string;            // local marker id (not the character id)
  characterId: string;
  name: string;          // base character name; NPC repeats are numbered for display
  isNpc: boolean;
  colour: string;
}

function centreOf(cols: number, rows: number): Cell {
  // Must match the board's spawn zone: floor((n - 1) / 2)
  return { col: Math.floor((cols - 1) / 2), row: Math.floor((rows - 1) / 2) };
}

function createMarker(character: CharacterSummary, index: number, cell: Cell): PlayerMarker {
  return {
    id: crypto.randomUUID(),
    characterId: character.id,
    name: character.name,
    isNpc: character.isNpc,
    colour: PLAYER_COLOURS[index % PLAYER_COLOURS.length],
    ...cell,
  };
}

/**
 * Names as they'll appear in the combat. The server numbers repeat NPCs in
 * the order they're added ("Bandit", "Bandit 2", …); characters are added in
 * list order on launch, so this matches.
 */
function displayNames(players: PlayerMarker[]): Map<string, string> {
  const seen = new Map<string, number>();
  const names = new Map<string, string>();
  for (const p of players) {
    const n = (seen.get(p.characterId) ?? 0) + 1;
    seen.set(p.characterId, n);
    names.set(p.id, n > 1 ? `${p.name} ${n}` : p.name);
  }
  return names;
}

function countInCell(players: PlayerMarker[], cell: Cell, excludeId?: string | null) {
  return players.filter(p => p.col === cell.col && p.row === cell.row && p.id !== excludeId).length;
}

function defaultZones(cols: number, rows: number): ZoneSetup[] {
  const zones: ZoneSetup[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      zones.push({ col: c, row: r, label: `Zone ${r * cols + c + 1}` });
  return zones;
}

function cellOrigin(col: number, row: number) {
  return { x: 1 + col * (CELL + GAP), y: 1 + row * (CELL + GAP) };
}

// Positions for several markers sharing one cell.
//   ≤ 8  : up to 4 above the zone label, the next 4 below it
//   9–16 : four rows of four, smaller markers (the label is hidden)
function markerPositions(count: number, x: number, y: number) {
  const crowded = count > 8;
  const rowYs   = crowded
    ? [y + 8, y + 19, y + CELL - 19, y + CELL - 8]
    : [y + 11, y + CELL - 11];
  const spacing = crowded ? MARKER_SPACING_CROWDED : MARKER_SPACING;
  const positions: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const line = Math.floor(i / MARKERS_PER_ROW);
    const inLine = Math.min(MARKERS_PER_ROW, count - line * MARKERS_PER_ROW);
    const slot = i % MARKERS_PER_ROW;
    positions.push({
      x: x + CELL / 2 + (slot - (inLine - 1) / 2) * spacing,
      y: rowYs[Math.min(line, rowYs.length - 1)],
    });
  }
  return positions;
}

// Draw the top-down 2D preview onto the canvas.
// Pure: it only reads its arguments and never changes them.
function drawPreview(
  canvas: HTMLCanvasElement,
  cols: number,
  rows: number,
  hovered: Cell | null,
  players: PlayerMarker[],
  selectedId: string | null
) {
  const W = cols * (CELL + GAP) - GAP + 2;
  const H = rows * (CELL + GAP) - GAP + 2;
  canvas.width  = W;
  canvas.height = H;

  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, W, H);

  const centre = centreOf(cols, rows);

  const perCell = new Map<string, number>();
  for (const p of players) {
    const key = `${p.col},${p.row}`;
    perCell.set(key, (perCell.get(key) ?? 0) + 1);
  }

  // 1. Grid
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const { x, y } = cellOrigin(c, r);
      const isHovered = hovered?.col === c && hovered?.row === r;
      const isCentre  = c === centre.col && r === centre.row;

      ctx.fillStyle = isCentre ? "#2A2820" : isHovered ? "#242430" : "#1C1C22";
      ctx.fillRect(x, y, CELL, CELL);

      ctx.strokeStyle = isCentre ? "#B08D57" : isHovered ? "#4A4A58" : "#2A2A30";
      ctx.lineWidth   = isCentre ? 1.5 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);

      // Zone label — hidden when the cell is crowded with markers
      if ((perCell.get(`${c},${r}`) ?? 0) <= 8) {
        ctx.fillStyle    = isCentre ? "#B08D57" : "#4A4A58";
        ctx.font         = `10px 'IBM Plex Mono', monospace`;
        ctx.textAlign    = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`Z${r * cols + c + 1}`, x + CELL / 2, y + CELL / 2);
      }
    }
  }

  // 2. Drop target: dashed outline in the carried character's colour,
  //    or red if that zone is already full
  const selected = players.find(p => p.id === selectedId);
  if (selected && hovered) {
    const { x, y } = cellOrigin(hovered.col, hovered.row);
    const full = countInCell(players, hovered, selected.id) >= MAX_ENTITIES_PER_ZONE &&
                 !(selected.col === hovered.col && selected.row === hovered.row);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = full ? "#D94A4A" : selected.colour;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 2.5, y + 2.5, CELL - 5, CELL - 5);
    ctx.restore();
  }

  // 3. Characters, drawn once each, after the grid so nothing paints over them
  const byCell = new Map<string, PlayerMarker[]>();
  for (const p of players) {
    const key = `${p.col},${p.row}`;
    const group = byCell.get(key);
    if (group) group.push(p);
    else byCell.set(key, [p]);
  }

  for (const group of byCell.values()) {
    const { x, y } = cellOrigin(group[0].col, group[0].row);
    const positions = markerPositions(group.length, x, y);

    const radius = group.length > 8 ? MARKER_RADIUS_CROWDED : MARKER_RADIUS;

    group.forEach((p, i) => {
      ctx.save();
      ctx.globalAlpha = p.id === selectedId ? 0.35 : 1;
      ctx.fillStyle = p.colour;
      ctx.beginPath();
      ctx.arc(positions[i].x, positions[i].y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }
}

export default function CombatSetupPage() {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const markerCount = useRef(0);   // drives marker colours

  const [cols, setCols]         = useState(5);
  const [rows, setRows]         = useState(5);
  const [name, setName]         = useState("New combat");
  const [isCanonical, setIsCanonical] = useState(false);
  const [hovered, setHovered]   = useState<Cell | null>(null);
  const [players, setPlayers]   = useState<PlayerMarker[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError]       = useState<string | null>(null);
  const [warning, setWarning]   = useState<string | null>(null);

  // Saved characters to choose from
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [charsLoading, setCharsLoading] = useState(true);
  const [charsError, setCharsError] = useState<string | null>(null);
  const [pickId, setPickId] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/characters", { credentials: "include" })
      .then(async r => {
        if (!r.ok) throw new Error(`Couldn't load characters (${r.status})`);
        return r.json() as Promise<CharacterSummary[]>;
      })
      .then(data => { if (!cancelled) { setCharacters(data); setCharsLoading(false); } })
      .catch(err => {
        if (!cancelled) {
          setCharsError(err instanceof Error ? err.message : "Couldn't load characters.");
          setCharsLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, []);

  // Auto-dismiss warnings
  useEffect(() => {
    if (!warning) return;
    const t = setTimeout(() => setWarning(null), 4000);
    return () => clearTimeout(t);
  }, [warning]);

  const names = displayNames(players);

  // Redraw whenever anything the preview shows changes
  useEffect(() => {
    if (canvasRef.current) drawPreview(canvasRef.current, cols, rows, hovered, players, selectedId);
  }, [cols, rows, hovered, players, selectedId]);

  // Keep characters on the board when the grid shrinks
  useEffect(() => {
    setPlayers(ps =>
      ps.some(p => p.col >= cols || p.row >= rows)
        ? ps.map(p => ({ ...p, col: Math.min(p.col, cols - 1), row: Math.min(p.row, rows - 1) }))
        : ps
    );
  }, [cols, rows]);

  // Escape cancels a move in progress
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function cellFromEvent(e: React.MouseEvent<HTMLCanvasElement>): Cell | null {
    const rect = e.currentTarget.getBoundingClientRect();
    const c = Math.floor((e.clientX - rect.left) / (CELL + GAP));
    const r = Math.floor((e.clientY - rect.top) / (CELL + GAP));
    return c >= 0 && c < cols && r >= 0 && r < rows ? { col: c, row: r } : null;
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const cell = cellFromEvent(e);
    // Only update state when the hovered cell actually changes, to avoid
    // re-rendering and redrawing on every pixel of movement
    setHovered(prev =>
      prev && cell && prev.col === cell.col && prev.row === cell.row ? prev : cell
    );
  }

  // Right-click: pick up a character, or drop the one being carried
  function handleContextMenu(e: React.MouseEvent<HTMLCanvasElement>) {
    e.preventDefault(); // suppress the browser's context menu
    const cell = cellFromEvent(e);
    if (!cell) return;

    if (selectedId) {
      const carried = players.find(p => p.id === selectedId);
      const sameCell = carried && carried.col === cell.col && carried.row === cell.row;
      if (!sameCell && countInCell(players, cell, selectedId) >= MAX_ENTITIES_PER_ZONE) {
        // Refuse, but keep carrying so another zone can be picked
        setWarning(`Z${cell.row * cols + cell.col + 1} is full — a zone can hold at most ${MAX_ENTITIES_PER_ZONE} characters.`);
        return;
      }
      setPlayers(ps => ps.map(p => (p.id === selectedId ? { ...p, ...cell } : p)));
      setSelectedId(null);
      return;
    }

    const here = players.filter(p => p.col === cell.col && p.row === cell.row);
    if (here.length > 0) setSelectedId(here[here.length - 1].id);
  }

  // Player characters may only be added once; NPC sheets can repeat
  const usedPcIds = new Set(players.filter(p => !p.isNpc).map(p => p.characterId));

  function addPlayer() {
    const character = characters.find(c => c.id === pickId);
    if (!character) return;
    if (!character.isNpc && usedPcIds.has(character.id)) {
      setWarning(`${character.name} is already in this combat.`);
      return;
    }
    const centre = centreOf(cols, rows);
    if (countInCell(players, centre) >= MAX_ENTITIES_PER_ZONE) {
      setWarning(`The starting zone is full (${MAX_ENTITIES_PER_ZONE}). Move some characters out first.`);
      return;
    }
    const marker = createMarker(character, markerCount.current++, centre);
    setPlayers(ps => [...ps, marker]);
    if (!character.isNpc) setPickId("");   // PCs can't be picked twice
  }

  function removePlayer(id: string) {
    setPlayers(ps => ps.filter(p => p.id !== id));
    setSelectedId(sel => (sel === id ? null : sel));
  }

  async function handleLaunch() {
    setError(null);

    // Shrinking the grid can push characters into edge zones; make sure no
    // zone is over capacity before creating anything on the server.
    const overfull = defaultZones(cols, rows).find(z =>
      countInCell(players, z) > MAX_ENTITIES_PER_ZONE);
    if (overfull) {
      setWarning(`Z${overfull.row * cols + overfull.col + 1} has more than ${MAX_ENTITIES_PER_ZONE} characters. Move some out before launching.`);
      return;
    }

    setCreating(true);
    try {
      // 1. Create the combat session
      const sessionRes = await fetch("/api/combat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name: name.trim() || "Combat", isCanonical }),
      });
      if (!sessionRes.ok) throw new Error(`Failed to create session (${sessionRes.status})`);
      const session = await sessionRes.json();

      // 2. Add all zones, remembering each zone's server id by grid position
      const zoneIdByCell = new Map<string, string>();
      for (const z of defaultZones(cols, rows)) {
        const zoneRes = await fetch(`/api/combat/${session.id}/zones`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            label: z.label,
            x: z.col,
            y: z.row,
            borderNorth: 0,
            borderSouth: 0,
            borderEast: 0,
            borderWest: 0,
          }),
        });
        if (!zoneRes.ok) throw new Error(`Failed to create zone (${zoneRes.status})`);
        const created = await zoneRes.json();
        zoneIdByCell.set(`${z.col},${z.row}`, created.id);
      }

      // 3. Add each character from its sheet (initiative, stress, chakra,
      //    aspects are read server-side), in the zone it was placed in
      for (const p of players) {
        const entityRes = await fetch(`/api/combat/${session.id}/entities/from-character`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            characterId: p.characterId,
            zoneId: zoneIdByCell.get(`${p.col},${p.row}`),
          }),
        });
        if (!entityRes.ok) {
          const body = await entityRes.json().catch(() => null);
          throw new Error(body?.message ?? `Failed to add ${names.get(p.id)} (${entityRes.status})`);
        }
      }

      // 4. Navigate to the board
      navigate(`/combat/${session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setCreating(false);
    }
  }

  const canvasW = cols * (CELL + GAP) - GAP + 2;
  const canvasH = rows * (CELL + GAP) - GAP + 2;

  return (
    <div style={s.page}>
      <div style={s.shell}>
        <header style={s.header}>
          <button type="button" style={s.backLink} onClick={() => navigate("/characters?tab=combat")}>
            ← Back to Combat
          </button>
          <p style={s.eyebrow}>Combat simulator</p>
          <h1 style={s.title}>New combat</h1>
        </header>

        <div style={s.body}>
          {/* Left: controls */}
          <div style={s.controls}>
            <div style={s.field}>
              <label style={s.label}>Combat name</label>
              <input
                style={s.input}
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Rooftop ambush"
              />
            </div>

            <div style={s.field}>
              <label style={s.label}>Columns — {cols}</label>
              <input
                style={s.range}
                type="range" min={MIN} max={MAX} value={cols}
                onChange={e => setCols(Number(e.target.value))}
              />
              <div style={s.rangeLabels}>
                <span>{MIN}</span><span>{MAX}</span>
              </div>
            </div>

            <div style={s.field}>
              <label style={s.label}>Rows — {rows}</label>
              <input
                style={s.range}
                type="range" min={MIN} max={MAX} value={rows}
                onChange={e => setRows(Number(e.target.value))}
              />
              <div style={s.rangeLabels}>
                <span>{MIN}</span><span>{MAX}</span>
              </div>
            </div>

            <div style={s.field}>
              <label style={s.label}>Characters — {players.length}</label>
              <div style={s.addRow}>
                <select
                  style={s.select}
                  value={pickId}
                  onChange={e => setPickId(e.target.value)}
                  disabled={charsLoading || !!charsError || characters.length === 0}
                >
                  <option value="">
                    {charsLoading ? "Loading characters…"
                      : charsError ? "Couldn't load characters"
                      : characters.length === 0 ? "No saved characters"
                      : "Choose a character…"}
                  </option>
                  {characters.map(c => {
                    const taken = !c.isNpc && usedPcIds.has(c.id);
                    return (
                      <option key={c.id} value={c.id} disabled={taken}>
                        {c.name} {c.isNpc ? "(NPC)" : "(PC)"}{taken ? " — added" : ""}
                      </option>
                    );
                  })}
                </select>
                <button
                  style={{ ...s.smallButton, ...(pickId ? {} : s.smallButtonDisabled) }}
                  onClick={addPlayer}
                  disabled={!pickId}
                >
                  + Add
                </button>
              </div>
              {charsError && <p style={s.error}>{charsError}</p>}
              <ul style={s.playerList}>
                {players.map(p => (
                  <li
                    key={p.id}
                    style={{ ...s.playerRow, ...(p.id === selectedId ? s.playerRowSelected : {}) }}
                    onClick={() => setSelectedId(sel => (sel === p.id ? null : p.id))}
                  >
                    <span style={{ ...s.swatch, background: p.colour }} />
                    <span style={s.playerName}>{names.get(p.id)}</span>
                    {p.isNpc && <span style={s.npcTag}>NPC</span>}
                    <span style={s.playerZone}>Z{p.row * cols + p.col + 1}</span>
                    <button
                      style={s.removeButton}
                      aria-label={`Remove ${names.get(p.id)}`}
                      onClick={e => {
                        e.stopPropagation();
                        removePlayer(p.id);
                      }}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              {players.length === 0 && (
                <p style={s.emptyHint}>No characters yet — you can also add them later from the board.</p>
              )}
            </div>

            <div style={s.field}>
              <label style={s.checkLabel}>
                <input
                  type="checkbox"
                  checked={isCanonical}
                  onChange={e => setIsCanonical(e.target.checked)}
                />
                <span>
                  Canonical combat
                  <span style={s.checkHint}> — results can be applied to character sheets</span>
                </span>
              </label>
            </div>

            <div style={s.stats}>
              <div style={s.stat}>
                <span style={s.statVal}>{cols * rows}</span>
                <span style={s.statKey}>zones</span>
              </div>
              <div style={s.stat}>
                <span style={s.statVal}>{cols}</span>
                <span style={s.statKey}>wide</span>
              </div>
              <div style={s.stat}>
                <span style={s.statVal}>{rows}</span>
                <span style={s.statKey}>deep</span>
              </div>
            </div>

            {warning && <p style={s.warning}>⚠ {warning}</p>}
            {error && <p style={s.error}>{error}</p>}

            <button
              style={{ ...s.launch, ...(creating ? s.launchDisabled : {}) }}
              onClick={handleLaunch}
              disabled={creating}
            >
              {creating ? "Creating…" : "Launch combat →"}
            </button>
          </div>

          {/* Right: 2D preview */}
          <div style={s.previewWrap}>
            <p style={s.previewLabel}>Map preview — top-down</p>
            <div style={{ ...s.canvasWrap, width: canvasW, height: canvasH }}>
              <canvas
                ref={canvasRef}
                onPointerMove={handlePointerMove}
                onPointerLeave={() => setHovered(null)}
                onContextMenu={handleContextMenu}
                style={{ cursor: selectedId ? "grabbing" : "crosshair", display: "block" }}
              />
            </div>
            <p style={s.previewHint}>
              Gold border = starting zone for new characters &nbsp;·&nbsp; Right-click a character
              to pick it up, right-click a zone to drop it &nbsp;·&nbsp; Esc cancels &nbsp;·&nbsp;
              Max {MAX_ENTITIES_PER_ZONE} per zone
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: {
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
    fontFamily: "'IBM Plex Sans', sans-serif",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    padding: "3rem 1.5rem",
  },
  shell: {
    width: "100%",
    maxWidth: "860px",
  },
  header: {
    borderBottom: "1px solid #2A2A30",
    paddingBottom: "1rem",
    marginBottom: "2rem",
  },
  backLink: {
    background: "transparent",
    border: "none",
    padding: 0,
    marginBottom: "0.75rem",
    color: "#B08D57",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    letterSpacing: "0.03em",
    cursor: "pointer",
  },
  eyebrow: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "12px",
    letterSpacing: "0.06em",
    color: "#5C5A50",
    margin: "0 0 0.25rem",
    textTransform: "uppercase",
  },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "36px",
    margin: 0,
    color: "#E8E3D3",
    fontWeight: 400,
  },
  body: {
    display: "grid",
    gridTemplateColumns: "260px 1fr",
    gap: "3rem",
    alignItems: "start",
  },
  controls: {
    display: "flex",
    flexDirection: "column",
    gap: "1.25rem",
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: "0.4rem",
  },
  label: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    color: "#8C8A7E",
    letterSpacing: "0.02em",
  },
  input: {
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "14px",
    padding: "0.45rem 0.75rem",
    outline: "none",
  },
  range: {
    width: "100%",
    accentColor: "#B08D57",
  },
  rangeLabels: {
    display: "flex",
    justifyContent: "space-between",
    fontSize: "10px",
    color: "#4A4840",
    fontFamily: "'IBM Plex Mono', monospace",
    marginTop: "2px",
  },
  addRow: {
    display: "flex",
    gap: "0.4rem",
    alignItems: "stretch",
  },
  select: {
    flex: 1,
    minWidth: 0,
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "13px",
    padding: "0.35rem 0.5rem",
  },
  smallButtonDisabled: {
    opacity: 0.4,
    cursor: "default",
  },
  npcTag: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "9px",
    color: "#8C8A7E",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    padding: "0 4px",
  },
  emptyHint: {
    fontSize: "11px",
    color: "#5C5A50",
    margin: 0,
  },
  warning: {
    color: "#D9A44A",
    fontSize: "13px",
    margin: 0,
  },
  smallButton: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#B08D57",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.15rem 0.6rem",
    cursor: "pointer",
  },
  playerList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    maxHeight: "180px",
    overflowY: "auto",
  },
  playerRow: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    padding: "0.35rem 0.5rem",
    background: "#1C1C22",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    cursor: "pointer",
    fontSize: "13px",
  },
  playerRowSelected: {
    borderColor: "#B08D57",
    opacity: 0.7,
  },
  swatch: {
    width: "10px",
    height: "10px",
    borderRadius: "50%",
    flexShrink: 0,
  },
  playerName: {
    flex: 1,
    color: "#E8E3D3",
  },
  playerZone: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#5C5A50",
  },
  removeButton: {
    background: "transparent",
    border: "none",
    color: "#5C5A50",
    fontSize: "16px",
    lineHeight: 1,
    cursor: "pointer",
    padding: "0 0.2rem",
  },
  checkLabel: {
    display: "flex",
    gap: "0.5rem",
    alignItems: "flex-start",
    fontSize: "13px",
    color: "#E8E3D3",
    cursor: "pointer",
    lineHeight: 1.4,
  },
  checkHint: {
    color: "#5C5A50",
    fontSize: "12px",
  },
  stats: {
    display: "flex",
    gap: "1rem",
    padding: "0.75rem",
    background: "#1C1C22",
    borderRadius: "4px",
    border: "1px solid #2A2A30",
  },
  stat: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    flex: 1,
  },
  statVal: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "22px",
    color: "#B08D57",
  },
  statKey: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#5C5A50",
  },
  error: {
    color: "#D4564E",
    fontSize: "13px",
    margin: 0,
  },
  launch: {
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.8rem 1.25rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    letterSpacing: "0.02em",
    cursor: "pointer",
    marginTop: "0.5rem",
  },
  launchDisabled: {
    opacity: 0.5,
    cursor: "default",
  },
  previewWrap: {
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
  },
  previewLabel: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "12px",
    color: "#5C5A50",
    margin: 0,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
  },
  canvasWrap: {
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    overflow: "hidden",
    background: "#15151A",
  },
  previewHint: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#3A3A40",
    margin: 0,
  },
};
