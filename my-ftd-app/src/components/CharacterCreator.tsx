// ---------------------------------------------------------------------------
// CharacterCreator.tsx
//
// A character-builder UI for Fated to Die. Each skill gets a slider plus
// +/- stepper buttons; an always-visible ledger panel tracks total XP
// spent and flags (without blocking) two things: spending beyond a
// configured XP budget, and Skill Pyramid violations. On submit, POSTs to
// the ASP.NET backend's POST /api/characters endpoint.
//
// Jutsu: a "Jutsu" section lets the player add any jutsu from the registry
// and level it like a skill (rules: Skills → Purchasing Skills). Jutsu cost
// triangular XP, except that every jutsu below the strongest one in its
// element costs half; when several share the top level only one pays full.
// Jutsu levels also count toward the Skill Pyramid. They are stored in the
// CharacterJutsu table, so on save we diff against what was loaded and
// POST / PUT / DELETE /api/characters/{id}/jutsu (after the character
// itself is created, for new characters).
//
// Aspects: the sheet's own aspects (high concept, trouble, …) are listed
// under the name and saved by name; the server keeps ids for unchanged
// ones. Combat copies them in as invocable sheet aspects (once per combat,
// rules: Using Aspects in Combat).
//
// Condition (ConditionPanel): stress box marks and current CP are edited
// here and sent with the save; the server resizes tracks and caps CP.
//
// Version history (CharacterHistoryPanel, VersionCompare): in edit mode
// every save is also committed as an immutable version on the active
// branch (PUT sheet → sync jutsu → POST /versions). From the history panel
// a version can be viewed read-only (the form is filled from its snapshot
// and locked), restored (saved as a new version on the current branch) or
// branched from. Switching branch checks it out on the server: the live
// sheet — the one combat uses — becomes that branch's latest version. XP
// costs come from lib/xpCost.ts, shared with the compare view.
//
// The ledger shows a bar chart of entries per Aspect Bonus
// (SkillPyramidChart) so the pyramid is readable at a glance.
//
// Visual direction: a "field dossier" feel — ink/parchment palette,
// condensed display type for headers, monospace for numeric readouts —
// rather than a generic fantasy character sheet. See design notes in the
// accompanying chat response for the full rationale.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  SKILL_CATEGORIES,
  aspectBonusForRank,
  cumulativeCost,
  checkSkillPyramid,
  maxChakraForRank,
  stressBoxCountForRank,
  type SkillCategory,
} from "../lib/skillData";
import { useSkills } from "../lib/useSkills";
import SkillPyramidChart, { type PyramidEntry } from "./SkillPyramidChart";
import ConditionPanel, { fitBoxes } from "./ConditionPanel";
import CharacterHistoryPanel from "./CharacterHistoryPanel";
import VersionCompare from "./VersionCompare";
import { jutsuCosts, skillCosts } from "../lib/xpCost";
import {
  ApiError,
  makeVersionApi,
  snapshotJutsuLevels,
  snapshotSkillRanks,
  type CharacterSnapshot,
  type VersionLog,
  type VersionSummary,
} from "../lib/characterVersions";

/** A jutsu from GET /api/jutsu (only the fields the creator needs). */
interface JutsuOption {
  id: number;
  name: string;
  element: string;
  type: string;
}

const MAX_RANK = 60; // sliders cap here; +/- can still nudge by hand beyond via direct input if needed later
const DEFAULT_XP_BUDGET = 90; // starting XP budget for a fresh character — adjust to your campaign's norm

/**
 * Formats a cost multiplier for display: whole numbers show with no
 * decimal (×2, ×3), fractional ones show up to 2 decimal places with
 * trailing zeros trimmed (×0.5, ×1.5).
 */
