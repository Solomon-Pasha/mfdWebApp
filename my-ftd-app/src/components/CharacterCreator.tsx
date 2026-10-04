// ---------------------------------------------------------------------------
// CharacterCreator.tsx
//
// A character-builder UI for Fated to Die. Each skill gets a slider plus
// +/- stepper buttons; an always-visible ledger panel tracks total XP
// spent and flags (without blocking) two things: spending beyond a
// configured XP budget, and Skill Pyramid violations. On submit, POSTs to
// the ASP.NET backend's POST /api/characters endpoint.
//
// Visual direction: a "field dossier" feel — ink/parchment palette,
// condensed display type for headers, monospace for numeric readouts —
// rather than a generic fantasy character sheet. See design notes in the
// accompanying chat response for the full rationale.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import {
  SKILL_CATEGORIES,
  aspectBonusForRank,
  cumulativeCost,
  checkSkillPyramid,
  type SkillCategory,
} from "../lib/skillData";
import { useSkills } from "../lib/useSkills";

const MAX_RANK = 60; // sliders cap here; +/- can still nudge by hand beyond via direct input if needed later
const DEFAULT_XP_BUDGET = 90; // starting XP budget for a fresh character — adjust to your campaign's norm

/**
 * Formats a cost multiplier for display: whole numbers show with no
 * decimal (×2, ×3), fractional ones show up to 2 decimal places with
 * trailing zeros trimmed (×0.5, ×1.5).
 */
