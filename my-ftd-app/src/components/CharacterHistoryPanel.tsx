// ---------------------------------------------------------------------------
// CharacterHistoryPanel.tsx
// Git-log-like history of a character's saves, shown in the character
// creator. Every save is an immutable version; versions sit on branches
// ("main" by default). See Controllers/CharacterVersionsController.cs.
//
// Layout: a branch bar (click a branch to switch the sheet to its head —
// the checked-out branch is also what combat uses; × deletes a branch other
// than main / the active one), then the log newest first. Each branch gets
// a coloured lane: a dot on its versions and a line from its head down to
// the version it was branched from. Per version: View (load read-only),
// Restore (save it as a new version on the current branch), Branch (new
// branch from it). Tick two versions to compare their XP.
//
// The panel only renders and reports intents; the creator owns the state
// and the server calls.
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react";
import type { VersionLog } from "../lib/characterVersions";

const LANE_COLORS = ["#B08D57", "#5C7A6E", "#7A8FB0", "#A8678A", "#C2A14D", "#6E9A8C", "#9A7A5C"];
const LANE_WIDTH = 14;

interface Props {
  log: VersionLog;
  viewingVersionId: string | null;
  busy: boolean;
  onView: (versionId: string) => void;
  onRestore: (versionId: string) => void;
  onBranch: (versionId: string, name: string) => void;
  onCheckout: (branch: string) => void;
  onDeleteBranch: (branch: string) => void;
  onCompare: (aId: string, bId: string) => void;
}

