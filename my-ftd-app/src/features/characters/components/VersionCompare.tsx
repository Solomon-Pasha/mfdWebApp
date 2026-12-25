// ---------------------------------------------------------------------------
// VersionCompare.tsx
// Compares two saved versions of a character (same or different branches):
// total XP of each, the difference, and a per-item breakdown of what
// changed — skill ranks, jutsu levels (with the half-cost rule), stunts
// and bloodlines (at the cost stored on each version), aspects and other
// sheet fields. Costs come from features/characters/lib/xpCost.ts, the same
// calculation the creator's ledger uses, applied client-side to the two
// snapshots. The older version (lower #) is A; Δ = B − A.
// ---------------------------------------------------------------------------

import { errorText } from "../../../shared/api";
import { useEffect, useMemo, useState } from "react";
import {
  makeVersionApi,
  snapshotJutsuLevels,
  snapshotSkillRanks,
  type VersionDetail,
  consequencesOf,
} from "../lib/characterVersions";
import { sheetXp, type SkillCostInfo } from "../lib/xpCost";
import { signedDelta } from "../../../shared/bonus/format";

interface Props {
  apiBaseUrl: string;
  characterId: string;
  versionIds: [string, string];
  skills: SkillCostInfo[];
  /** Registry element per jutsu id, for jutsu a snapshot doesn't describe. */
  registryElement: (id: number) => string | undefined;
  /** Stunt-action jutsu (no XP; features/characters/lib/xpCost.ts). */
  freeJutsu?: (id: number) => boolean;
  onClose: () => void;
}

interface Row {
  kind: "Skill" | "Jutsu" | "Stunt" | "Aspect" | "Item" | "Sheet";
  item: string;
  a: string;
  b: string;
  xpA: number | null;
  xpB: number | null;
}

