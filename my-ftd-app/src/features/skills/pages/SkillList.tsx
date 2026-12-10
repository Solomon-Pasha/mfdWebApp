// ---------------------------------------------------------------------------
// SkillList.tsx
// Displays all skills grouped by category with links to the skill editor.
// Mirrors CharacterList's structure. Lives inside the Skills tab of
// MainScreen.
// Rows show a badge for stunts that need / unlock the skill or jutsu.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { Link } from "react-router";
import { StuntBadge } from "../../stunts/components/StuntLinks";
import { stuntsForSkill, useStunts } from "../../stunts/lib/stunts";
import { SKILL_CATEGORIES } from "../lib/skillData";

interface SkillEntry {
  id: number;
  name: string;
  category: string;
  costMultiplier: number;
  requiresSpecialization: boolean;
  description: string;
  isCanonical: boolean;
  creatorId?: string | null;
}

interface SkillListProps {
  apiBaseUrl?: string;
  refreshKey?: number;
}

function formatMultiplier(m: number): string {
  return Number.isInteger(m) ? `${m}×` : `${m.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}×`;
}

export default function SkillList({ apiBaseUrl = "/api", refreshKey = 0 }: SkillListProps) {
  const { stunts } = useStunts(apiBaseUrl); // for the per-row stunt badges
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`${apiBaseUrl}/skills`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`Server responded with ${r.status}`);
        return r.json() as Promise<SkillEntry[]>;
      })
      .then((data) => { if (!cancelled) { setSkills(data); setLoading(false); } })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load skills.");
          setLoading(false);
        }
      });

    return () => { cancelled = true; };
  }, [apiBaseUrl, refreshKey]);

  async function handleDelete(id: number, name: string) {
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
    setDeleting(id);
    setDeleteError(null);
    try {
      const r = await fetch(`${apiBaseUrl}/skills/${id}`, { method: "DELETE" });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        throw new Error(body?.message ?? `Server responded with ${r.status}`);
      }
      setSkills((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete skill.");
    } finally {
      setDeleting(null);
    }
  }

  const byCategory = SKILL_CATEGORIES.map(({ id, label }) => ({
    id,
    label,
    skills: skills.filter((s) => s.category === id),
  })).filter((g) => g.skills.length > 0);

  // Skills with unknown categories (e.g. custom categories added later)
  const knownCategoryIds = new Set<string>(SKILL_CATEGORIES.map((c) => c.id));
  const uncategorised = skills.filter((s) => !knownCategoryIds.has(s.category));

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div>
          <p style={styles.eyebrow}>Skill registry</p>
          <h2 style={styles.title}>All skills</h2>
        </div>
        <Link to="/skills/new" style={styles.newButton}>+ New skill</Link>
      </header>

      {deleteError && (
        <p style={styles.deleteError}>{deleteError}</p>
      )}
      {loading && <p style={styles.statusText}>Loading skill registry…</p>}
      {error && <p style={styles.errorText}>{error}</p>}

      {!loading && !error && skills.length === 0 && (
        <p style={styles.statusText}>No skills in the registry yet.</p>
      )}

      {!loading && !error && (
        <div style={styles.categoryList}>
          {[...byCategory, ...(uncategorised.length > 0
            ? [{ id: "_other", label: "Other", skills: uncategorised }]
            : [])
          ].map(({ id, label, skills: groupSkills }) => (
            <section key={id} style={styles.categorySection}>
              <h3 style={styles.categoryHeading}>{label}</h3>
              <ul style={styles.skillList}>
                {groupSkills.map((skill) => (
                  <li key={skill.id} style={styles.skillRow}>
                    {skill.isCanonical ? (
                      <span style={{ ...styles.skillLink, cursor: "default", opacity: 0.7 }}>
                        <span style={styles.skillName}>
                          {skill.name}
                          {skill.costMultiplier !== 1 && (
                            <span style={styles.multiplierTag}>
                              {formatMultiplier(skill.costMultiplier)} xp
                            </span>
                          )}
                          {skill.requiresSpecialization && (
                            <span style={styles.specTag}>spec</span>
                          )}
                          <span style={styles.canonicalTag}>canonical</span>
                          <StuntBadge links={stuntsForSkill(skill.name, stunts)} />
                        </span>
                        <span style={styles.skillDesc}>{skill.description}</span>
                      </span>
                    ) : (
                      <Link to={`/skills/${skill.id}`} style={styles.skillLink}>
                        <span style={styles.skillName}>
                          {skill.name}
                          {skill.costMultiplier !== 1 && (
                            <span style={styles.multiplierTag}>
                              {formatMultiplier(skill.costMultiplier)} xp
                            </span>
                          )}
                          {skill.requiresSpecialization && (
                            <span style={styles.specTag}>spec</span>
                          )}
                          <StuntBadge links={stuntsForSkill(skill.name, stunts)} />
                        </span>
                        <span style={styles.skillDesc}>{skill.description}</span>
                      </Link>
                    )}
                    {!skill.isCanonical && (
                      <button
                        style={{
                          ...styles.deleteButton,
                          opacity: deleting === skill.id ? 0.5 : 1,
                        }}
                        onClick={() => handleDelete(skill.id, skill.name)}
                        disabled={deleting === skill.id}
                        aria-label={`Delete ${skill.name}`}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: { maxWidth: "720px", margin: "0 auto" },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderBottom: "2px solid #B08D57",
    paddingBottom: "1rem",
    marginBottom: "1.5rem",
  },
  eyebrow: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "#B08D57",
    margin: "0 0 0.25rem",
  },
  title: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "28px",
    margin: 0,
    color: "#E8E3D3",
  },
  newButton: {
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.6rem 1.1rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    letterSpacing: "0.03em",
    textDecoration: "none",
  },
  statusText: { color: "#8C8A7E", fontSize: "14px" },
  errorText: { color: "#D4564E", fontSize: "14px" },
  categoryList: { display: "flex", flexDirection: "column", gap: "1.5rem" },
  categorySection: {},
  categoryHeading: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "#B08D57",
    margin: "0 0 0.5rem",
  },
  skillList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  },
  skillRow: {
    display: "flex",
    alignItems: "center",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    background: "#1C1C22",
  },
  skillLink: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    padding: "0.65rem 1rem",
    textDecoration: "none",
    color: "#E8E3D3",
  },
  skillName: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    fontSize: "15px",
    fontFamily: "'Barlow Condensed', sans-serif",
  },
  multiplierTag: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#A8332B",
    border: "1px solid #5A2420",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  specTag: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#7A786E",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  skillDesc: {
    fontSize: "12px",
    color: "#5C5A50",
  },
  canonicalTag: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#B08D57",
    border: "1px solid #5A4A2A",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  deleteButton: {
    background: "transparent",
    border: "none",
    borderLeft: "1px solid #2A2A30",
    color: "#A8332B",
    cursor: "pointer",
    padding: "0.65rem 0.75rem",
    fontSize: "13px",
  },
  deleteError: {
    color: "#D4564E",
    fontSize: "13px",
    padding: "0.5rem 0.75rem",
    border: "1px solid #5A2420",
    borderRadius: "4px",
    background: "#241A19",
    marginBottom: "1rem",
  },
};