export default function CharacterHistoryPanel({
  log,
  viewingVersionId,
  busy,
  onView,
  onRestore,
  onBranch,
  onCheckout,
  onDeleteBranch,
  onCompare,
}: Props) {
  const [expanded, setExpanded] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [branchingFrom, setBranchingFrom] = useState<string | null>(null);
  const [branchName, setBranchName] = useState("");

  // Lanes: existing branches first (main first, as the server orders them),
  // then names only found on versions (deleted branches).
  const lanes = useMemo(() => {
    const names = log.branches.map((b) => b.name);
    for (const v of log.versions) if (!names.includes(v.branchName)) names.push(v.branchName);
    return names;
  }, [log]);

  const rowIndex = useMemo(() => new Map(log.versions.map((v, i) => [v.id, i] as const)), [log]);

  // Each lane spans the rows from its newest version down to where it
  // forked (its base version) or its oldest version.
  const laneSpans = useMemo(() => {
    const spans = new Map<string, [number, number]>();
    log.versions.forEach((v, i) => {
      const s = spans.get(v.branchName);
      spans.set(v.branchName, s ? [Math.min(s[0], i), Math.max(s[1], i)] : [i, i]);
    });
    for (const b of log.branches) {
      const head = rowIndex.get(b.headVersionId);
      const base = b.baseVersionId ? rowIndex.get(b.baseVersionId) : undefined;
      const s = spans.get(b.name);
      const lo = Math.min(s?.[0] ?? Infinity, head ?? Infinity);
      const hi = Math.max(s?.[1] ?? -Infinity, base ?? -Infinity, head ?? -Infinity);
      if (Number.isFinite(lo) && Number.isFinite(hi)) spans.set(b.name, [lo, hi]);
    }
    return spans;
  }, [log, rowIndex]);

  const headsByVersion = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const b of log.branches) m.set(b.headVersionId, [...(m.get(b.headVersionId) ?? []), b.name]);
    return m;
  }, [log]);

  const numberById = useMemo(() => new Map(log.versions.map((v) => [v.id, v.number] as const)), [log]);
  const versionById = useMemo(() => new Map(log.versions.map((v) => [v.id, v] as const)), [log]);

  function toggleSelect(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(-2)
    );
  }

  const laneColor = (name: string) => LANE_COLORS[lanes.indexOf(name) % LANE_COLORS.length];

  return (
    <section style={styles.panel}>
      <button style={styles.header} onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
        <span style={styles.chevron}>{expanded ? "▾" : "▸"}</span>
        <span style={styles.title}>History</span>
        <span style={styles.headerTag}>
          on <b style={{ color: laneColor(log.activeBranch) }}>{log.activeBranch}</b> · {log.versions.length} version
          {log.versions.length === 1 ? "" : "s"}
        </span>
      </button>

      {expanded && (
        <>
          <div style={styles.branchBar}>
            {log.branches.map((b) => {
              const active = b.name === log.activeBranch;
              return (
                <span
                  key={b.name}
                  style={{ ...styles.branchChip, borderColor: laneColor(b.name), ...(active ? styles.branchChipActive : {}) }}
                >
                  <button
                    style={styles.chipButton}
                    disabled={busy || active}
                    onClick={() => onCheckout(b.name)}
                    title={active ? "Current branch — this is the sheet combat uses" : `Switch the sheet to ${b.name}'s latest version`}
                  >
                    <span style={{ ...styles.dot, background: laneColor(b.name) }} />
                    {b.name}
                    {active && <span style={styles.activeTag}>active</span>}
                  </button>
                  {b.name !== "main" && !active && (
                    <button
                      style={styles.chipDelete}
                      disabled={busy}
                      onClick={() => onDeleteBranch(b.name)}
                      title={`Delete branch ${b.name} (its versions stay in the log)`}
                      aria-label={`Delete branch ${b.name}`}
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })}
          </div>

          <div style={styles.compareBar}>
            <span style={styles.hint}>
              {selected.length < 2
                ? "Tick two versions to compare XP."
                : `#${numberById.get(selected[0])} ↔ #${numberById.get(selected[1])}`}
            </span>
            <button
              style={{ ...styles.smallButton, ...(selected.length === 2 ? {} : styles.disabled) }}
              disabled={selected.length !== 2}
              onClick={() => onCompare(selected[0], selected[1])}
            >
              Compare
            </button>
          </div>

          <div style={styles.log}>
            {log.versions.map((v, i) => {
              const heads = headsByVersion.get(v.id) ?? [];
              const parent = v.parentVersionId ? versionById.get(v.parentVersionId) : undefined;
              const fork = !v.parentVersionId
                ? log.branches.find((b) => b.name === v.branchName)?.baseVersionId
                : undefined;
              const viewing = v.id === viewingVersionId;
              return (
                <div key={v.id}>
                  <div style={{ ...styles.row, ...(viewing ? styles.rowViewing : {}) }}>
                    <div style={{ ...styles.graph, width: lanes.length * LANE_WIDTH }}>
                      {lanes.map((lane, li) => {
                        const span = laneSpans.get(lane);
                        const inSpan = span && i >= span[0] && i <= span[1];
                        const color = LANE_COLORS[li % LANE_COLORS.length];
                        return (
                          <span key={lane} style={{ ...styles.lane, left: li * LANE_WIDTH }}>
                            {inSpan && (
                              <span
                                style={{
                                  ...styles.laneLine,
                                  background: color,
                                  top: span[0] === i ? "50%" : 0,
                                  bottom: span[1] === i ? "50%" : 0,
                                }}
                              />
                            )}
                            {lane === v.branchName && <span style={{ ...styles.laneDot, background: color }} />}
                          </span>
                        );
                      })}
                    </div>

                    <input
                      type="checkbox"
                      checked={selected.includes(v.id)}
                      onChange={() => toggleSelect(v.id)}
                      aria-label={`Select version ${v.number} to compare`}
                      style={styles.check}
                    />

                    <div style={styles.body}>
                      <div style={styles.line1}>
                        <span style={styles.number}>#{v.number}</span>
                        <span style={styles.message}>{v.message ?? <i style={styles.muted}>(no message)</i>}</span>
                        {heads.map((h) => (
                          <span key={h} style={{ ...styles.headLabel, borderColor: laneColor(h), color: laneColor(h) }}>
                            {h}
                            {h === log.activeBranch ? " · active" : ""}
                          </span>
                        ))}
                      </div>
                      <div style={styles.line2}>
                        <span style={{ color: laneColor(v.branchName) }}>{v.branchName}</span>
                        {" · "}
                        {new Date(v.createdAt).toLocaleString()}
                        {v.authorName ? ` · ${v.authorName}` : ""}
                        {parent && parent.branchName !== v.branchName && ` · from #${parent.number} (${parent.branchName})`}
                        {fork && ` · branched from #${numberById.get(fork) ?? "?"}`}
                      </div>
                    </div>

                    <div style={styles.actions}>
                      <button style={styles.smallButton} disabled={busy} onClick={() => onView(v.id)} title="Load this version read-only">
                        View
                      </button>
                      <button
                        style={styles.smallButton}
                        disabled={busy}
                        onClick={() => onRestore(v.id)}
                        title={`Save this version as a new version on ${log.activeBranch}`}
                      >
                        Restore
                      </button>
                      <button
                        style={styles.smallButton}
                        disabled={busy}
                        onClick={() => {
                          setBranchingFrom(branchingFrom === v.id ? null : v.id);
                          setBranchName("");
                        }}
                        title="Start a new branch from this version"
                      >
                        Branch
                      </button>
                    </div>
                  </div>

                  {branchingFrom === v.id && (
                    <div style={styles.branchForm}>
                      <input
                        style={styles.input}
                        autoFocus
                        placeholder="new-branch-name"
                        value={branchName}
                        onChange={(e) => setBranchName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && branchName.trim()) {
                            onBranch(v.id, branchName.trim());
                            setBranchingFrom(null);
                          }
                          if (e.key === "Escape") setBranchingFrom(null);
                        }}
                      />
                      <button
                        style={{ ...styles.smallButton, ...(branchName.trim() ? {} : styles.disabled) }}
                        disabled={!branchName.trim() || busy}
                        onClick={() => {
                          onBranch(v.id, branchName.trim());
                          setBranchingFrom(null);
                        }}
                      >
                        Create &amp; switch
                      </button>
                      <span style={styles.hint}>The new branch becomes the active sheet.</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

const styles: Record<string, React.CSSProperties> = {
  panel: {
    background: "#1C1C22",
    border: "1px solid #2E2E36",
    borderLeft: "3px solid #B08D57",
    borderRadius: "4px",
    padding: "0.5rem 0.75rem 0.75rem",
  },
  header: {
    display: "flex",
    alignItems: "baseline",
    gap: "0.5rem",
    width: "100%",
    background: "none",
    border: "none",
    color: "#E8E3D3",
    cursor: "pointer",
    padding: "0.25rem 0",
    textAlign: "left",
  },
  chevron: { color: "#B08D57", width: "1em" },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
  },
  headerTag: { marginLeft: "auto", fontSize: "12px", color: "#9A958A", fontFamily: "'IBM Plex Mono', monospace" },
  branchBar: { display: "flex", flexWrap: "wrap", gap: "0.4rem", margin: "0.5rem 0" },
  branchChip: {
    display: "inline-flex",
    alignItems: "center",
    border: "1px solid",
    borderRadius: "999px",
    background: "#15151A",
    fontSize: "12px",
  },
  branchChipActive: { background: "#2A261D" },
  chipButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.35rem",
    background: "none",
    border: "none",
    color: "#E8E3D3",
    padding: "0.2rem 0.6rem",
    cursor: "pointer",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "12px",
  },
  chipDelete: {
    background: "none",
    border: "none",
    borderLeft: "1px solid #2E2E36",
    color: "#9A958A",
    cursor: "pointer",
    padding: "0.2rem 0.45rem",
  },
  activeTag: {
    fontSize: "10px",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    color: "#B08D57",
  },
  dot: { width: 8, height: 8, borderRadius: "50%", display: "inline-block" },
  compareBar: { display: "flex", alignItems: "center", gap: "0.5rem", margin: "0.25rem 0 0.5rem" },
  hint: { fontSize: "12px", color: "#9A958A" },
  log: { maxHeight: "320px", overflowY: "auto", borderTop: "1px solid #2E2E36" },
  row: {
    display: "flex",
    alignItems: "stretch",
    gap: "0.5rem",
    borderBottom: "1px solid #24242B",
    minHeight: "44px",
  },
  rowViewing: { background: "#2A261D" },
  graph: { position: "relative", flexShrink: 0 },
  lane: { position: "absolute", top: 0, bottom: 0, width: LANE_WIDTH },
  laneLine: { position: "absolute", left: LANE_WIDTH / 2 - 1, width: 2 },
  laneDot: {
    position: "absolute",
    left: LANE_WIDTH / 2 - 5,
    top: "50%",
    marginTop: -5,
    width: 10,
    height: 10,
    borderRadius: "50%",
    border: "2px solid #1C1C22",
    boxSizing: "border-box",
  },
  check: { alignSelf: "center", accentColor: "#B08D57" },
  body: { flex: 1, minWidth: 0, padding: "0.3rem 0" },
  line1: { display: "flex", alignItems: "baseline", gap: "0.4rem", flexWrap: "wrap" },
  number: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "12px", color: "#B08D57" },
  message: { fontSize: "13px", overflow: "hidden", textOverflow: "ellipsis" },
  muted: { color: "#6E6A62" },
  headLabel: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    border: "1px solid",
    borderRadius: "3px",
    padding: "0 0.3rem",
  },
  line2: { fontSize: "11px", color: "#9A958A", fontFamily: "'IBM Plex Mono', monospace" },
  actions: { display: "flex", alignItems: "center", gap: "0.25rem", flexShrink: 0 },
  smallButton: {
    background: "#15151A",
    color: "#E8E3D3",
    border: "1px solid #3A3A44",
    borderRadius: "3px",
    padding: "0.15rem 0.45rem",
    fontSize: "11px",
    cursor: "pointer",
    fontFamily: "'IBM Plex Sans', sans-serif",
  },
  disabled: { opacity: 0.45, cursor: "not-allowed" },
  branchForm: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    padding: "0.4rem 0 0.4rem 2rem",
    borderBottom: "1px solid #24242B",
  },
  input: {
    background: "#15151A",
    color: "#E8E3D3",
    border: "1px solid #3A3A44",
    borderRadius: "3px",
    padding: "0.2rem 0.4rem",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "12px",
  },
};
