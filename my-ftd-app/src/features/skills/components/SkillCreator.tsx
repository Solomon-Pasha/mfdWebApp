// ---------------------------------------------------------------------------
// SkillCreator.tsx
// Form for creating and editing skills. When skillId is provided switches
// to edit mode: loads the existing skill on mount, PUTs on save.
// Custom skills can carry requirements (PrerequisitesEditor — skills,
// jutsu, stunts / bloodlines; e.g. Vampiric Dew needs Wakahisa). Custom
// skills are added to a sheet one at a time; canonical ones are always
// listed and their requirements come from stunts' "unlocks skills".
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { SKILL_CATEGORIES } from "../lib/skillData";
import { SKILL_TAGS } from "../../../shared/tags";
import TagSelector from "../../../shared/TagSelector";
import PrerequisitesEditor, { cleanPrerequisites } from "../../stunts/components/PrerequisitesEditor";
import { EMPTY_PREREQUISITES, parsePrerequisites, type StuntPrerequisites } from "../../stunts/lib/stunts";

interface SkillCreatorProps {
  apiBaseUrl?: string;
  onCreated?: (skillName: string) => void;
  onSaved?: (skillName: string) => void;
  /** When provided, switches to edit mode. */
  skillId?: number;
}

const MULTIPLIER_PRESETS = [
  { label: "½× (half cost)", value: 0.5 },
  { label: "1× (normal)", value: 1.0 },
  { label: "2× (double)", value: 2.0 },
  { label: "3× (triple)", value: 3.0 },
  { label: "4× (quadruple)", value: 4.0 },
  { label: "Custom", value: -1 },
];

function presetForMultiplier(m: number): number {
  return MULTIPLIER_PRESETS.some((p) => p.value === m && p.value !== -1) ? m : -1;
}

