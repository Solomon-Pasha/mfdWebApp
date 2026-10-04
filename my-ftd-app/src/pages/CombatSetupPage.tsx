// ---------------------------------------------------------------------------
// CombatSetupPage.tsx
// Lets the GM define the combat map before launching.
// Shows a live 2D top-down canvas preview that updates as the grid
// dimensions change, then POSTs to /api/combat and navigates to the
// isometric board.
// ---------------------------------------------------------------------------

import { useRef, useEffect, useState } from "react";
import { useNavigate } from "react-router";

const MIN = 1;
const MAX = 8;
const CELL = 52;   // px per cell in the 2D preview
const GAP  = 3;    // gap between cells

interface ZoneSetup {
  col: number;
  row: number;
  label: string;
}

function defaultZones(cols: number, rows: number): ZoneSetup[] {
  const zones: ZoneSetup[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      zones.push({ col: c, row: r, label: `Zone ${r * cols + c + 1}` });
  return zones;
}

// Draw the top-down 2D preview onto the canvas
function drawPreview(
  canvas: HTMLCanvasElement,
  cols: number,
  rows: number,
  hoveredZone: { col: number; row: number } | null
) {
  const W = cols * (CELL + GAP) - GAP + 2;
  const H = rows * (CELL + GAP) - GAP + 2;
  canvas.width  = W;
  canvas.height = H;

  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, W, H);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = 1 + c * (CELL + GAP);
      const y = 1 + r * (CELL + GAP);
      const isHovered = hoveredZone?.col === c && hoveredZone?.row === r;
      const isCentre  = c === Math.floor(cols / 2) && r === Math.floor(rows / 2);

      // Cell fill
      ctx.fillStyle = isCentre
        ? "#2A2820"
        : isHovered ? "#242430" : "#1C1C22";
      ctx.fillRect(x, y, CELL, CELL);

      // Cell border
      ctx.strokeStyle = isCentre ? "#B08D57" : isHovered ? "#4A4A58" : "#2A2A30";
      ctx.lineWidth   = isCentre ? 1.5 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);

      // Zone label
      const label = `Z${r * cols + c + 1}`;
      ctx.fillStyle   = isCentre ? "#B08D57" : "#4A4A58";
      ctx.font        = `10px 'IBM Plex Mono', monospace`;
      ctx.textAlign   = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + CELL / 2, y + CELL / 2);

      // Centre marker (spawn point)
      if (isCentre) {
        ctx.fillStyle = "#A8332B";
        ctx.beginPath();
        ctx.arc(x + CELL / 2, y + CELL / 2 - 10, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

export default function CombatSetupPage() {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [cols, setCols]         = useState(4);
  const [rows, setRows]         = useState(3);
  const [name, setName]         = useState("New combat");
  const [isCanonical, setIsCanonical] = useState(false);
  const [hovered, setHovered]   = useState<{ col: number; row: number } | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError]       = useState<string | null>(null);

  // Redraw preview whenever dims or hover changes
  useEffect(() => {
    if (canvasRef.current) drawPreview(canvasRef.current, cols, rows, hovered);
  }, [cols, rows, hovered]);

  function handleCanvasMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const c = Math.floor(x / (CELL + GAP));
    const r = Math.floor(y / (CELL + GAP));
    if (c >= 0 && c < cols && r >= 0 && r < rows) {
      setHovered({ col: c, row: r });
    } else {
      setHovered(null);
    }
  }

  async function handleLaunch() {
    setError(null);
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

      // 2. Add all zones
      const zones = defaultZones(cols, rows);
      for (const z of zones) {
        await fetch(`/api/combat/${session.id}/zones`, {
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
      }

      // 3. Navigate to the board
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
                onMouseMove={handleCanvasMouseMove}
                onMouseLeave={() => setHovered(null)}
                style={{ cursor: "crosshair", display: "block" }}
              />
            </div>
            <p style={s.previewHint}>
              Red dot = spawn zone &nbsp;·&nbsp; Gold border = centre zone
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