function formatMultiplier(multiplier: number): string {
  return Number.isInteger(multiplier) ? String(multiplier) : multiplier.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

interface CharacterCreatorProps {
  ownerId: string;
  apiBaseUrl?: string; // defaults to same-origin /api
  onCreated?: (characterId: string) => void;
  onSaved?: (characterId: string) => void;
  /**
   * When provided, switches the component into edit mode: loads the
   * existing character on mount, pre-fills the form, and PUTs updates
   * to /api/characters/{characterId} instead of POSTing a new one.
   * Omit (or pass undefined) for create-new behavior.
   */
  characterId?: string;
}

export default function CharacterCreator({
  ownerId,
  apiBaseUrl = "/api",
  onCreated,
  onSaved,
  characterId,
}: CharacterCreatorProps) {
  const isEditMode = characterId !== undefined;

  const { skills, byCategory: skillsByCategory, loading: skillsLoading } = useSkills(apiBaseUrl);

  const [name, setName] = useState("");
  const [isCivilian, setIsCivilian] = useState(false);
  const [xpBudget, setXpBudget] = useState(DEFAULT_XP_BUDGET);
  const [skillRanks, setSkillRanks] = useState<Record<string, number>>({});
  const [expandedCategories, setExpandedCategories] = useState<Set<SkillCategory>>(
    new Set(["combat"])
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccessId, setSubmitSuccessId] = useState<string | null>(null);

  const [loading, setLoading] = useState(isEditMode);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Edit mode: load the existing character on mount (and whenever
  // characterId changes, e.g. navigating from one character's edit page
  // straight to another's without unmounting the component).
  useEffect(() => {
    if (!characterId) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    fetch(`${apiBaseUrl}/characters/${characterId}`)
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.message ?? `Server responded with ${response.status}`);
        }
        return response.json();
      })
      .then((character) => {
        if (cancelled) return;
        setName(character.name ?? "");
        setIsCivilian(Boolean(character.isCivilian));
        const ranks: Record<string, number> = {};
        const skillsObj = character.skills ?? {};
        for (const key of Object.keys(skillsObj)) {
          ranks[key] = skillsObj[key]?.rank ?? 0;
        }
        setSkillRanks(ranks);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load character.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [characterId, apiBaseUrl]);

  const totalSpent = useMemo(() => {
    return skills.reduce((sum, skill) => {
      const rank = skillRanks[skill.name] ?? 0;
      return sum + cumulativeCost(rank, skill.costMultiplier);
    }, 0);
  }, [skillRanks, skills]);

  const remaining = xpBudget - totalSpent;
  const isOverBudget = remaining < 0;

  const pyramidViolations = useMemo(() => checkSkillPyramid(skillRanks), [skillRanks]);

  function setRank(skillName: string, rank: number) {
    const clamped = Math.max(0, Math.min(MAX_RANK, rank));
    setSkillRanks((prev) => ({ ...prev, [skillName]: clamped }));
  }

  function adjustRank(skillName: string, delta: number) {
    const current = skillRanks[skillName] ?? 0;
    setRank(skillName, current + delta);
  }

  function toggleCategory(category: SkillCategory) {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  }

  async function handleSubmit() {
    setSubmitError(null);
    setSubmitSuccessId(null);

    if (!name.trim()) {
      setSubmitError("Give your character a name before saving.");
      return;
    }

    setSubmitting(true);
    try {
      const url = isEditMode
        ? `${apiBaseUrl}/characters/${characterId}`
        : `${apiBaseUrl}/characters`;
      const method = isEditMode ? "PUT" : "POST";
      const body = isEditMode
        ? { name: name.trim(), isCivilian, skills: skillRanks }
        : {
            ownerId,
            name: name.trim(),
            isNpc: false,
            isCivilian,
            startingFatePoints: 3,
            skills: skillRanks,
          };

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const responseBody = await response.json().catch(() => null);
        throw new Error(responseBody?.message ?? `Server responded with ${response.status}`);
      }

      const saved = await response.json();
      setSubmitSuccessId(saved.id);
      if (isEditMode) {
        onSaved?.(saved.id);
      } else {
        onCreated?.(saved.id);
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Something went wrong saving the character.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || skillsLoading) {
    return (
      <div style={styles.page}>
        <p style={styles.loadingText}>
          {skillsLoading ? "Loading skill registry…" : "Pulling the dossier…"}
        </p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div style={styles.page}>
        <p style={styles.errorText}>{loadError}</p>
      </div>
    );
  }

  return (
    <div style={styles.page}>
      <div style={styles.layout}>
        <div style={styles.mainColumn}>
          <header style={styles.header}>
            <p style={styles.eyebrow}>
              {isEditMode ? "Character dossier — editing entry" : "Character dossier — new entry"}
            </p>
            <input
              style={styles.nameInput}
              type="text"
              placeholder="Character name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label style={styles.civilianToggle}>
              <input
                type="checkbox"
                checked={isCivilian}
                onChange={(e) => setIsCivilian(e.target.checked)}
              />
              Civilian (cannot take chakra-related skills)
            </label>
          </header>

          {SKILL_CATEGORIES.map(({ id, label }) => {
            const skills = skillsByCategory[id] ?? [];
            const isExpanded = expandedCategories.has(id);
            const categorySpent = skills.reduce(
              (sum, s) => sum + cumulativeCost(skillRanks[s.name] ?? 0, s.costMultiplier),
              0
            );

            return (
              <section key={id} style={styles.categorySection}>
                <button
                  style={styles.categoryHeader}
                  onClick={() => toggleCategory(id)}
                  aria-expanded={isExpanded}
                >
                  <span style={styles.categoryChevron}>{isExpanded ? "▾" : "▸"}</span>
                  <span style={styles.categoryLabel}>{label}</span>
                  <span style={styles.categorySpentTag}>{categorySpent} xp</span>
                </button>

                {isExpanded && (
                  <div style={styles.skillList}>
                    {skills.map((skill) => {
                      const disabled = isCivilian && skill.category === "ninjutsu";
                      const rank = disabled ? 0 : skillRanks[skill.name] ?? 0;
                      const ab = aspectBonusForRank(rank);
                      const cost = cumulativeCost(rank, skill.costMultiplier);

                      return (
                        <div
                          key={skill.name}
                          style={{
                            ...styles.skillRow,
                            opacity: disabled ? 0.45 : 1,
                          }}
                        >
                          <div style={styles.skillNameBlock}>
                            <span style={styles.skillName}>
                              {skill.name}
                              {skill.costMultiplier !== 1 && (
                                <span style={styles.costMultiplierTag}>
                                  ×{formatMultiplier(skill.costMultiplier)} xp
                                </span>
                              )}
                            </span>
                            <span style={styles.skillDescription}>{skill.description}</span>
                          </div>

                          <button
                            style={styles.stepperButton}
                            onClick={() => adjustRank(skill.name, -1)}
                            disabled={disabled || rank <= 0}
                            aria-label={`Decrease ${skill.name}`}
                          >
                            −
                          </button>

                          <input
                            type="range"
                            min={0}
                            max={MAX_RANK}
                            step={1}
                            value={rank}
                            disabled={disabled}
                            onChange={(e) => setRank(skill.name, Number(e.target.value))}
                            style={styles.slider}
                          />

                          <button
                            style={styles.stepperButton}
                            onClick={() => adjustRank(skill.name, 1)}
                            disabled={disabled || rank >= MAX_RANK}
                            aria-label={`Increase ${skill.name}`}
                          >
                            +
                          </button>

                          <div style={styles.skillReadout}>
                            <span style={styles.rankValue}>{rank}</span>
                            <span style={styles.abValue}>AB +{ab}</span>
                            <span style={styles.costValue}>{cost} xp</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}

          <div style={styles.submitRow}>
            <button
              style={{
                ...styles.submitButton,
                ...(submitting ? styles.submitButtonDisabled : {}),
              }}
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting
                ? isEditMode
                  ? "Updating dossier…"
                  : "Filing dossier…"
                : isEditMode
                  ? "Save changes"
                  : "Save character"}
            </button>
            {submitError && <p style={styles.errorText}>{submitError}</p>}
            {submitSuccessId && (
              <p style={styles.successText}>Saved. Character id: {submitSuccessId}</p>
            )}
          </div>
        </div>

        <aside style={styles.ledger}>
          <p style={styles.ledgerTitle}>Ledger</p>

          <div style={styles.ledgerField}>
            <span style={styles.ledgerLabel}>XP budget</span>
            <input
              type="number"
              value={xpBudget}
              onChange={(e) => setXpBudget(Number(e.target.value) || 0)}
              style={styles.budgetInput}
            />
          </div>

          <div style={styles.ledgerDivider} />

          <div style={styles.ledgerField}>
            <span style={styles.ledgerLabel}>Spent</span>
            <span style={styles.ledgerNumber}>{totalSpent}</span>
          </div>
          <div style={styles.ledgerField}>
            <span style={styles.ledgerLabel}>Remaining</span>
            <span
              style={{
                ...styles.ledgerNumber,
                color: isOverBudget ? "#A8332B" : "#3C463F",
              }}
            >
              {remaining}
            </span>
          </div>

          {isOverBudget && (
            <p style={styles.warningText}>
              Over budget by {Math.abs(remaining)} xp. Allowed, but flagged for GM review.
            </p>
          )}

          {pyramidViolations.length > 0 && (
            <div style={styles.warningBlock}>
              <p style={styles.warningHeading}>Skill pyramid</p>
              {pyramidViolations.map((v, i) => (
                <p key={i} style={styles.warningText}>{v}</p>
              ))}
            </div>
          )}

          {!isOverBudget && pyramidViolations.length === 0 && (
            <p style={styles.okText}>Distribution valid.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styles — "field dossier" visual direction.
// Palette: ink (#15151A), parchment (#E8E3D3), brass (#B08D57) for
// dividers, warning red (#A8332B) used only for debt/pyramid flags, jade
// (#5C7A6E) reserved for chakra-related accents elsewhere in the app.
// ---------------------------------------------------------------------------

const styles: Record<string, React.CSSProperties> = {
  page: {
    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
    background: "#15151A",
    color: "#E8E3D3",
    minHeight: "100vh",
    padding: "2rem 1.5rem",
  },
  layout: {
    display: "grid",
    gridTemplateColumns: "1fr 280px",
    gap: "1.5rem",
    maxWidth: "980px",
    margin: "0 auto",
    alignItems: "start",
  },
  mainColumn: {
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
  },
  header: {
    borderBottom: "2px solid #B08D57",
    paddingBottom: "1rem",
    marginBottom: "0.5rem",
  },
  eyebrow: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "#B08D57",
    margin: "0 0 0.5rem",
  },
  nameInput: {
    background: "transparent",
    border: "none",
    borderBottom: "1px solid #4A4A52",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "28px",
    color: "#E8E3D3",
    padding: "0.25rem 0",
    width: "100%",
    outline: "none",
  },
  civilianToggle: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    fontSize: "13px",
    color: "#A8A595",
    marginTop: "0.75rem",
  },
  categorySection: {
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    overflow: "hidden",
  },
  categoryHeader: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    width: "100%",
    background: "#1C1C22",
    border: "none",
    padding: "0.75rem 1rem",
    cursor: "pointer",
    textAlign: "left",
  },
  categoryChevron: {
    color: "#B08D57",
    fontSize: "12px",
    width: "12px",
  },
  categoryLabel: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    letterSpacing: "0.03em",
    color: "#E8E3D3",
    flex: 1,
  },
  categorySpentTag: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "12px",
    color: "#8C8A7E",
  },
  skillList: {
    display: "flex",
    flexDirection: "column",
  },
  skillRow: {
    display: "grid",
    gridTemplateColumns: "180px 28px 1fr 28px 120px",
    alignItems: "center",
    gap: "0.75rem",
    padding: "0.6rem 1rem",
    borderTop: "1px solid #232328",
  },
  skillNameBlock: {
    display: "flex",
    flexDirection: "column",
  },
  skillName: {
    fontSize: "14px",
    color: "#E8E3D3",
    display: "flex",
    alignItems: "center",
    gap: "0.4rem",
  },
  costMultiplierTag: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "10px",
    color: "#A8332B",
    border: "1px solid #5A2420",
    borderRadius: "3px",
    padding: "1px 4px",
  },
  skillDescription: {
    fontSize: "11px",
    color: "#7A786E",
    marginTop: "2px",
  },
  stepperButton: {
    width: "28px",
    height: "28px",
    borderRadius: "4px",
    border: "1px solid #3A3A40",
    background: "#22222A",
    color: "#E8E3D3",
    cursor: "pointer",
    fontSize: "16px",
    lineHeight: 1,
  },
  slider: {
    width: "100%",
  },
  skillReadout: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    fontFamily: "'IBM Plex Mono', monospace",
  },
  rankValue: {
    fontSize: "16px",
    color: "#E8E3D3",
  },
  abValue: {
    fontSize: "11px",
    color: "#5C7A6E",
  },
  costValue: {
    fontSize: "11px",
    color: "#7A786E",
  },
  submitRow: {
    marginTop: "1.5rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.5rem",
    alignItems: "flex-start",
  },
  submitButton: {
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.75rem 1.5rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "15px",
    letterSpacing: "0.03em",
    cursor: "pointer",
  },
  submitButtonDisabled: {
    opacity: 0.6,
    cursor: "default",
  },
  loadingText: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    color: "#8C8A7E",
    padding: "2rem",
    textAlign: "center",
  },
  errorText: {
    color: "#D4564E",
    fontSize: "13px",
    margin: 0,
  },
  successText: {
    color: "#5C7A6E",
    fontSize: "13px",
    margin: 0,
  },
  ledger: {
    position: "sticky",
    top: "2rem",
    background: "#1C1C22",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    padding: "1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.6rem",
  },
  ledgerTitle: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#B08D57",
    margin: 0,
    borderBottom: "1px solid #2A2A30",
    paddingBottom: "0.5rem",
  },
  ledgerField: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
  },
  ledgerLabel: {
    fontSize: "13px",
    color: "#A8A595",
  },
  ledgerNumber: {
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "18px",
  },
  budgetInput: {
    width: "70px",
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Mono', monospace",
    fontSize: "14px",
    padding: "0.25rem 0.4rem",
    textAlign: "right",
  },
  ledgerDivider: {
    borderTop: "1px solid #2A2A30",
  },
  warningBlock: {
    background: "#241A19",
    border: "1px solid #5A2420",
    borderRadius: "4px",
    padding: "0.6rem",
    marginTop: "0.25rem",
  },
  warningHeading: {
    fontSize: "12px",
    color: "#D4564E",
    margin: "0 0 0.25rem",
    fontWeight: 600,
  },
  warningText: {
    fontSize: "12px",
    color: "#D4564E",
    margin: "0.15rem 0",
  },
  okText: {
    fontSize: "12px",
    color: "#5C7A6E",
    margin: 0,
  },
};