export default function VersionCompare({ apiBaseUrl, characterId, versionIds, skills, registryElement, freeJutsu, onClose }: Props) {
  const [details, setDetails] = useState<[VersionDetail, VersionDetail] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const api = makeVersionApi(apiBaseUrl, characterId);
    Promise.all(versionIds.map((id) => api.get(id)))
      .then(([x, y]) => {
        if (cancelled) return;
        setDetails(x.version.number <= y.version.number ? [x, y] : [y, x]);
      })
      .catch((e) => !cancelled && setError(errorText(e, "Couldn't load versions.")));
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, characterId, versionIds]);

  const result = useMemo(() => {
    if (!details) return null;
    const [A, B] = details.map((d) => d.snapshot);

    // Element lookup: the snapshot's own record first (survives jutsu
    // being deleted), then the live registry.
    const elementOf = (id: number) =>
      A.jutsu.find((j) => j.jutsuId === id)?.element ??
      B.jutsu.find((j) => j.jutsuId === id)?.element ??
      registryElement(id) ??
      "?";
    const jutsuName = (id: number) =>
      A.jutsu.find((j) => j.jutsuId === id)?.name ?? B.jutsu.find((j) => j.jutsuId === id)?.name ?? `Jutsu #${id}`;

    const side = (s: typeof A) => {
      const skillRanks = snapshotSkillRanks(s);
      const jutsuLevels = snapshotJutsuLevels(s);
      const isCivilian = Boolean(s.sheet.isCivilian);
      const stunts = s.sheet.stunts ?? [];
      return { skillRanks, jutsuLevels, isCivilian, xp: sheetXp({ skillRanks, jutsuLevels, isCivilian, stunts }, skills, elementOf, freeJutsu) };
    };
    const a = side(A);
    const b = side(B);

    const rows: Row[] = [];
    for (const skill of skills) {
      const ra = a.skillRanks[skill.name] ?? 0;
      const rb = b.skillRanks[skill.name] ?? 0;
      rows.push({ kind: "Skill", item: skill.name, a: String(ra), b: String(rb), xpA: a.xp.skills[skill.name], xpB: b.xp.skills[skill.name] });
    }
    // Skills on a sheet but not in the registry cost nothing in the ledger
    // either; list them so the change is still visible.
    const known = new Set(skills.map((s) => s.name));
    for (const name of new Set([...Object.keys(a.skillRanks), ...Object.keys(b.skillRanks)])) {
      if (known.has(name)) continue;
      rows.push({ kind: "Skill", item: `${name} (not in registry)`, a: String(a.skillRanks[name] ?? 0), b: String(b.skillRanks[name] ?? 0), xpA: null, xpB: null });
    }
    const jutsuIds = new Set([...Object.keys(a.jutsuLevels), ...Object.keys(b.jutsuLevels)].map(Number));
    for (const id of jutsuIds) {
      const la = a.jutsuLevels[id];
      const lb = b.jutsuLevels[id];
      rows.push({
        kind: "Jutsu",
        item: `${jutsuName(id)} (${elementOf(id)})`,
        a: la === undefined ? "—" : `L${la}`,
        b: lb === undefined ? "—" : `L${lb}`,
        xpA: a.xp.jutsu[id] ?? 0,
        xpB: b.xp.jutsu[id] ?? 0,
      });
    }
    // Stunts (bloodlines included): one row per stunt id, priced as stored
    // on each side; a repeatable stunt shows ×n.
    const stuntIds = new Set([...a.xp.stunts, ...b.xp.stunts].map((x) => x.stuntId));
    for (const id of stuntIds) {
      const ea = a.xp.stunts.filter((x) => x.stuntId === id);
      const eb = b.xp.stunts.filter((x) => x.stuntId === id);
      const label = (e: typeof ea) => (e.length === 0 ? "—" : e.length === 1 ? "✓" : `×${e.length}`);
      rows.push({
        kind: "Stunt",
        item: (eb[0] ?? ea[0]).name,
        a: label(ea),
        b: label(eb),
        xpA: ea.reduce((t, x) => t + x.xpCost, 0),
        xpB: eb.reduce((t, x) => t + x.xpCost, 0),
      });
    }
    const aspA = (A.sheet.aspects ?? []).map((x) => x.name);
    const aspB = (B.sheet.aspects ?? []).map((x) => x.name);
    for (const name of new Set([...aspA, ...aspB])) {
      rows.push({ kind: "Aspect", item: name, a: aspA.includes(name) ? "✓" : "—", b: aspB.includes(name) ? "✓" : "—", xpA: null, xpB: null });
    }
    // Items carried: quantity on each side, and whether armour is worn
    const carried = (i?: { quantity: number; worn?: boolean }) => (i ? `×${i.quantity}${i.worn ? ", worn" : ""}` : "—");
    const [itemsA, itemsB] = [A.sheet.inventory ?? [], B.sheet.inventory ?? []];
    for (const id of new Set([...itemsA, ...itemsB].map((x) => x.itemId))) {
      const [ia, ib] = [itemsA.find((x) => x.itemId === id), itemsB.find((x) => x.itemId === id)];
      rows.push({ kind: "Item", item: (ib ?? ia)!.name, a: carried(ia), b: carried(ib), xpA: null, xpB: null });
    }
    const field = (item: string, va: unknown, vb: unknown) =>
      rows.push({ kind: "Sheet", item, a: String(va ?? "—"), b: String(vb ?? "—"), xpA: null, xpB: null });
    field("Name", A.sheet.name, B.sheet.name);
    field("Civilian", Boolean(A.sheet.isCivilian) ? "yes" : "no", Boolean(B.sheet.isCivilian) ? "yes" : "no");
    field("NPC", Boolean(A.sheet.isNpc) ? "yes" : "no", Boolean(B.sheet.isNpc) ? "yes" : "no");
    field("Fate points", A.sheet.fatePoints, B.sheet.fatePoints);
    const marks = (boxes?: boolean[]) => (boxes ?? []).map((x) => (x ? "■" : "□")).join("") || "—";
    field("Physical stress", marks(A.sheet.physicalStress?.boxes), marks(B.sheet.physicalStress?.boxes));
    field("Mental stress", marks(A.sheet.mentalStress?.boxes), marks(B.sheet.mentalStress?.boxes));
    const injuries = (x: typeof A.sheet) => consequencesOf(x).map((c) => `${c.severity}: ${c.text ?? "?"}`).join(", ") || "—";
    field("Consequences", injuries(A.sheet), injuries(B.sheet));
    const cp = (c: typeof A.sheet.chakra) => (c ? `${c.currentChakra}/${c.maxChakra}` : "—");
    field("Chakra", cp(A.sheet.chakra), cp(B.sheet.chakra));

    return { a, b, rows };
  }, [details, skills, registryElement]);

  const visibleRows = result?.rows.filter((r) => showAll || r.a !== r.b) ?? [];

  return (
    <div style={styles.backdrop} onClick={onClose}>
      <div style={styles.dialog} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Compare versions">
        <div style={styles.titleRow}>
          <span style={styles.title}>Compare versions</span>
          <button style={styles.close} onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        {error && <p style={styles.error}>{error}</p>}
        {!error && !result && <p style={styles.muted}>Loading versions…</p>}

        {details && result && (
          <>
            <div style={styles.totals}>
              {([0, 1] as const).map((i) => {
                const d = details[i];
                const xp = i === 0 ? result.a.xp : result.b.xp;
                return (
                  <div key={i} style={styles.totalCard}>
                    <div style={styles.cardLabel}>
                      {i === 0 ? "A" : "B"} · #{d.version.number} · {d.version.branchName}
                    </div>
                    <div style={styles.cardMessage}>{d.version.message ?? "(no message)"}</div>
                    <div style={styles.cardDate}>{new Date(d.version.createdAt).toLocaleString()}</div>
                    <div style={styles.bigNumber}>{xp.total} xp</div>
                    <div style={styles.cardDate}>
                      skills {xp.skillTotal} · jutsu {xp.jutsuTotal} · stunts {xp.stuntTotal}
                    </div>
                  </div>
                );
              })}
              <div style={styles.totalCard}>
                <div style={styles.cardLabel}>Difference (B − A)</div>
                <div style={{ ...styles.bigNumber, color: deltaColor(result.b.xp.total - result.a.xp.total) }}>
                  {signedDelta(result.b.xp.total - result.a.xp.total)} xp
                </div>
                <div style={styles.cardDate}>
                  skills {signedDelta(result.b.xp.skillTotal - result.a.xp.skillTotal)} · jutsu{" "}
                  {signedDelta(result.b.xp.jutsuTotal - result.a.xp.jutsuTotal)} · stunts{" "}
                  {signedDelta(result.b.xp.stuntTotal - result.a.xp.stuntTotal)}
                </div>
              </div>
            </div>

            <label style={styles.toggle}>
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show unchanged items
            </label>

            <div style={styles.tableWrap}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>Kind</th>
                    <th style={styles.th}>Item</th>
                    <th style={styles.thNum}>A</th>
                    <th style={styles.thNum}>B</th>
                    <th style={styles.thNum}>XP A</th>
                    <th style={styles.thNum}>XP B</th>
                    <th style={styles.thNum}>Δ XP</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ ...styles.td, ...styles.muted }}>
                        No differences.
                      </td>
                    </tr>
                  )}
                  {visibleRows.map((r) => {
                    const delta = r.xpA === null || r.xpB === null ? null : r.xpB - r.xpA;
                    return (
                      <tr key={`${r.kind}:${r.item}`}>
                        <td style={{ ...styles.td, ...styles.muted }}>{r.kind}</td>
                        <td style={styles.td}>{r.item}</td>
                        <td style={styles.tdNum}>{r.a}</td>
                        <td style={styles.tdNum}>{r.b}</td>
                        <td style={styles.tdNum}>{r.xpA ?? "—"}</td>
                        <td style={styles.tdNum}>{r.xpB ?? "—"}</td>
                        <td style={{ ...styles.tdNum, color: delta === null ? "#6E6A62" : deltaColor(delta) }}>
                          {delta === null ? "no xp" : signedDelta(delta)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p style={styles.note}>
              Elemental jutsu below the strongest in their element cost half, so changing one jutsu can move another's cost.
              Aspects and condition cost no XP.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function deltaColor(n: number) {
  return n > 0 ? "#C9A86A" : n < 0 ? "#7FA394" : "#9A958A";
}

const mono = "'IBM Plex Mono', monospace";

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.6)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
  },
  dialog: {
    background: "#1C1C22",
    color: "#E8E3D3",
    border: "1px solid #B08D57",
    borderRadius: "6px",
    width: "min(860px, 94vw)",
    maxHeight: "88vh",
    display: "flex",
    flexDirection: "column",
    padding: "1rem 1.25rem",
    fontFamily: "'IBM Plex Sans', sans-serif",
  },
  titleRow: { display: "flex", alignItems: "center", marginBottom: "0.75rem" },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "20px",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "#B08D57",
  },
  close: { marginLeft: "auto", background: "none", border: "none", color: "#E8E3D3", fontSize: "22px", cursor: "pointer" },
  totals: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.75rem", marginBottom: "0.75rem" },
  totalCard: { background: "#15151A", border: "1px solid #2E2E36", borderRadius: "4px", padding: "0.6rem 0.75rem" },
  cardLabel: { fontFamily: mono, fontSize: "12px", color: "#B08D57" },
  cardMessage: { fontSize: "13px", marginTop: "0.2rem" },
  cardDate: { fontFamily: mono, fontSize: "11px", color: "#9A958A" },
  bigNumber: { fontFamily: mono, fontSize: "24px", margin: "0.35rem 0 0.1rem" },
  toggle: { fontSize: "12px", color: "#9A958A", marginBottom: "0.4rem" },
  tableWrap: { overflowY: "auto", border: "1px solid #2E2E36", borderRadius: "4px" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: "13px" },
  th: {
    textAlign: "left",
    padding: "0.35rem 0.5rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#9A958A",
    borderBottom: "1px solid #2E2E36",
    position: "sticky",
    top: 0,
    background: "#1C1C22",
  },
  thNum: {
    textAlign: "right",
    padding: "0.35rem 0.5rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#9A958A",
    borderBottom: "1px solid #2E2E36",
    position: "sticky",
    top: 0,
    background: "#1C1C22",
  },
  td: { padding: "0.3rem 0.5rem", borderBottom: "1px solid #24242B" },
  tdNum: { padding: "0.3rem 0.5rem", borderBottom: "1px solid #24242B", textAlign: "right", fontFamily: mono },
  muted: { color: "#9A958A" },
  error: { color: "#D06A5F" },
  note: { fontSize: "11px", color: "#9A958A", marginTop: "0.5rem" },
};
