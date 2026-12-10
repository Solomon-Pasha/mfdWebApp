// ---------------------------------------------------------------------------
// CombatSummaryPage.tsx
// Shown after "End fight" on the combat board (/combat/:id/summary).
// Lists every combatant's end state — stress tracks, pending stress,
// consequences, chakra, fate points, Taken Out — plus the skills on
// their sheet, with opponents (characters you don't own) first.
// "Download log" saves GET /api/combat/{id}/log as a .txt file: every
// logged roll and outcome by round, then each combatant's final state.
//
// Data comes from GET /api/combat/{id}/summary (CombatController.Summary).
// The session lives in server memory, so this page only works until the
// backend restarts.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { CombatSummary, CombatSummaryEntity } from "../lib/types";
import { aspectBonusForRank } from "../../skills/lib/skillData";

export default function CombatSummaryPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<CombatSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/combat/${id}/summary`, { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) {
          const b = await r.json().catch(() => null);
          throw new Error(b?.message ?? `Couldn't load the fight (${r.status}).`);
        }
        return r.json();
      })
      .then((data: CombatSummary) => !cancelled && setSummary(data))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Couldn't load the fight."));
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function downloadLog() {
    setDownloading(true);
    setDownloadError(null);
    try {
      const r = await fetch(`/api/combat/${id}/log`, { credentials: "include" });
      if (!r.ok) throw new Error(`Couldn't download the log (${r.status}).`);
      const blob = await r.blob();
      // Use the server's filename (from Content-Disposition) when it sends one.
      const disposition = r.headers.get("Content-Disposition") ?? "";
      const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
      const filename = match ? decodeURIComponent(match[1]) : "combat-log.txt";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Couldn't download the log.");
    } finally {
      setDownloading(false);
    }
  }

  const opponents = summary?.combatants.filter((c) => !c.isYours) ?? [];
  const yours = summary?.combatants.filter((c) => c.isYours) ?? [];
  // If you own everyone (or no one), "opponents" means nothing — show one list.
  const split = opponents.length > 0 && yours.length > 0;

  return (
    <div style={s.page}>
      <header style={s.header}>
        <button style={s.ghostBtn} onClick={() => navigate(`/combat/${id}`)}>← Back to board</button>
        {summary && (
          <div style={s.headerMeta}>
            <span style={s.title}>{summary.name}</span>
            <span style={s.pill}>{summary.isCanonical ? "Canonical" : "Theoretical"}</span>
            <span style={s.pill}>
              {summary.phase === "Ended" ? `Ended · round ${summary.round}` : `Round ${summary.round}`}
            </span>
          </div>
        )}
        <div style={{ flex: 1 }} />
        {summary && (
          <button style={s.primaryBtn} onClick={downloadLog} disabled={downloading}>
            {downloading ? "Preparing…" : `Download log (${summary.logEntries} entries)`}
          </button>
        )}
        <button style={s.ghostBtn} onClick={() => navigate("/combat/new")}>New fight</button>
      </header>

      <main style={s.main}>
        {downloadError && <p style={s.error}>{downloadError}</p>}
        {error && <p style={s.error}>{error}</p>}
        {!summary && !error && <p style={s.muted}>Loading the results…</p>}

        {summary && summary.combatants.length === 0 && (
          <p style={s.muted}>Nobody took part in this fight.</p>
        )}

        {summary && split && (
          <>
            <Section title="Opponents" combatants={opponents} />
            <Section title="Your characters" combatants={yours} />
          </>
        )}
        {summary && !split && summary.combatants.length > 0 && (
          <Section title="Combatants" combatants={summary.combatants} />
        )}
      </main>
    </div>
  );
}

function Section({ title, combatants }: { title: string; combatants: CombatSummaryEntity[] }) {
  return (
    <section style={s.section}>
      <h2 style={s.sectionTitle}>
        {title} <span style={s.count}>{combatants.length}</span>
      </h2>
      <div style={s.grid}>
        {combatants.map((c) => (
          <CombatantCard key={c.id} c={c} />
        ))}
      </div>
    </section>
  );
}