/** Everything the form edits, as one comparable string (unsaved-edit check). */
function formSignature(f: {
  name: string;
  isCivilian: boolean;
  isNpc: boolean;
  skillRanks: Record<string, number>;
  aspects: string[];
  jutsuLevels: Record<number, number>;
  physicalBoxes: boolean[];
  mentalBoxes: boolean[];
  currentChakra: number | null;
}): string {
  const ranks = Object.entries(f.skillRanks).filter(([, r]) => r > 0).sort();
  const jutsu = Object.entries(f.jutsuLevels).sort();
  return JSON.stringify([f.name, f.isCivilian, f.isNpc, ranks, f.aspects, jutsu, f.physicalBoxes, f.mentalBoxes, f.currentChakra]);
}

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
  // NPC sheets are templates: combat results are never saved back to them,
  // and the same sheet can be added to one combat many times.
  const [isNpc, setIsNpc] = useState(false);
  const [xpBudget, setXpBudget] = useState(DEFAULT_XP_BUDGET);
  const [skillRanks, setSkillRanks] = useState<Record<string, number>>({});
  const [aspects, setAspects] = useState<string[]>([]);
  const [newAspect, setNewAspect] = useState("");
  const [physicalBoxes, setPhysicalBoxes] = useState<boolean[]>([]);
  const [mentalBoxes, setMentalBoxes] = useState<boolean[]>([]);
  const [currentChakra, setCurrentChakra] = useState<number | null>(null); // null = full
  const [jutsuRegistry, setJutsuRegistry] = useState<JutsuOption[]>([]);
  // Known jutsu: id -> level. `loadedJutsu` is what the server had, so save
  // can work out which rows to add, update or remove.
  const [jutsuLevels, setJutsuLevels] = useState<Record<number, number>>({});
  const [loadedJutsu, setLoadedJutsu] = useState<Record<number, number>>({});
  const [jutsuToAdd, setJutsuToAdd] = useState("");
  const [jutsuExpanded, setJutsuExpanded] = useState(true);
  const [expandedCategories, setExpandedCategories] = useState<Set<SkillCategory>>(
    new Set(["combat"])
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccessId, setSubmitSuccessId] = useState<string | null>(null);

  const [loading, setLoading] = useState(isEditMode);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Version history (edit mode only).
  const [versionLog, setVersionLog] = useState<VersionLog | null>(null);
  const [viewing, setViewing] = useState<VersionSummary | null>(null); // read-only snapshot in the form
  const [compareIds, setCompareIds] = useState<[string, string] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyNotice, setHistoryNotice] = useState<{ text: string; tone: "warn" | "error" | "ok" } | null>(null);
  const [versionMessage, setVersionMessage] = useState("");
  const [reloadKey, setReloadKey] = useState(0); // bump to re-read the live sheet
  // Jutsu a viewed snapshot knows that the registry no longer has.
  const [snapshotJutsu, setSnapshotJutsu] = useState<JutsuOption[]>([]);
  const [loadedSignature, setLoadedSignature] = useState<string | null>(null);
  const readOnly = viewing !== null;

  const versionApi = useMemo(
    () => (characterId ? makeVersionApi(apiBaseUrl, characterId) : null),
    [apiBaseUrl, characterId]
  );

  /** Fills the form from a sheet (live or snapshot) and remembers it as "saved". */
  const applySheet = useCallback(
    (character: CharacterSnapshot["sheet"], levels: Record<number, number>) => {
      const ranks = snapshotSkillRanks({ format: 1, sheet: character, jutsu: [] });
      const form = {
        name: character.name ?? "",
        isCivilian: Boolean(character.isCivilian),
        isNpc: Boolean(character.isNpc),
        skillRanks: ranks,
        aspects: (character.aspects ?? []).map((a) => a.name),
        jutsuLevels: levels,
        physicalBoxes: character.physicalStress?.boxes ?? [],
        mentalBoxes: character.mentalStress?.boxes ?? [],
        currentChakra: character.chakra?.currentChakra ?? null,
      };
      setName(form.name);
      setIsCivilian(form.isCivilian);
      setIsNpc(form.isNpc);
      setSkillRanks(form.skillRanks);
      setAspects(form.aspects);
      setNewAspect("");
      setPhysicalBoxes(form.physicalBoxes);
      setMentalBoxes(form.mentalBoxes);
      setCurrentChakra(form.currentChakra);
      setJutsuLevels(levels);
      setLoadedSignature(formSignature(form));
    },
    []
  );

  const refreshLog = useCallback(async () => {
    if (!versionApi) return;
    try {
      setVersionLog(await versionApi.log());
    } catch (err) {
      setHistoryNotice({ text: err instanceof Error ? err.message : "Couldn't load history.", tone: "error" });
    }
  }, [versionApi]);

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

    // The sheet and its known jutsu (own table) load together so the form
    // and the unsaved-edit signature are filled in one go.
    Promise.all([
      fetch(`${apiBaseUrl}/characters/${characterId}`).then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.message ?? `Server responded with ${response.status}`);
        }
        return response.json();
      }),
      fetch(`${apiBaseUrl}/characters/${characterId}/jutsu`)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ])
      .then(([character, rows]: [CharacterSnapshot["sheet"], { jutsuId: number; level: number }[]]) => {
        if (cancelled) return;
        const levels: Record<number, number> = {};
        for (const row of rows) levels[row.jutsuId] = row.level;
        applySheet(character, levels);
        setLoadedJutsu(levels);
        setViewing(null);
        setSnapshotJutsu([]);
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
  }, [characterId, apiBaseUrl, reloadKey, applySheet]);

  useEffect(() => {
    void refreshLog();
  }, [refreshLog]);

  // Registry of every jutsu the player could add.
  useEffect(() => {
    let cancelled = false;
    fetch(`${apiBaseUrl}/jutsu`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: JutsuOption[]) => {
        if (!cancelled) setJutsuRegistry(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl]);

  const jutsuById = useMemo(
    () => new Map([...snapshotJutsu, ...jutsuRegistry].map((j) => [j.id, j] as const)),
    [jutsuRegistry, snapshotJutsu]
  );
  // Civilians can't buy chakra-related abilities (rules: Purchasing Skills).
  const activeJutsuLevels = useMemo(
    () => (isCivilian ? {} : jutsuLevels),
    [isCivilian, jutsuLevels]
  );
  const jutsuCostById = useMemo(
    () => jutsuCosts(activeJutsuLevels, (id) => jutsuById.get(id)?.element ?? "?"),
    [activeJutsuLevels, jutsuById]
  );
  const jutsuSpent = Object.values(jutsuCostById).reduce((a, b) => a + b, 0);

  const totalSpent = useMemo(() => {
    return Object.values(skillCosts(skillRanks, skills)).reduce((a, b) => a + b, 0);
  }, [skillRanks, skills]);

  const remaining = xpBudget - totalSpent - jutsuSpent;
  const isOverBudget = remaining < 0;

  // Jutsu levels count toward the pyramid alongside skills. Keys are
  // prefixed so a jutsu can't collide with a skill of the same name.
  const pyramidViolations = useMemo(() => {
    const all: Record<string, number> = { ...skillRanks };
    for (const [id, level] of Object.entries(activeJutsuLevels)) all[`jutsu:${id}`] = level;
    return checkSkillPyramid(all);
  }, [skillRanks, activeJutsuLevels]);

  const pyramidEntries: PyramidEntry[] = useMemo(() => {
    const entries: PyramidEntry[] = skills.map((s) => ({
      name: s.name,
      rank: isCivilian && s.category === "ninjutsu" ? 0 : skillRanks[s.name] ?? 0,
      kind: "skill",
    }));
    for (const [id, level] of Object.entries(activeJutsuLevels)) {
      entries.push({ name: jutsuById.get(Number(id))?.name ?? `Jutsu ${id}`, rank: level, kind: "jutsu" });
    }
    return entries;
  }, [skills, skillRanks, isCivilian, activeJutsuLevels, jutsuById]);

  function addAspect() {
    const text = newAspect.trim();
    if (!text || aspects.includes(text)) return;
    setAspects((prev) => [...prev, text]);
    setNewAspect("");
  }

  function setJutsuLevel(id: number, level: number) {
    const clamped = Math.max(1, Math.min(MAX_RANK, level));
    setJutsuLevels((prev) => ({ ...prev, [id]: clamped }));
  }

  function addJutsu() {
    const id = Number(jutsuToAdd);
    if (!id || jutsuLevels[id] !== undefined) return;
    setJutsuLevels((prev) => ({ ...prev, [id]: 1 }));
    setJutsuToAdd("");
  }

  function removeJutsu(id: number) {
    setJutsuLevels((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  /** Brings the server's CharacterJutsu rows in line with the form. */
  async function syncJutsu(savedId: string) {
    const target = isCivilian ? {} : jutsuLevels;
    const base = `${apiBaseUrl}/characters/${savedId}/jutsu`;
    const send = async (url: string, method: string, body?: unknown) => {
      const r = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok) {
        const b = await r.json().catch(() => null);
        throw new Error(b?.message ?? `Saving jutsu failed (${r.status})`);
      }
    };
    for (const idStr of Object.keys(loadedJutsu)) {
      if (target[Number(idStr)] === undefined) await send(`${base}/${idStr}`, "DELETE");
    }
    for (const [idStr, level] of Object.entries(target)) {
      const before = loadedJutsu[Number(idStr)];
      if (before === undefined) await send(base, "POST", { jutsuId: Number(idStr), level });
      else if (before !== level) await send(`${base}/${idStr}`, "PUT", { level });
    }
    setLoadedJutsu(target);
  }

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

  const isDirty =
    loadedSignature !== null &&
    !readOnly &&
    formSignature({ name, isCivilian, isNpc, skillRanks, aspects, jutsuLevels, physicalBoxes, mentalBoxes, currentChakra }) !==
      loadedSignature;

  /** Runs a history action, reporting 409s as amber and others as red. */
  async function historyAction(run: () => Promise<string | void>, discardsEdits = true) {
    if (discardsEdits && isDirty && !window.confirm("You have unsaved edits on this sheet. Discard them?")) return;
    setHistoryBusy(true);
    setHistoryNotice(null);
    try {
      const done = await run();
      if (done) setHistoryNotice({ text: done, tone: "ok" });
    } catch (err) {
      const rule = err instanceof ApiError && err.isRule;
      setHistoryNotice({ text: err instanceof Error ? err.message : "Something went wrong.", tone: rule ? "warn" : "error" });
    } finally {
      setHistoryBusy(false);
    }
  }

  function viewVersion(versionId: string) {
    void historyAction(async () => {
      const { version, snapshot } = await versionApi!.get(versionId);
      setSnapshotJutsu(
        snapshot.jutsu.map((j) => ({ id: j.jutsuId, name: j.name, element: j.element, type: j.type }))
      );
      applySheet(snapshot.sheet, snapshotJutsuLevels(snapshot));
      setViewing(version);
      setExpandedCategories(new Set(SKILL_CATEGORIES.map((c) => c.id)));
    });
  }

  function leaveView() {
    setViewing(null);
    setReloadKey((k) => k + 1);
  }

  function restoreVersion(versionId: string) {
    void historyAction(async () => {
      const r = await versionApi!.restore(versionId);
      await refreshLog();
      setReloadKey((k) => k + 1);
      return `Restored as version #${r.number}.`;
    });
  }

  function branchFrom(versionId: string, branch: string) {
    void historyAction(async () => {
      setVersionLog(await versionApi!.createBranch(branch, versionId, true));
      setReloadKey((k) => k + 1);
      return `Created branch ${branch} and switched to it.`;
    });
  }

  function checkoutBranch(branch: string) {
    void historyAction(async () => {
      setVersionLog(await versionApi!.checkout(branch));
      setReloadKey((k) => k + 1);
      return `Switched to ${branch}. Combat now uses this branch's sheet.`;
    });
  }

  function deleteBranch(branch: string) {
    if (!window.confirm(`Delete branch ${branch}? Its versions stay in the log.`)) return;
    void historyAction(async () => {
      setVersionLog(await versionApi!.deleteBranch(branch));
    }, false);
  }

  async function handleSubmit() {
    if (readOnly) return;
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
      // Condition: marks fitted to the current box counts; CP only sent
      // once edited (null lets the server start a new pool full).
      const physiqueRank = skillRanks["Physique"] ?? 0;
      const resolveRank = skillRanks["Resolve"] ?? 0;
      const condition = {
        // Include a typed-but-not-added aspect rather than dropping it.
        aspects: [...aspects, newAspect].map((a) => a.trim()).filter((a) => a.length > 0),
        physicalStressBoxes: fitBoxes(physicalBoxes, stressBoxCountForRank(physiqueRank)),
        mentalStressBoxes: fitBoxes(mentalBoxes, stressBoxCountForRank(resolveRank)),
        currentChakra:
          currentChakra === null
            ? undefined
            : Math.min(currentChakra, maxChakraForRank(skillRanks["Chakra Reserves"] ?? 0)),
      };
      const body = isEditMode
        ? { name: name.trim(), isCivilian, isNpc, skills: skillRanks, branch: versionLog?.activeBranch, ...condition }
        : {
            ownerId,
            name: name.trim(),
            isNpc,
            isCivilian,
            startingFatePoints: 3,
            skills: skillRanks,
            ...condition,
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
      await syncJutsu(saved.id);
      // Record the save as a version (snapshot of sheet + jutsu) on the
      // active branch. A brand-new character starts main here.
      await makeVersionApi(apiBaseUrl, saved.id).commit(
        versionMessage.trim() || (isEditMode ? null : "Created"),
        isEditMode ? versionLog?.activeBranch : undefined
      );
      setVersionMessage("");
      setLoadedSignature(
        formSignature({ name: name.trim(), isCivilian, isNpc, skillRanks, aspects, jutsuLevels, physicalBoxes, mentalBoxes, currentChakra })
      );
      void refreshLog();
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

  // Re-reads after a history action keep the form on screen (loadedSignature
  // is set once a sheet has been shown) instead of flashing the loader.
  if ((loading && loadedSignature === null) || skillsLoading) {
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
          {isEditMode && versionLog && (
            <CharacterHistoryPanel
              log={versionLog}
              viewingVersionId={viewing?.id ?? null}
              busy={historyBusy}
              onView={viewVersion}
              onRestore={restoreVersion}
              onBranch={branchFrom}
              onCheckout={checkoutBranch}
              onDeleteBranch={deleteBranch}
              onCompare={(a, b) => setCompareIds([a, b])}
            />
          )}
          {historyNotice && (
            <p
              style={
                historyNotice.tone === "ok"
                  ? styles.successText
                  : historyNotice.tone === "warn"
                    ? styles.historyWarn
                    : styles.errorText
              }
            >
              {historyNotice.text}
            </p>
          )}
          {viewing && (
            <div style={styles.viewBanner}>
              <span>
                Viewing <b>#{viewing.number}</b> on {viewing.branchName}
                {viewing.message ? ` — “${viewing.message}”` : ""} (read-only)
              </span>
              <span style={{ display: "flex", gap: "0.4rem" }}>
                <button style={styles.addButton} disabled={historyBusy} onClick={() => restoreVersion(viewing.id)}>
                  Restore onto {versionLog?.activeBranch ?? "branch"}
                </button>
                <button style={styles.addButton} onClick={leaveView}>
                  Back to {versionLog?.activeBranch ?? "current"}
                </button>
              </span>
            </div>
          )}

          <fieldset disabled={readOnly} style={styles.formFieldset}>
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
            <label style={styles.civilianToggle} title="NPC sheets can be added to one combat many times, and combat results are never saved back to them.">
              <input
                type="checkbox"
                checked={isNpc}
                onChange={(e) => setIsNpc(e.target.checked)}
              />
              NPC (not kept between encounters; can be added more than once)
            </label>
          </header>

          <section style={styles.aspectPanel}>
            <p style={styles.aspectTitle}>Aspects</p>
            {aspects.length === 0 && (
              <p style={styles.jutsuNoteInline}>
                No aspects yet — e.g. a high concept ("Insane Taijutsu Master") and a trouble.
              </p>
            )}
            {aspects.map((text, i) => (
              <div key={i} style={styles.aspectRow}>
                <input
                  style={styles.aspectInput}
                  value={text}
                  onChange={(e) =>
                    setAspects((prev) => prev.map((a, j) => (j === i ? e.target.value : a)))
                  }
                  aria-label={`Aspect ${i + 1}`}
                />
                <button
                  style={styles.removeButton}
                  onClick={() => setAspects((prev) => prev.filter((_, j) => j !== i))}
                  aria-label={`Remove aspect ${text}`}
                  title="Remove"
                >
                  ×
                </button>
              </div>
            ))}
            <div style={styles.aspectRow}>
              <input
                style={styles.aspectInput}
                value={newAspect}
                placeholder="New aspect"
                onChange={(e) => setNewAspect(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addAspect();
                }}
              />
              <button
                style={{ ...styles.addButton, ...(newAspect.trim() ? {} : styles.submitButtonDisabled) }}
                onClick={addAspect}
                disabled={!newAspect.trim()}
              >
                Add aspect
              </button>
            </div>
          </section>

          <ConditionPanel
            physiqueRank={skillRanks["Physique"] ?? 0}
            resolveRank={skillRanks["Resolve"] ?? 0}
            chakraReservesRank={skillRanks["Chakra Reserves"] ?? 0}
            isCivilian={isCivilian}
            physicalBoxes={physicalBoxes}
            mentalBoxes={mentalBoxes}
            currentChakra={currentChakra}
            onPhysicalBoxesChange={setPhysicalBoxes}
            onMentalBoxesChange={setMentalBoxes}
            onCurrentChakraChange={setCurrentChakra}
          />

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

          <section style={styles.categorySection}>
            <button
              style={styles.categoryHeader}
              onClick={() => setJutsuExpanded((v) => !v)}
              aria-expanded={jutsuExpanded}
            >
              <span style={styles.categoryChevron}>{jutsuExpanded ? "▾" : "▸"}</span>
              <span style={styles.categoryLabel}>Jutsu</span>
              <span style={styles.categorySpentTag}>{jutsuSpent} xp</span>
            </button>

            {jutsuExpanded && (
              <div style={styles.skillList}>
                {isCivilian && (
                  <p style={styles.jutsuNote}>Civilians can't learn jutsu.</p>
                )}
                {!isCivilian &&
                  Object.entries(jutsuLevels).map(([idStr, level]) => {
                    const id = Number(idStr);
                    const jutsu = jutsuById.get(id);
                    const cost = jutsuCostById[id] ?? 0;
                    const halved = cost !== cumulativeCost(level, 1);
                    return (
                      <div key={id} style={{ ...styles.skillRow, gridTemplateColumns: "180px 28px 1fr 28px 120px 24px" }}>
                        <div style={styles.skillNameBlock}>
                          <span style={styles.skillName}>{jutsu?.name ?? `Jutsu #${id}`}</span>
                          <span style={styles.skillDescription}>
                            {jutsu ? `${jutsu.element} · ${jutsu.type}` : "Not in the jutsu registry"}
                          </span>
                        </div>
                        <button
                          style={styles.stepperButton}
                          onClick={() => setJutsuLevel(id, level - 1)}
                          disabled={level <= 1}
                          aria-label={`Decrease ${jutsu?.name ?? "jutsu"}`}
                        >
                          −
                        </button>
                        <input
                          type="range"
                          min={1}
                          max={MAX_RANK}
                          step={1}
                          value={level}
                          onChange={(e) => setJutsuLevel(id, Number(e.target.value))}
                          style={styles.slider}
                        />
                        <button
                          style={styles.stepperButton}
                          onClick={() => setJutsuLevel(id, level + 1)}
                          disabled={level >= MAX_RANK}
                          aria-label={`Increase ${jutsu?.name ?? "jutsu"}`}
                        >
                          +
                        </button>
                        <div style={styles.skillReadout}>
                          <span style={styles.rankValue}>{level}</span>
                          <span style={styles.abValue}>AB +{aspectBonusForRank(level)}</span>
                          <span style={styles.costValue} title={halved ? "Half cost: below your strongest jutsu in this element" : undefined}>
                            {cost} xp{halved ? " (½)" : ""}
                          </span>
                        </div>
                        <button
                          style={styles.removeButton}
                          onClick={() => removeJutsu(id)}
                          aria-label={`Remove ${jutsu?.name ?? "jutsu"}`}
                          title="Remove"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                {!isCivilian && (
                  <div style={styles.addJutsuRow}>
                    <select
                      style={styles.jutsuSelect}
                      value={jutsuToAdd}
                      onChange={(e) => setJutsuToAdd(e.target.value)}
                    >
                      <option value="">
                        {jutsuRegistry.length === 0 ? "No jutsu in the registry yet" : "Choose a jutsu…"}
                      </option>
                      {jutsuRegistry
                        .filter((j) => jutsuLevels[j.id] === undefined)
                        .map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.name} ({j.element} · {j.type})
                          </option>
                        ))}
                    </select>
                    <button
                      style={{ ...styles.addButton, ...(jutsuToAdd ? {} : styles.submitButtonDisabled) }}
                      onClick={addJutsu}
                      disabled={!jutsuToAdd}
                    >
                      Add jutsu
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
          </fieldset>

          {!readOnly && (
          <div style={styles.submitRow}>
            <input
              style={styles.versionMessageInput}
              type="text"
              placeholder={
                isEditMode
                  ? `Version message (optional) — saves to ${versionLog?.activeBranch ?? "main"}`
                  : "Version message (optional)"
              }
              value={versionMessage}
              onChange={(e) => setVersionMessage(e.target.value)}
            />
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
            {isDirty && <p style={styles.jutsuNoteInline}>Unsaved edits.</p>}
          </div>
          )}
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

          <div style={styles.ledgerDivider} />
          <p style={styles.ledgerSubtitle}>Entries per Aspect Bonus</p>
          <SkillPyramidChart entries={pyramidEntries} />
          <div style={styles.ledgerDivider} />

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
      {compareIds && characterId && (
        <VersionCompare
          apiBaseUrl={apiBaseUrl}
          characterId={characterId}
          versionIds={compareIds}
          skills={skills}
          registryElement={(id) => jutsuRegistry.find((j) => j.id === id)?.element}
          onClose={() => setCompareIds(null)}
        />
      )}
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
  formFieldset: {
    border: "none",
    margin: 0,
    padding: 0,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
  },
  viewBanner: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    flexWrap: "wrap",
    background: "#2A261D",
    border: "1px solid #B08D57",
    borderRadius: "4px",
    padding: "0.5rem 0.75rem",
    fontSize: "13px",
  },
  historyWarn: {
    color: "#D9A441",
    fontSize: "13px",
    margin: 0,
  },
  versionMessageInput: {
    width: "100%",
    boxSizing: "border-box",
    background: "#1C1C22",
    color: "#E8E3D3",
    border: "1px solid #3A3A44",
    borderRadius: "3px",
    padding: "0.4rem 0.5rem",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "13px",
    marginBottom: "0.5rem",
  },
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
  aspectPanel: {
    border: "1px solid #2A2A30",
    borderRadius: "4px",
    background: "#1C1C22",
    padding: "0.75rem 1rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.45rem",
  },
  aspectTitle: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px",
    letterSpacing: "0.03em",
    color: "#E8E3D3",
    margin: 0,
  },
  aspectRow: { display: "flex", gap: "0.5rem", alignItems: "center" },
  aspectInput: {
    flex: 1,
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "14px",
    padding: "0.35rem 0.5rem",
  },
  jutsuNoteInline: { fontSize: "12px", color: "#7A786E", margin: 0 },
  ledgerSubtitle: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "13px",
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "#A8A595",
    margin: 0,
  },
  removeButton: {
    width: "24px",
    height: "24px",
    borderRadius: "4px",
    border: "1px solid #3A3A40",
    background: "transparent",
    color: "#8C8A7E",
    cursor: "pointer",
    fontSize: "14px",
    lineHeight: 1,
  },
  addJutsuRow: {
    display: "flex",
    gap: "0.5rem",
    padding: "0.6rem 1rem",
    borderTop: "1px solid #232328",
  },
  jutsuSelect: {
    flex: 1,
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    color: "#E8E3D3",
    fontFamily: "'IBM Plex Sans', sans-serif",
    fontSize: "13px",
    padding: "0.35rem 0.4rem",
  },
  addButton: {
    background: "#B08D57",
    color: "#15151A",
    border: "none",
    borderRadius: "4px",
    padding: "0.35rem 0.9rem",
    fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "14px",
    cursor: "pointer",
  },
  jutsuNote: {
    fontSize: "12px",
    color: "#7A786E",
    margin: 0,
    padding: "0.6rem 1rem",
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