export default function SkillCreator({
  apiBaseUrl = "/api",
  onCreated,
  onSaved,
  skillId,
}: SkillCreatorProps) {
  const isEditMode = skillId !== undefined;

  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>(SKILL_CATEGORIES[0].id);
  const [multiplierPreset, setMultiplierPreset] = useState(1.0);
  const [customMultiplier, setCustomMultiplier] = useState("1.0");
  const [requiresSpecialization, setRequiresSpecialization] = useState(false);
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [isCanonical, setIsCanonical] = useState(false);
  const [prereqs, setPrereqs] = useState<StuntPrerequisites>(EMPTY_PREREQUISITES);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(isEditMode);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successName, setSuccessName] = useState<string | null>(null);

  // Load existing skill when in edit mode.
  useEffect(() => {
    if (!skillId) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    fetch(`${apiBaseUrl}/skills/${skillId}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`Server responded with ${r.status}`);
        return r.json();
      })
      .then((skill) => {
        if (cancelled) return;
        setName(skill.name ?? "");
        setCategory(skill.category ?? SKILL_CATEGORIES[0].id);
        setRequiresSpecialization(Boolean(skill.requiresSpecialization));
        setDescription(skill.description ?? "");
        setIsCanonical(Boolean(skill.isCanonical));
        setPrereqs(parsePrerequisites(skill.prerequisitesJson));
        try {
          const parsedTags = JSON.parse(skill.tagsJson ?? "[]");
          setTags(Array.isArray(parsedTags) ? parsedTags : []);
        } catch { setTags([]); }
        const preset = presetForMultiplier(skill.costMultiplier ?? 1.0);
        setMultiplierPreset(preset);
        setCustomMultiplier(String(skill.costMultiplier ?? 1.0));
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load skill.");
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, [skillId, apiBaseUrl]);

  const isCustomMultiplier = multiplierPreset === -1;
  const effectiveMultiplier = isCustomMultiplier
    ? parseFloat(customMultiplier) || 1.0
    : multiplierPreset;

  // Clear success message after 3 seconds.
  useEffect(() => {
    if (!successName) return;
    const timer = setTimeout(() => setSuccessName(null), 3000);
    return () => clearTimeout(timer);
  }, [successName]);

  async function handleSubmit() {
    setError(null);
    setSuccessName(null);

    if (!name.trim()) { setError("Skill name is required."); return; }
    if (effectiveMultiplier <= 0 || isNaN(effectiveMultiplier)) {
      setError("Cost multiplier must be a positive number.");
      return;
    }

    const payload = {
      name: name.trim(),
      category,
      costMultiplier: effectiveMultiplier,
      requiresSpecialization,
      description: description.trim(),
      tagsJson: JSON.stringify(tags),
      prerequisites: cleanPrerequisites(prereqs),
    };

    setSubmitting(true);
    try {
      const url = isEditMode ? `${apiBaseUrl}/skills/${skillId}` : `${apiBaseUrl}/skills`;
      const method = isEditMode ? "PUT" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message ?? `Server responded with ${response.status}`);
      }

      const saved = await response.json();
      setSuccessName(saved.name);

      if (isEditMode) {
        onSaved?.(saved.name);
      } else {
        onCreated?.(saved.name);
        setName(""); setDescription(""); setRequiresSpecialization(false); setPrereqs(EMPTY_PREREQUISITES);
        setMultiplierPreset(1.0); setCustomMultiplier("1.0");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div style={styles.container}>
        <p style={styles.loadingText}>Loading skill…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div style={styles.container}>
        <p style={styles.errorText}>{loadError}</p>
      </div>
    );
  }

  // Canonical skills are read-only — show details but no edit form.
  if (isEditMode && isCanonical) {
    return (
      <div style={styles.container}>
        <header style={styles.header}>
          <p style={styles.eyebrow}>Skill registry — canonical entry</p>
          <h2 style={styles.title}>{name}</h2>
          <p style={styles.subtitle}>
            Canonical skills are defined by the rules document and cannot be
            edited here. Their values are managed via the skill seeder.
          </p>
        </header>
        <div style={styles.form}>
          <p style={styles.loadingText}>{description}</p>
          {tags.length > 0 && (
            <div>
              <span style={{ fontSize: "11px", color: "#8C8A7E", fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase", letterSpacing: "0.04em" }}>Tags</span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.4rem" }}>
                {tags.map(t => (
                  <span key={t} style={{ border: "1px solid #3A3A40", borderRadius: "3px", padding: "2px 8px", fontSize: "12px", fontFamily: "'IBM Plex Mono', monospace", color: "#7A786E" }}>{t}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <p style={styles.eyebrow}>
          {isEditMode ? "Skill registry — editing entry" : "Skill registry — new entry"}
        </p>
        <h2 style={styles.title}>
          {isEditMode ? "Edit skill" : "Create custom skill"}
        </h2>
        {!isEditMode && (
          <p style={styles.subtitle}>
            New skills appear immediately in character builders and the skill
            dropdown once created. Canonical skills (from the rules doc) are
            seeded automatically on server start and don't need adding here.
          </p>
        )}
      </header>

      <div style={styles.form}>
        <div style={styles.fieldGroup}>
          <label style={styles.label}>Skill name</label>
          <input
            style={styles.input}
            type="text"
            placeholder="e.g. Genjutsu, Tracking, Poison Crafting"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div style={styles.row}>
          <div style={styles.fieldGroup}>
            <label style={styles.label}>Category</label>
            <select
              style={styles.select}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {SKILL_CATEGORIES.map(({ id, label }) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </div>

          <div style={styles.fieldGroup}>
            <label style={styles.label}>XP cost multiplier</label>
            <select
              style={styles.select}
              value={multiplierPreset}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setMultiplierPreset(val);
                if (val !== -1) setCustomMultiplier(String(val));
              }}
            >
              {MULTIPLIER_PRESETS.map(({ label, value }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            {isCustomMultiplier && (
              <input
                style={{ ...styles.input, marginTop: "0.5rem" }}
                type="number"
                min="0.1"
                step="0.1"
                placeholder="e.g. 1.5"
                value={customMultiplier}
                onChange={(e) => setCustomMultiplier(e.target.value)}
              />
            )}
          </div>
        </div>

        <div style={styles.fieldGroup}>
          <label style={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={requiresSpecialization}
              onChange={(e) => setRequiresSpecialization(e.target.checked)}
            />
            Requires specialization (e.g. Craftsmanship requires a focus like "Calligraphy")
          </label>
        </div>

        <div style={styles.fieldGroup}>
          <label style={styles.label}>Description</label>
          <textarea
            style={styles.textarea}
            placeholder="What this skill covers and how it's used in the fiction."
            value={description}
            rows={3}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <TagSelector
          available={SKILL_TAGS}
          selected={tags}
          onChange={setTags}
        />

        {!isCanonical && (
          <div style={styles.fieldGroup}>
            <label style={styles.label}>Requirements (warned on sheets, never blocking)</label>
            <PrerequisitesEditor apiBaseUrl={apiBaseUrl} value={prereqs} onChange={setPrereqs} />
          </div>
        )}

        <div style={styles.preview}>
          <span style={styles.previewLabel}>Preview</span>
          <span style={styles.previewName}>{name || "Unnamed skill"}</span>
          <span style={styles.previewMeta}>
            {SKILL_CATEGORIES.find((c) => c.id === category)?.label ?? category}
            {" · "}
            {effectiveMultiplier === 1 ? "Normal cost" : `${effectiveMultiplier}× cost`}
          </span>
        </div>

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
              ? isEditMode ? "Saving…" : "Adding to registry…"
              : isEditMode ? "Save changes" : "Add skill"}
          </button>
          {error && <p style={styles.errorText}>{error}</p>}
          {successName && (
            <p style={styles.successText}>
              ✓ "{successName}" {isEditMode ? "updated." : "added to the skill registry."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    maxWidth: "640px",
    margin: "0 auto",
  },
  loadingText: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    color: "#8C8A7E",
    padding: "2rem 0",
  },
  header: {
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
    margin: "0 0 0.5rem",
    color: "#E8E3D3",
  },
  subtitle: {
    fontSize: "13px",
    color: "#7A786E",
    margin: 0,
  },
  form: {
    display: "flex",
    flexDirection: "column",
    gap: "1.25rem",
  },
  row: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "1rem",
  },
  fieldGroup: {
    display: "flex",
    flexDirection: "column",
    gap: "0.4rem",
  },
  label: {
    fontSize: "12px",
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: "#A8A595",
    fontFamily: "'Barlow Condensed', sans-serif",
  },
  input: {
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "14px",
    padding: "0.5rem 0.75rem",
    outline: "none",
    width: "100%",
    boxSizing: "border-box",
  },
  select: {
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "14px",
    padding: "0.5rem 0.75rem",
    outline: "none",
    width: "100%",
    boxSizing: "border-box",
  },
  textarea: {
    background: "#1C1C22",
    border: "1px solid #3A3A40",
    borderRadius: "4px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "14px",
    padding: "0.5rem 0.75rem",
    outline: "none",
    width: "100%",
    resize: "vertical",
    boxSizing: "border-box",
  },
  checkboxLabel: {
    display: "flex",
    alignItems: "flex-start",
    gap: "0.5rem",
    fontSize: "13px",
    color: "#A8A595",
  },
  preview: {
    background: "#1C1C22",
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    padding: "0.75rem 1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
  },
  previewLabel: {
    fontSize: "10px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "#5C5A50",
    fontFamily: "'Barlow Condensed', sans-serif",
  },
  previewName: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "20px",
    color: "#E8E3D3",
  },
  previewMeta: {
    fontSize: "12px",
    color: "#7A786E",
    fontFamily: "'IBM Plex Mono', monospace",
  },
  submitRow: {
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
  errorText: {
    color: "#D4564E",
    fontSize: "13px",
    margin: 0,
  },
  successText: {
    color: "#5C7A6E",
    fontSize: "14px",
    margin: 0,
    padding: "0.5rem 0.75rem",
    border: "1px solid #2A3A34",
    borderRadius: "4px",
    background: "#1A2820",
  },
};