function CombatantCard({ c }: { c: CombatSummaryEntity }) {
  return (
    <article style={{ ...s.card, ...(c.isTakenOut ? s.cardOut : {}) }}>
      <div style={s.cardHead}>
        <span style={s.name}>{c.name}</span>
        {c.isTakenOut && <span style={s.outBadge}>Taken out</span>}
      </div>

      <Track label="Physical" boxes={c.physicalStress} />
      <Track label="Mental" boxes={c.mentalStress} />
      {c.pendingStress > 0 && (
        <p style={s.warn}>{c.pendingStress} stress still waiting on consequences</p>
      )}

      <div style={s.statRow}>
        {c.chakraMax > 0 && (
          <Stat label="Chakra" value={`${c.chakraCurrent} / ${c.chakraMax}`} danger={c.chakraCurrent < 0} />
        )}
        <Stat label="Fate points" value={String(c.fatePoints)} />
      </div>

      <div style={s.block}>
        <p style={s.blockLabel}>Consequences</p>
        {c.consequences.length === 0 ? (
          <p style={s.muted}>None</p>
        ) : (
          c.consequences.map((q, i) => (
            <p key={i} style={s.consequence}>
              <span style={s.severity}>{q.severity}</span>
              <span style={s.trackTag}>{q.track}</span>
              {q.text}
            </p>
          ))
        )}
      </div>

      <div style={s.block}>
        <p style={s.blockLabel}>Skills</p>
        {c.skills.length === 0 ? (
          <p style={s.muted}>No skills on the sheet</p>
        ) : (
          <div style={s.skills}>
            {c.skills.map((sk) => (
              <div key={sk.name} style={s.skillRow}>
                <span>{sk.name}</span>
                <span style={s.mono}>
                  {sk.rank} <span style={s.ab}>AB +{aspectBonusForRank(sk.rank)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

function Track({ label, boxes }: { label: string; boxes: boolean[] }) {
  return (
    <div style={s.trackRow}>
      <span style={s.trackLabel}>{label}</span>
      <div style={s.boxes}>
        {boxes.map((filled, i) => (
          <span key={i} style={{ ...s.box, ...(filled ? s.boxFilled : {}) }}>
            {i + 1}
          </span>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div style={s.stat}>
      <span style={s.blockLabel}>{label}</span>
      <span style={{ ...s.mono, fontSize: "16px", color: danger ? "#D4564E" : "#E8E3D3" }}>{value}</span>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: {
    minHeight: "100vh",
    background: "#15151A",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: "1rem",
    padding: "0.75rem 1.25rem",
    borderBottom: "1px solid #2A2A30",
    background: "#1C1C22",
    flexWrap: "wrap",
  },
  headerMeta: { display: "flex", alignItems: "center", gap: "0.75rem" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "20px" },
  pill: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "11px",
    color: "#A8A595",
    border: "1px solid #3A3A40",
    borderRadius: "10px",
    padding: "2px 8px",
  },
  ghostBtn: {
    background: "transparent",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#8C8A7E",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    padding: "0.3rem 0.75rem",
    cursor: "pointer",
  },
  primaryBtn: {
    background: "#B08D57",
    border: "none",
    borderRadius: "4px",
    color: "#15151A",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    padding: "0.4rem 0.9rem",
    cursor: "pointer",
  },
  main: { maxWidth: "1100px", margin: "0 auto", padding: "1.5rem 1.25rem" },
  section: { marginBottom: "2rem" },
  sectionTitle: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "18px",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#B08D57",
    fontWeight: 500,
    borderBottom: "1px solid #2A2A30",
    paddingBottom: "0.4rem",
    margin: "0 0 1rem",
  },
  count: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "13px", color: "#8C8A7E" },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
    gap: "1rem",
  },
  card: {
    background: "#1C1C22",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    padding: "0.9rem 1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
  },
  cardOut: { borderColor: "#5A2420" },
  cardHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" },
  name: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "20px" },
  outBadge: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "12px",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#E8E3D3",
    background: "#A8332B",
    borderRadius: "3px",
    padding: "2px 6px",
  },
  trackRow: { display: "grid", gridTemplateColumns: "70px 1fr", alignItems: "center", gap: "0.5rem" },
  trackLabel: { fontSize: "12px", color: "#A8A595" },
  boxes: { display: "flex", gap: "4px", flexWrap: "wrap" },
  box: {
    width: "22px",
    height: "22px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    border: "1px solid #4A4A52",
    borderRadius: "3px",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "11px",
    color: "#8C8A7E",
  },
  boxFilled: { background: "#A8332B", borderColor: "#D4564E", color: "#E8E3D3" },
  statRow: { display: "flex", gap: "1.5rem" },
  stat: { display: "flex", flexDirection: "column" },
  block: { borderTop: "1px solid #2A2A30", paddingTop: "0.5rem" },
  blockLabel: {
    fontSize: "11px",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#8C8A7E",
    margin: "0 0 0.3rem",
  },
  consequence: { fontSize: "13px", margin: "0.2rem 0", display: "flex", gap: "0.4rem", alignItems: "baseline" },
  severity: { fontSize: "11px", color: "#D4564E", fontWeight: 600 },
  trackTag: { fontSize: "11px", color: "#8C8A7E" },
  skills: { display: "flex", flexDirection: "column", gap: "2px" },
  skillRow: { display: "flex", justifyContent: "space-between", fontSize: "13px" },
  mono: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "13px" },
  ab: { fontSize: "11px", color: "#5C7A6E" },
  warn: { fontSize: "12px", color: "#D9A441", margin: 0 },
  muted: { fontSize: "13px", color: "#7A786E", margin: 0 },
  error: { fontSize: "13px", color: "#D4564E" },
};
