// ---------------------------------------------------------------------------
// StuntLinks.tsx
// "Stunts" panel under the skill and jutsu editors: which stunts this skill
// or jutsu is a requirement for, and (skills) which stunts unlock the skill,
// e.g. Sealsmith → Sealing (rules: Stunts). For a jutsu it also lists stunts
// that need N jutsu of its element and combination stunts that include it
// or its element (Buff Stacking: all jutsu of one element are
// interchangeable). Reads GET /api/stunts and the skill / jutsu itself, so
// the editors don't have to pass anything but the id. Matching lives in
// features/stunts/lib/stunts.ts (stuntsForSkill / stuntsForJutsu), shared with the list
// badges on the Skills and Jutsu tabs.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { describeLinks, stuntsForJutsu, stuntsForSkill, useStunts, type StuntLink } from "../lib/stunts";
import { api } from "../../../shared/api";
import { parseTags } from "../../../shared/tags";

type Props =
  | { kind: "skill"; skillId: number; apiBaseUrl?: string }
  | { kind: "jutsu"; jutsuId: number; apiBaseUrl?: string };

export default function StuntLinks(props: Props) {
  const apiBaseUrl = props.apiBaseUrl ?? "/api";
  const { stunts, loading } = useStunts(apiBaseUrl);
  const [subject, setSubject] = useState<{ name: string; element?: string; category?: string; tags: string[] } | null>(null);
  const id = props.kind === "skill" ? props.skillId : props.jutsuId;

  useEffect(() => {
    let cancelled = false;
    api(`${apiBaseUrl}/${props.kind === "skill" ? "skills" : "jutsu"}/${id}`)
      .then((row) => { if (!cancelled && row) {
        setSubject({ name: row.name, element: row.element, category: row.category, tags: parseTags(row.tagsJson) });
      } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [apiBaseUrl, props.kind, id]);

  const { requiredBy, unlockedBy, bonuses } = useMemo(() => {
    if (!subject) return { requiredBy: [] as StuntLink[], unlockedBy: [] as StuntLink[], bonuses: [] as StuntLink[] };
    const links = props.kind === "skill"
      ? stuntsForSkill(subject.name, stunts, { category: subject.category, tags: subject.tags })
      : stuntsForJutsu(id, subject.element, stunts, { name: subject.name, tags: subject.tags });
    return {
      requiredBy: links.filter((l) => l.kind === "requires" || l.kind === "combines"),
      unlockedBy: links.filter((l) => l.kind === "unlocks"),
      bonuses: links.filter((l) => l.kind === "bonus"),
    };
  }, [stunts, subject, props.kind, id]);

  if (loading || !subject) return null;

  return (
    <section style={st.card}>
      <h3 style={st.title}>Stunts</h3>
      {unlockedBy.length > 0 && (
        <>
          <p style={st.label}>Unlocked by</p>
          <List lines={unlockedBy} />
        </>
      )}
      {bonuses.length > 0 && (
        <>
          <p style={st.label}>Bonuses from</p>
          <List lines={bonuses} />
        </>
      )}
      <p style={st.label}>{props.kind === "skill" ? "Requirement for" : "Requirement for / used by"}</p>
      {requiredBy.length > 0 ? <List lines={requiredBy} /> : <p style={st.muted}>No stunt needs this {props.kind}.</p>}
    </section>
  );
}

function List({ lines }: { lines: StuntLink[] }) {
  return (
    <ul style={st.list}>
      {lines.map((l, i) => (
        <li key={`${l.stunt.id}-${i}`} style={st.row}>
          <Link to={`/stunts/${l.stunt.id}`} style={st.link}>{l.stunt.name}</Link>
          <span style={st.why}>{l.why}</span>
          <span style={st.cost}>{l.stunt.xpCost} xp</span>
        </li>
      ))}
    </ul>
  );
}

const st: Record<string, React.CSSProperties> = {
  card: {
    maxWidth: "860px", margin: "1.5rem auto 0", padding: "1rem", display: "flex", flexDirection: "column", gap: "0.4rem",
    background: "#1C1C22", border: "1px solid #2A2A30", borderRadius: "4px",
  },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "17px", color: "#B08D57", margin: 0 },
  label: { fontSize: "11px", color: "#8C8A7E", margin: "0.3rem 0 0", textTransform: "uppercase", letterSpacing: "0.06em" },
  muted: { fontSize: "12px", color: "#5C5A50", margin: 0 },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "2px" },
  row: { display: "flex", gap: "0.75rem", alignItems: "baseline", fontSize: "13px" },
  link: { color: "#E8E3D3", textDecoration: "none", fontFamily: "'Barlow Condensed', sans-serif", fontSize: "15px" },
  why: { color: "#7A786E", fontSize: "11px", fontFamily: "'IBM Plex Mono', monospace", flex: 1 },
  badge: {
    fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px", color: "#9D8BC4",
    border: "1px solid #3A3350", borderRadius: "3px", padding: "1px 4px", cursor: "help",
  },
  cost: { color: "#B08D57", fontSize: "11px", fontFamily: "'IBM Plex Mono', monospace" },
};

/**
 * Small "n stunts" badge for skill / jutsu list rows; hover lists them.
 * Canonical skills and jutsu have no editor link, so this is where their
 * stunt links show.
 */
export function StuntBadge({ links }: { links: StuntLink[] }) {
  if (links.length === 0) return null;
  const unlocks = links.some((l) => l.kind === "unlocks");
  const n = new Set(links.map((l) => l.stunt.id)).size;
  return (
    <span style={st.badge} title={describeLinks(links)}>
      {unlocks ? "unlocked by stunt · " : ""}{n} stunt{n === 1 ? "" : "s"}
    </span>
  );
}
