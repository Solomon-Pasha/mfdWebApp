// ---------------------------------------------------------------------------
// CharacterCreator.tsx
//
// A character-builder UI for Fated to Die. Each skill (and jutsu) gets a
// −, a number box for typing the level and + (0…120, MAX_RANK); an always-visible ledger panel tracks total XP
// spent and flags (without blocking) two things: spending beyond a
// configured XP budget, and Skill Pyramid violations. On submit, POSTs to
// the ASP.NET backend's POST /api/characters endpoint.
//
// Jutsu: a "Jutsu" section lets the player add any jutsu from the registry
// and level it like a skill (rules: Skills → Purchasing Skills). Jutsu cost
// triangular XP, except that every jutsu below the strongest one in its
// element costs half; when several share the top level only one pays full
// (non-elemental jutsu always cost full).
// Jutsu levels also count toward the Skill Pyramid. They are stored in the
// CharacterJutsu table, so on save we diff against what was loaded and
// POST / PUT / DELETE /api/characters/{id}/jutsu (after the character
// itself is created, for new characters).
//
// Tabs (?tab=): History · Aspects & Conditions · Skills · Stunts & Jutsu ·
// Inventory. The name, the ledger and the save row stay on screen, since one
// save covers every tab. All tabs stay mounted (just hidden), so nothing
// half-typed is lost when switching.
//
// Inventory (InventoryPanel): items carried, saved in the sheet like stunts.
//
// Aspects: the sheet's own aspects (high concept, trouble, …) are listed
// under the name and saved by name; the server keeps ids for unchanged
// ones. Combat copies them in as invocable sheet aspects (once per combat,
// rules: Using Aspects in Combat).
//
// Stunts (rules: Stunts): a "Stunts & bloodlines" section takes stunts
// from the registry (bloodlines are stunts tagged stunt:Bloodline, 0 XP).
// Each shows its requirements as met / unmet / unchecked (features/stunts/lib/stunts.ts);
// unmet ones are flagged in the ledger like the Skill Pyramid — warned,
// never blocked. Skills a stunt unlocks (Sealsmith → Sealing) are flagged
// if ranked without the stunt. Stunts live in the sheet itself (sent with
// the save), so versions, restore and checkout carry them; each entry
// keeps the name and cost it was taken at. Their XP is in the ledger via
// features/characters/lib/xpCost.ts.
//
// Condition (ConditionPanel): stress box marks and current CP are edited
// here and sent with the save; the server resizes tracks and caps CP.
// Consequences come from committed fights; ones marked healed here are
// taken off the sheet by the save.
//
// Version history (CharacterHistoryPanel, VersionCompare): in edit mode
// every save is also committed as an immutable version on the active
// branch (PUT sheet → sync jutsu → POST /versions). From the history panel
// a version can be viewed read-only (the form is filled from its snapshot
// and locked), restored (saved as a new version on the current branch) or
// branched from. Switching branch checks it out on the server: the live
// sheet — the one combat uses — becomes that branch's latest version. XP
// costs come from features/characters/lib/xpCost.ts, shared with the compare view.
//
// The ledger shows a bar chart of entries per Aspect Bonus
// (SkillPyramidChart) so the pyramid is readable at a glance.
//
// Canonical skills are always listed; custom skills (Vampiric Dew, homebrew)
// are added and removed like jutsu. Skills and jutsu may carry requirements
// (stunts, skills, jutsu) — unmet ones are warned in the ledger, never
// blocked. Stunt actions (jutsu tagged stunt:Action) cost no XP and their
// level is the rank of their levelSkill (read-only here). Stunt bonuses
// (features/stunts/lib/stunts.ts stuntBonusesFor) show as "→ effective level" on each skill;
// they're added to rolls in combat and don't change AB.
//
// Visual direction: a "field dossier" feel — ink/parchment palette,
// condensed display type for headers, monospace for numeric readouts —
// rather than a generic fantasy character sheet. See design notes in the
// accompanying chat response for the full rationale.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { MAX_SKILL_LEVEL } from "../../jutsu/lib/jutsuCalc";
import {
  SKILL_CATEGORIES,
  aspectBonusForRank,
  cumulativeCost,
  formatMultiplier,
  checkSkillPyramid,
  maxChakraForRank,
  stressBoxCountForRank,
  type SkillCategory,
  type SkillDefinition,
} from "../../skills/lib/skillData";
import { useSkills } from "../../skills/lib/useSkills";
import SkillPyramidChart, { type PyramidEntry } from "./SkillPyramidChart";
import InventoryPanel from "./InventoryPanel";
import ConditionPanel, { fitBoxes } from "./ConditionPanel";
import CharacterHistoryPanel from "./CharacterHistoryPanel";
import VersionCompare from "./VersionCompare";
import { jutsuCosts, skillCosts, stuntTotal } from "../lib/xpCost";
import {
  STUNT_CATEGORIES,
  STUNT_TAG,
  checkRequirements,
  isBloodline,
  useStunts,
  type CharacterStunt,
  type RequirementStatus,
  type StuntPrerequisites,
  parsePrerequisites,
  hasPrerequisites,
  requirementsMet,
  stuntBonusesFor,
  describeBonusGroup,
} from "../../stunts/lib/stunts";
import {
  ApiError,
  makeVersionApi,
  consequencesOf,
  snapshotJutsuLevels,
  snapshotSkillRanks,
  type CharacterSnapshot,
  type SheetConsequence,
  type VersionLog,
  type VersionSummary,
} from "../lib/characterVersions";
import { useItems, type CharacterItem } from "../../items/lib/items";
import BonusTag from "../../../shared/bonus/BonusTag";
import SheetImportPanel, { type SheetImportResult } from "./SheetImportPanel";
import { createCustomSkill, parseMultiplier } from "../../skills/lib/createSkill";
import { parseTags } from "../../../shared/tags";
import { api, errorText } from "../../../shared/api";
import { useApi } from "../../../shared/useApi";

/** A jutsu from GET /api/jutsu (only the fields the creator needs). */
interface JutsuOption {
  id: number;
  name: string;
  element: string;
  type: string;
  tagsJson?: string;
  featuresJson?: string | null;
  prerequisitesJson?: string | null;
}

/** What the creator needs from a jutsu's JSON columns. */
interface JutsuMeta {
  /** Stunt action (stunt:Action): no XP, level follows levelSkill. */
  isAction: boolean;
  levelSkill: string | null;
  tags: string[];
  prerequisites: StuntPrerequisites;
}

function jutsuMetaOf(j: JutsuOption): JutsuMeta {
  const tags = parseTags(j.tagsJson);
  let levelSkill: string | null = null;
  try { levelSkill = j.featuresJson ? JSON.parse(j.featuresJson)?.levelSkill ?? null : null; } catch { /* none */ }
  return { isAction: tags.includes(STUNT_TAG.action), levelSkill, tags, prerequisites: parsePrerequisites(j.prerequisitesJson) };
}

const MAX_RANK = MAX_SKILL_LEVEL; // 120 — steppers and the number box (shared with the jutsu creator)
const DEFAULT_XP_BUDGET = 90; // starting XP budget for a fresh character — adjust to your campaign's norm

/**
 * Formats a cost multiplier for display: whole numbers show with no
 * decimal (×2, ×3), fractional ones show up to 2 decimal places with
 * trailing zeros trimmed (×0.5, ×1.5).
 */
const TABS = [
  { id: "history", label: "History" },
  { id: "aspects", label: "Aspects & Conditions" },
  { id: "skills", label: "Skills" },
  { id: "abilities", label: "Stunts & Jutsu" },
  { id: "inventory", label: "Inventory" },
] as const;
type TabId = (typeof TABS)[number]["id"];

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
  healed: string[];
  stunts: CharacterStunt[];
  inventory: CharacterItem[];
}): string {
  const ranks = Object.entries(f.skillRanks).filter(([, r]) => r > 0).sort();
  const jutsu = Object.entries(f.jutsuLevels).sort();
  const stunts = f.stunts.map((s) => [s.stuntId, s.note ?? ""]);
  return JSON.stringify([f.name, f.isCivilian, f.isNpc, ranks, f.aspects, jutsu, f.physicalBoxes, f.mentalBoxes, f.currentChakra, stunts, [...f.healed].sort(),
    f.inventory.map((i) => [i.itemId, i.quantity, i.note ?? "", i.worn ?? false])]);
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

  const [searchParams, setSearchParams] = useSearchParams();
  const tab: TabId = TABS.find((t) => t.id === searchParams.get("tab"))?.id ?? "skills";
  const panel = (id: TabId): React.CSSProperties => (tab === id ? styles.tabPanel : { display: "none" });

  const [skillsKey, setSkillsKey] = useState(0); // bump after creating a skill here
  const { skills, byCategory: skillsByCategory, loading: skillsLoading } = useSkills(apiBaseUrl, skillsKey);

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
  const [consequences, setConsequences] = useState<SheetConsequence[]>([]);
  const [healed, setHealed] = useState<string[]>([]); // ids to take off on save
  // Registry of every jutsu the player could add.
  const { data: jutsuRegistry, setData: setJutsuRegistry } = useApi<JutsuOption[]>(`${apiBaseUrl}/jutsu`, []);
  // Known jutsu: id -> level. `loadedJutsu` is what the server had, so save
  // can work out which rows to add, update or remove.
  const [jutsuLevels, setJutsuLevels] = useState<Record<number, number>>({});
  const [loadedJutsu, setLoadedJutsu] = useState<Record<number, number>>({});
  const [jutsuToAdd, setJutsuToAdd] = useState("");
  const [jutsuExpanded, setJutsuExpanded] = useState(true);
  // Stunts and bloodlines on the sheet, in order (repeatable ones may repeat).
  const [sheetStunts, setSheetStunts] = useState<CharacterStunt[]>([]);
  const [inventory, setInventory] = useState<CharacterItem[]>([]);
  const [itemsKey, setItemsKey] = useState(0);
  const refreshItems = useCallback(() => setItemsKey((k) => k + 1), []);
  const { items: itemRegistry, loading: itemsLoading, error: itemsError } = useItems(apiBaseUrl, itemsKey);
  const [stuntToAdd, setStuntToAdd] = useState("");
  const [stuntsExpanded, setStuntsExpanded] = useState(true);
  const [customExpanded, setCustomExpanded] = useState(true);
  const [skillToAdd, setSkillToAdd] = useState("");
  // "New skill" row: creates a custom skill in the registry and adds it.
  const [newSkillName, setNewSkillName] = useState("");
  const [newSkillCategory, setNewSkillCategory] = useState<SkillCategory>("knowledge");
  const [newSkillCost, setNewSkillCost] = useState("1");
  const [newSkillBusy, setNewSkillBusy] = useState(false);
  const [newSkillError, setNewSkillError] = useState<string | null>(null);
  const [fatePoints, setFatePoints] = useState(3); // new characters only; imported from a sheet
  const { stunts: stuntRegistry } = useStunts(apiBaseUrl);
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
        healed: [],
        stunts: (character.stunts ?? []).map((x) => ({ ...x, note: x.note ?? null })),
        inventory: character.inventory ?? [],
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
      setConsequences(consequencesOf(character));
      setHealed([]);
      setJutsuLevels(levels);
      setSheetStunts(form.stunts);
      setInventory(form.inventory);
      setLoadedSignature(formSignature(form));
    },
    []
  );

  const refreshLog = useCallback(async () => {
    if (!versionApi) return;
    try {
      setVersionLog(await versionApi.log());
    } catch (err) {
      setHistoryNotice({ text: errorText(err, "Couldn't load history."), tone: "error" });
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
      api(`${apiBaseUrl}/characters/${characterId}`),
      api(`${apiBaseUrl}/characters/${characterId}/jutsu`).catch(() => []),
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
        setLoadError(errorText(err, "Failed to load character."));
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

  const jutsuById = useMemo(
    () => new Map([...snapshotJutsu, ...jutsuRegistry].map((j) => [j.id, j] as const)),
    [jutsuRegistry, snapshotJutsu]
  );
  const jutsuMeta = useMemo(
    () => new Map([...jutsuById.values()].map((j) => [j.id, jutsuMetaOf(j)] as const)),
    [jutsuById]
  );
  const isActionJutsu = useCallback((id: number) => jutsuMeta.get(id)?.isAction ?? false, [jutsuMeta]);
  // Civilians can't buy chakra-related abilities (rules: Purchasing Skills).
  // Stunt actions take the rank of their level skill (min 1 when stored).
  const activeJutsuLevels = useMemo(() => {
    if (isCivilian) return {};
    const out: Record<number, number> = {};
    for (const [idStr, level] of Object.entries(jutsuLevels)) {
      const ls = jutsuMeta.get(Number(idStr))?.levelSkill;
      out[Number(idStr)] = ls ? Math.max(1, skillRanks[ls] ?? 0) : level;
    }
    return out;
  }, [isCivilian, jutsuLevels, jutsuMeta, skillRanks]);
  const jutsuCostById = useMemo(
    () => jutsuCosts(activeJutsuLevels, (id) => jutsuById.get(id)?.element ?? "?", isActionJutsu),
    [activeJutsuLevels, jutsuById, isActionJutsu]
  );
  const jutsuSpent = Object.values(jutsuCostById).reduce((a, b) => a + b, 0);

  const totalSpent = useMemo(() => {
    return Object.values(skillCosts(skillRanks, skills)).reduce((a, b) => a + b, 0);
  }, [skillRanks, skills]);

  const stuntSpent = stuntTotal(sheetStunts);
  const remaining = xpBudget - totalSpent - jutsuSpent - stuntSpent;

  // Stunt requirements, checked against the form as it stands (rules:
  // Stunts; warn, don't block — like the Skill Pyramid).
  const stuntById = useMemo(() => new Map(stuntRegistry.map((x) => [x.id, x] as const)), [stuntRegistry]);
  const stuntNameOf = useCallback(
    (id: number) => stuntById.get(id)?.name ?? sheetStunts.find((x) => x.stuntId === id)?.name,
    [stuntById, sheetStunts]
  );
  const requirementSheet = useMemo(
    () => ({
      skillRanks,
      jutsuLevels: activeJutsuLevels,
      jutsuElement: (id: number) => jutsuById.get(id)?.element,
      stuntIds: new Set(sheetStunts.map((x) => x.stuntId)),
    }),
    [skillRanks, activeJutsuLevels, jutsuById, sheetStunts]
  );
  const stuntStatus = useMemo(() => {
    const out = new Map<number, RequirementStatus[]>();
    for (const entry of sheetStunts) {
      const def = stuntById.get(entry.stuntId);
      if (def && !out.has(def.id)) out.set(def.id, checkRequirements(def, requirementSheet, stuntNameOf));
    }
    return out;
  }, [sheetStunts, stuntById, requirementSheet, stuntNameOf]);
  const customSkills = useMemo(() => skills.filter((s) => s.isCanonical === false), [skills]);
  const skillReqStatus = useMemo(() => {
    const out = new Map<string, RequirementStatus[]>();
    for (const s of skills) {
      if (skillRanks[s.name] === undefined || !s.prerequisites || !hasPrerequisites(s.prerequisites)) continue;
      out.set(s.name, checkRequirements({ prerequisites: s.prerequisites }, requirementSheet, stuntNameOf));
    }
    return out;
  }, [skills, skillRanks, requirementSheet, stuntNameOf]);
  const jutsuReqStatus = useMemo(() => {
    const out = new Map<number, RequirementStatus[]>();
    for (const idStr of Object.keys(activeJutsuLevels)) {
      const meta = jutsuMeta.get(Number(idStr));
      if (!meta || !hasPrerequisites(meta.prerequisites)) continue;
      out.set(Number(idStr), checkRequirements({ prerequisites: meta.prerequisites }, requirementSheet, stuntNameOf));
    }
    return out;
  }, [activeJutsuLevels, jutsuMeta, requirementSheet, stuntNameOf]);
  const stuntWarnings = useMemo(() => {
    const w: string[] = [];
    for (const [id, reqs] of stuntStatus) {
      const unmet = reqs.filter((r) => r.met === false).map((r) => r.text);
      if (unmet.length) w.push(`${stuntById.get(id)?.name}: needs ${unmet.join(", ")}.`);
      if (stuntById.get(id)?.tags.includes(STUNT_TAG.notPurchasable))
        w.push(`${stuntById.get(id)?.name} isn't available for purchase.`);
    }
    // A skill that a stunt unlocks (Sealing ← Sealsmith) ranked without it.
    const held = new Set(sheetStunts.map((x) => x.stuntId));
    const gates = new Map<string, string[]>();
    for (const st of stuntRegistry)
      for (const skill of st.effect.unlocksSkills ?? []) gates.set(skill, [...(gates.get(skill) ?? []), st.name]);
    for (const [skill, by] of gates) {
      if ((skillRanks[skill] ?? 0) <= 0) continue;
      const ok = stuntRegistry.some((st) => held.has(st.id) && st.effect.unlocksSkills?.includes(skill));
      if (!ok) w.push(`${skill} is ranked without ${by.join(" or ")}, which unlocks it.`);
    }
    // Custom skills and jutsu with requirements of their own
    for (const [name, reqs] of skillReqStatus) {
      const unmet = reqs.filter((r) => r.met === false).map((r) => r.text);
      if (unmet.length) w.push(`${name}: needs ${unmet.join(", ")}.`);
    }
    for (const [id, reqs] of jutsuReqStatus) {
      const unmet = reqs.filter((r) => r.met === false).map((r) => r.text);
      if (unmet.length) w.push(`${jutsuById.get(id)?.name ?? `Jutsu #${id}`}: needs ${unmet.join(", ")}.`);
    }
    return w;
  }, [stuntStatus, stuntById, stuntRegistry, sheetStunts, skillRanks, skillReqStatus, jutsuReqStatus, jutsuById]);

  // Passive stunt bonuses (only from stunts whose requirements are met —
  // StuntBonusCalc.RequirementsMet on the server does the same)
  const activeStuntEffects = useMemo(
    () => sheetStunts
      .map((x) => stuntById.get(x.stuntId))
      .filter((d): d is NonNullable<typeof d> => !!d && (d.effect.bonuses?.length ?? 0) > 0)
      .filter((d, i, all) => all.findIndex((o) => o.id === d.id) === i)
      .filter((d) => requirementsMet(stuntStatus.get(d.id) ?? []))
      .map((d) => ({ name: d.name, effect: d.effect })),
    [sheetStunts, stuntById, stuntStatus]
  );
  // Skills match by name, category ("category:combat") or tag; jutsu by
  // tag or element ("tag:elem:Fire")
  const bonusOf = useCallback(
    (skill: SkillDefinition, rank: number) => stuntBonusesFor(
      { name: skill.name, kind: "skill", rank, category: skill.category, tags: skill.tags ?? [] },
      activeStuntEffects, (n) => skillRanks[n] ?? 0),
    [activeStuntEffects, skillRanks]
  );
  const jutsuBonusOf = useCallback(
    (id: number, level: number) => {
      const j = jutsuById.get(id);
      if (!j) return [];
      return stuntBonusesFor(
        { name: j.name, kind: "jutsu", rank: level, element: j.element, tags: jutsuMeta.get(id)?.tags ?? [] },
        activeStuntEffects, (n) => skillRanks[n] ?? 0);
    },
    [jutsuById, jutsuMeta, activeStuntEffects, skillRanks]
  );
  const isOverBudget = remaining < 0;

  // Jutsu levels count toward the pyramid alongside skills. Keys are
  // prefixed so a jutsu can't collide with a skill of the same name.
  const pyramidViolations = useMemo(() => {
    const all: Record<string, number> = { ...skillRanks };
    // Stunt actions mirror a skill's rank, so they aren't pyramid entries
    for (const [id, level] of Object.entries(activeJutsuLevels))
      if (!isActionJutsu(Number(id))) all[`jutsu:${id}`] = level;
    return checkSkillPyramid(all);
  }, [skillRanks, activeJutsuLevels, isActionJutsu]);

  const pyramidEntries: PyramidEntry[] = useMemo(() => {
    const entries: PyramidEntry[] = skills.map((s) => ({
      name: s.name,
      rank: isCivilian && s.category === "ninjutsu" ? 0 : skillRanks[s.name] ?? 0,
      kind: "skill",
    }));
    for (const [id, level] of Object.entries(activeJutsuLevels)) {
      if (isActionJutsu(Number(id))) continue;
      entries.push({ name: jutsuById.get(Number(id))?.name ?? `Jutsu ${id}`, rank: level, kind: "jutsu" });
    }
    return entries;
  }, [skills, skillRanks, isCivilian, activeJutsuLevels, jutsuById, isActionJutsu]);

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

  function addStunt() {
    const def = stuntById.get(Number(stuntToAdd));
    if (!def) return;
    const repeatable = def.tags.includes(STUNT_TAG.repeatable);
    if (!repeatable && sheetStunts.some((x) => x.stuntId === def.id)) return;
    setSheetStunts((prev) => [...prev, { stuntId: def.id, name: def.name, xpCost: def.xpCost, note: null }]);
    setStuntToAdd("");
  }

  function removeStunt(index: number) {
    setSheetStunts((prev) => prev.filter((_, i) => i !== index));
  }

  function setStuntNote(index: number, note: string) {
    setSheetStunts((prev) => prev.map((x, i) => (i === index ? { ...x, note } : x)));
  }

  /** Brings the server's CharacterJutsu rows in line with the form. */
  async function syncJutsu(savedId: string) {
    const target = activeJutsuLevels; // stunt actions stored at their skill's rank
    const base = `${apiBaseUrl}/characters/${savedId}/jutsu`;
    const send = (url: string, method: string, body?: unknown) =>
      api(url, { method, body, fallback: "Saving jutsu failed." });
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

  /** Adds a custom skill to the sheet at rank 1 (like adding a jutsu). */
  function addCustomSkill() {
    if (!skillToAdd || skillRanks[skillToAdd] !== undefined) return;
    setSkillRanks((prev) => ({ ...prev, [skillToAdd]: 1 }));
    setSkillToAdd("");
  }

  /** Creates a custom skill in the registry and puts it on this sheet. */
  async function createAndAddSkill() {
    const costMultiplier = parseMultiplier(newSkillCost);
    if (costMultiplier === null) {
      setNewSkillError("The XP multiplier must be a number above 0, such as 1.5.");
      return;
    }
    setNewSkillBusy(true);
    setNewSkillError(null);
    try {
      const created = await createCustomSkill(apiBaseUrl, { name: newSkillName.trim(), category: newSkillCategory, costMultiplier });
      setSkillRanks((prev) => ({ ...prev, [created]: 1 }));
      setSkillsKey((k) => k + 1);
      setNewSkillName("");
      setNewSkillCost("1");
    } catch (err) {
      setNewSkillError(errorText(err, "Couldn't create the skill."));
    } finally {
      setNewSkillBusy(false);
    }
  }

  /** Puts an imported Google Sheet into the form. Unsaved until Save. */
  function applyImport({ sheet, match, createdSkills, createdJutsu }: SheetImportResult) {
    if (createdSkills > 0) setSkillsKey((k) => k + 1);
    if (createdJutsu.length > 0) setJutsuRegistry((prev) => [...prev, ...createdJutsu]);
    if (sheet.name) setName(sheet.name);
    if (sheet.aspects.length > 0) setAspects(sheet.aspects);
    if (sheet.fatePoints !== null) setFatePoints(sheet.fatePoints);
    setSkillRanks((prev) => ({ ...prev, ...match.skills }));
    setJutsuLevels((prev) => ({ ...prev, ...match.jutsu }));
    setSheetStunts((prev) => [
      ...prev,
      ...match.stunts
        .filter((x) => !prev.some((p) => p.stuntId === x.stuntId))
        .map((x) => ({ ...x, xpCost: stuntRegistry.find((r) => r.id === x.stuntId)?.xpCost ?? 0 })),
    ]);
    setExpandedCategories(new Set(SKILL_CATEGORIES.map((c) => c.id)));
  }

  function removeCustomSkill(name: string) {
    setSkillRanks((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  function setRank(skillName: string, rank: number) {
    const clamped = Math.max(0, Math.min(MAX_RANK, rank));
    setSkillRanks((prev) => ({ ...prev, [skillName]: clamped }));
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
    formSignature({ name, isCivilian, isNpc, skillRanks, aspects, jutsuLevels, physicalBoxes, mentalBoxes, currentChakra, healed, stunts: sheetStunts, inventory }) !==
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
      setHistoryNotice({ text: errorText(err, "Something went wrong."), tone: rule ? "warn" : "error" });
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

  /** One skill row: − level +, AB, XP and the stunt bonus
   *  ("→ 43": the effective level rolled in combat; AB unchanged). Custom
   *  skills get a remove button and their requirements. */
  function renderSkillRow(skill: SkillDefinition, removable = false) {
    const disabled = isCivilian && skill.category === "ninjutsu";
    const rank = disabled ? 0 : skillRanks[skill.name] ?? 0;
    const cost = cumulativeCost(rank, skill.costMultiplier);
    const bonus = rank > 0 ? bonusOf(skill, rank) : [];
    const reqs = skillReqStatus.get(skill.name) ?? [];
    return (
      <LevelRow
        key={skill.name}
        name={<>
          {skill.name}
          {skill.costMultiplier !== 1 && (
            <span style={styles.costMultiplierTag}>×{formatMultiplier(skill.costMultiplier)} xp</span>
          )}
        </>}
        description={skill.description}
        reqs={reqs}
        label={skill.name}
        level={rank} min={0} locked={disabled} dim={disabled}
        onLevel={(v) => setRank(skill.name, v)}
        bonus={bonus}
        cost={<span style={styles.costValue}>{cost} xp</span>}
        onRemove={removable ? () => removeCustomSkill(skill.name) : undefined}
      />
    );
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
      const stuntInput = sheetStunts.map((x) => ({ stuntId: x.stuntId, note: x.note ?? null }));
      const itemInput = inventory.map((x) => ({ itemId: x.itemId, quantity: x.quantity, note: x.note ?? null, worn: x.worn ?? false }));
      const body = isEditMode
        ? { name: name.trim(), isCivilian, isNpc, skills: skillRanks, branch: versionLog?.activeBranch, stunts: stuntInput, inventory: itemInput, healedConsequences: healed, ...condition }
        : {
            ownerId,
            name: name.trim(),
            isNpc,
            isCivilian,
            startingFatePoints: fatePoints,
            skills: skillRanks,
            stunts: stuntInput,
            inventory: itemInput,
            ...condition,
          };

      const saved = await api(url, { method, body });
      setConsequences(consequencesOf(saved));
      setHealed([]);
      await syncJutsu(saved.id);
      // Record the save as a version (snapshot of sheet + jutsu) on the
      // active branch. A brand-new character starts main here.
      await makeVersionApi(apiBaseUrl, saved.id).commit(
        versionMessage.trim() || (isEditMode ? null : "Created"),
        isEditMode ? versionLog?.activeBranch : undefined
      );
      setVersionMessage("");
      setLoadedSignature(
        formSignature({ name: name.trim(), isCivilian, isNpc, skillRanks, aspects, jutsuLevels, physicalBoxes, mentalBoxes, currentChakra, healed: [], stunts: sheetStunts, inventory })
      );
      void refreshLog();
      setSubmitSuccessId(saved.id);
      if (isEditMode) {
        onSaved?.(saved.id);
      } else {
        onCreated?.(saved.id);
      }
    } catch (err) {
      setSubmitError(errorText(err, "Something went wrong saving the character."));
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

  // Up front for a new character; under History once it exists
  const importPanel = (
    <SheetImportPanel
      apiBaseUrl={apiBaseUrl}
      userId={ownerId}
      skills={skills}
      jutsu={jutsuRegistry.filter((j) => !jutsuMeta.get(j.id)?.isAction)}
      stunts={stuntRegistry.map((x) => ({ id: x.id, name: x.name, repeatable: x.tags.includes(STUNT_TAG.repeatable) }))}
      onApply={applyImport}
    />
  );

  return (
    <div style={styles.page}>
      <div style={styles.layout}>
        <div style={styles.mainColumn}>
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
          {!isEditMode && importPanel}
          </fieldset>

          <nav style={styles.tabBar} role="tablist" aria-label="Character sheet">
            {TABS.map(({ id, label }) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                style={{ ...styles.tab, ...(tab === id ? styles.tabActive : {}) }}
                onClick={() => setSearchParams({ tab: id }, { replace: true })}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Outside the fieldset: history stays usable while viewing an old version */}
          <div style={panel("history")}>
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
            {!isEditMode && <p style={styles.jutsuNoteInline}>History starts with the first save.</p>}
            {isEditMode && !readOnly && importPanel}
          </div>

          <fieldset disabled={readOnly} style={styles.formFieldset}>
          <div style={panel("aspects")}>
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
            consequences={consequences}
            healed={healed}
            onHealedChange={setHealed}
            readOnly={readOnly}
            onPhysicalBoxesChange={setPhysicalBoxes}
            onMentalBoxesChange={setMentalBoxes}
            onCurrentChakraChange={setCurrentChakra}
          />
          </div>

          <div style={panel("skills")}>
          {SKILL_CATEGORIES.map(({ id, label }) => {
            // Custom skills (Vampiric Dew, homebrew) have their own section
            const skills = (skillsByCategory[id] ?? []).filter((x) => x.isCanonical !== false);
            if (skills.length === 0) return null;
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
                    {skills.map((skill) => renderSkillRow(skill))}
                  </div>
                )}
              </section>
            );
          })}

          <section style={styles.categorySection}>
            <button
              style={styles.categoryHeader}
              onClick={() => setCustomExpanded((v) => !v)}
              aria-expanded={customExpanded}
            >
              <span style={styles.categoryChevron}>{customExpanded ? "▾" : "▸"}</span>
              <span style={styles.categoryLabel}>Custom &amp; bloodline skills</span>
              <span style={styles.categorySpentTag}>
                {customSkills.reduce((sum, s) => sum + cumulativeCost(skillRanks[s.name] ?? 0, s.costMultiplier), 0)} xp
              </span>
            </button>
            {customExpanded && (
              <div style={styles.skillList}>
                {customSkills.filter((s) => skillRanks[s.name] !== undefined).length === 0 && (
                  <p style={styles.jutsuNote}>No custom skills. Add one below (bloodline skills, homebrew).</p>
                )}
                {customSkills
                  .filter((s) => skillRanks[s.name] !== undefined)
                  .map((skill) => renderSkillRow(skill, true))}
                <div style={styles.addJutsuRow}>
                  <select style={styles.jutsuSelect} value={skillToAdd} onChange={(e) => setSkillToAdd(e.target.value)}>
                    <option value="">
                      {customSkills.length === 0 ? "No custom skills in the registry yet" : "Choose a skill…"}
                    </option>
                    {customSkills
                      .filter((s) => skillRanks[s.name] === undefined)
                      .map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name}{s.costMultiplier !== 1 ? ` (×${formatMultiplier(s.costMultiplier)} xp)` : ""}
                          {s.prerequisites && hasPrerequisites(s.prerequisites)
                            ? ` — needs ${checkRequirements({ prerequisites: s.prerequisites }, requirementSheet, stuntNameOf).map((r) => r.text).join(", ")}`
                            : ""}
                        </option>
                      ))}
                  </select>
                  <button
                    style={{ ...styles.addButton, ...(skillToAdd ? {} : styles.submitButtonDisabled) }}
                    onClick={addCustomSkill}
                    disabled={!skillToAdd}
                  >
                    Add skill
                  </button>
                </div>
                <div style={{ ...styles.addJutsuRow, flexWrap: "wrap" }}>
                  <input
                    style={{ ...styles.aspectInput, flex: "1 1 180px" }}
                    value={newSkillName}
                    placeholder="Or name a new skill, e.g. Cooking"
                    aria-label="New skill name"
                    onChange={(e) => setNewSkillName(e.target.value)}
                  />
                  <select
                    style={{ ...styles.jutsuSelect, flex: "0 0 auto", width: "auto" }}
                    value={newSkillCategory}
                    aria-label="New skill category"
                    onChange={(e) => setNewSkillCategory(e.target.value as SkillCategory)}
                  >
                    {SKILL_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                  <label style={styles.jutsuNoteInline}>
                    XP ×{" "}
                    <input
                      style={{ ...styles.rankInput, width: "48px" }}
                      inputMode="decimal"
                      value={newSkillCost}
                      aria-label="New skill XP multiplier"
                      onChange={(e) => setNewSkillCost(e.target.value)}
                    />
                  </label>
                  <button
                    style={{ ...styles.addButton, ...(newSkillName.trim() && !newSkillBusy ? {} : styles.submitButtonDisabled) }}
                    onClick={() => void createAndAddSkill()}
                    disabled={!newSkillName.trim() || newSkillBusy}
                  >
                    Create and add
                  </button>
                </div>
                {newSkillError && <p style={{ ...styles.errorText, padding: "0 1rem 0.6rem" }}>{newSkillError}</p>}
              </div>
            )}
          </section>
          </div>

          <div style={panel("abilities")}>
          <section style={styles.categorySection}>
            <button
              style={styles.categoryHeader}
              onClick={() => setStuntsExpanded((v) => !v)}
              aria-expanded={stuntsExpanded}
            >
              <span style={styles.categoryChevron}>{stuntsExpanded ? "▾" : "▸"}</span>
              <span style={styles.categoryLabel}>Stunts &amp; bloodlines</span>
              <span style={styles.categorySpentTag}>{stuntSpent} xp</span>
            </button>

            {stuntsExpanded && (
              <div style={styles.skillList}>
                {sheetStunts.length === 0 && <p style={styles.jutsuNote}>No stunts or bloodlines yet.</p>}
                {sheetStunts.map((entry, index) => {
                  const def = stuntById.get(entry.stuntId);
                  const reqs = def ? stuntStatus.get(def.id) ?? [] : [];
                  const unmet = reqs.some((r) => r.met === false);
                  return (
                    <div key={`${entry.stuntId}-${index}`} style={styles.stuntRow}>
                      <div style={styles.skillNameBlock}>
                        <span style={styles.skillName}>
                          {def?.name ?? entry.name}
                          {def && isBloodline(def) && <span style={styles.stuntKind}>bloodline</span>}
                          {unmet && <span style={styles.stuntUnmet} title="Requirements not met">requirements unmet</span>}
                        </span>
                        <span style={styles.skillDescription}>
                          {def ? def.description ?? def.category : "No longer in the stunt registry (kept as saved)"}
                        </span>
                        {def?.effect.bonuses?.map((g, i) => (
                          <span key={i} style={{ ...styles.skillDescription, color: unmet ? "#7A786E" : "#B08D57" }}>
                            {describeBonusGroup(g)}{unmet ? " — inactive until requirements are met" : ""}
                          </span>
                        ))}
                        <RequirementList reqs={reqs} />
                      </div>
                      <input
                        style={styles.stuntNote}
                        placeholder="Note (element, primary skill…)"
                        value={entry.note ?? ""}
                        onChange={(e) => setStuntNote(index, e.target.value)}
                      />
                      <span style={{ ...styles.costValue, textAlign: "right" }}>
                        {entry.xpCost} xp
                        {def && def.xpCost !== entry.xpCost && (
                          <span title={`Registry cost is now ${def.xpCost} xp`}> *</span>
                        )}
                      </span>
                      <button
                        style={styles.removeButton}
                        onClick={() => removeStunt(index)}
                        aria-label={`Remove ${entry.name}`}
                        title="Remove"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
                <div style={styles.addJutsuRow}>
                  <select style={styles.jutsuSelect} value={stuntToAdd} onChange={(e) => setStuntToAdd(e.target.value)}>
                    <option value="">
                      {stuntRegistry.length === 0 ? "No stunts in the registry yet" : "Choose a stunt or bloodline…"}
                    </option>
                    {[
                      { label: "Bloodlines", items: stuntRegistry.filter(isBloodline) },
                      ...STUNT_CATEGORIES.filter((c) => c !== "Bloodline").map((c) => ({
                        label: c,
                        items: stuntRegistry.filter((x) => !isBloodline(x) && x.category === c),
                      })),
                      {
                        label: "Other categories",
                        items: stuntRegistry.filter(
                          (x) => !isBloodline(x) && !(STUNT_CATEGORIES as readonly string[]).includes(x.category)
                        ),
                      },
                    ]
                      .filter((g) => g.items.length > 0)
                      .map((g) => (
                        <optgroup key={g.label} label={g.label}>
                          {g.items
                            .filter((x) => x.tags.includes(STUNT_TAG.repeatable) || !sheetStunts.some((e) => e.stuntId === x.id))
                            .map((x) => {
                              const met = checkRequirements(x, requirementSheet, stuntNameOf).every((r) => r.met !== false);
                              return (
                                <option key={x.id} value={x.id}>
                                  {x.name} — {x.xpCost} xp{met ? "" : " (requirements unmet)"}
                                </option>
                              );
                            })}
                        </optgroup>
                      ))}
                  </select>
                  <button
                    style={{ ...styles.addButton, ...(stuntToAdd ? {} : styles.submitButtonDisabled) }}
                    onClick={addStunt}
                    disabled={!stuntToAdd}
                  >
                    Add stunt
                  </button>
                </div>
              </div>
            )}
          </section>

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
                    const meta = jutsuMeta.get(id);
                    const action = meta?.isAction ?? false;
                    // Stunt actions: level = rank of their level skill, read-only
                    const shown = activeJutsuLevels[id] ?? level;
                    const locked = !!meta?.levelSkill;
                    const cost = jutsuCostById[id] ?? 0;
                    const halved = !action && cost !== cumulativeCost(shown, 1);
                    const reqs = jutsuReqStatus.get(id) ?? [];
                    const jBonus = jutsuBonusOf(id, shown);
                    return (
                      <LevelRow
                        key={id}
                        name={jutsu?.name ?? `Jutsu #${id}`}
                        description={<>
                          {jutsu ? `${jutsu.element} · ${jutsu.type}` : "Not in the jutsu registry"}
                          {action && " · stunt action"}
                          {locked && ` · level = ${meta?.levelSkill}`}
                        </>}
                        reqs={reqs}
                        label={jutsu?.name ?? "Jutsu"}
                        level={shown} min={1} locked={locked}
                        onLevel={(v) => setJutsuLevel(id, v)}
                        bonus={jBonus}
                        cost={
                          <span
                            style={styles.costValue}
                            title={action ? "Stunt action: paid for by its stunt"
                              : halved ? "Half cost: below your strongest jutsu in this element" : undefined}
                          >
                            {cost} xp{halved ? " (½)" : action ? " (stunt)" : ""}
                          </span>
                        }
                        onRemove={() => removeJutsu(id)}
                      />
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
          </div>

          <div style={panel("inventory")}>
            <InventoryPanel
              registry={itemRegistry}
              registryLoaded={!itemsLoading && !itemsError}
              registryError={itemsError}
              skillRanks={skillRanks}
              value={inventory}
              onChange={setInventory}
              onRefresh={refreshItems}
            />
          </div>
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
            <span style={styles.ledgerNumber} title={`skills ${totalSpent} · jutsu ${jutsuSpent} · stunts ${stuntSpent}`}>{totalSpent + jutsuSpent + stuntSpent}</span>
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

          {stuntWarnings.length > 0 && (
            <div style={styles.warningBlock}>
              <p style={styles.warningHeading}>Stunt requirements</p>
              {stuntWarnings.map((v, i) => (
                <p key={i} style={styles.warningText}>{v}</p>
              ))}
            </div>
          )}

          {!isOverBudget && pyramidViolations.length === 0 && stuntWarnings.length === 0 && (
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
          freeJutsu={isActionJutsu}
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

/** A skill or jutsu requirement checklist: ✓ met, ✗ unmet, ? not checked ("other" text). */
function RequirementList({ reqs }: { reqs: RequirementStatus[] }) {
  if (reqs.length === 0) return null;
  return (
    <span style={styles.reqList}>
      {reqs.map((r, i) => (
        <span
          key={i}
          style={r.met === true ? styles.reqMet : r.met === false ? styles.reqUnmet : styles.reqUnknown}
          title={r.met === null ? "Not checked by the app" : undefined}
        >
          {r.met === true ? "✓" : r.met === false ? "✗" : "?"} {r.text}
        </span>
      ))}
    </span>
  );
}

/**
 * One skill or jutsu row on the sheet: name, description and requirements,
 * − level +, then the stunt bonus ("→ 43": the effective level rolled in
 * combat; AB unchanged), AB and XP, and a remove button when given.
 */
function LevelRow(p: {
  name: React.ReactNode; description: React.ReactNode; reqs: RequirementStatus[];
  /** Used in the buttons' accessible names. */
  label: string;
  level: number; min: number;
  /** Level can't be changed (civilian ninjutsu, stunt actions). */
  locked?: boolean;
  /** Greyed out (civilian ninjutsu). */
  dim?: boolean;
  onLevel: (v: number) => void;
  bonus: { stunt: string; value: number }[];
  cost: React.ReactNode;
  onRemove?: () => void;
}) {
  const { level, min, locked } = p;
  return (
    <div
      style={{
        ...styles.skillRow,
        ...(p.onRemove ? { gridTemplateColumns: "minmax(0, 1fr) 28px 56px 28px 120px 24px" } : {}),
        opacity: p.dim ? 0.45 : 1,
      }}
    >
      <div style={styles.skillNameBlock}>
        <span style={styles.skillName}>{p.name}</span>
        <span style={styles.skillDescription}>{p.description}</span>
        <RequirementList reqs={p.reqs} />
      </div>

      <button style={styles.stepperButton} onClick={() => p.onLevel(level - 1)}
        disabled={locked || level <= min} aria-label={`Decrease ${p.label}`}>
        −
      </button>
      <RankInput value={level} min={min} max={MAX_RANK} disabled={locked}
        label={`${p.label} level`} onChange={p.onLevel} />
      <button style={styles.stepperButton} onClick={() => p.onLevel(level + 1)}
        disabled={locked || level >= MAX_RANK} aria-label={`Increase ${p.label}`}>
        +
      </button>

      <div style={styles.skillReadout}>
        <BonusTag base={level} parts={p.bonus.map((b) => ({ name: b.stunt, value: b.value }))} label="stunts"
          note="Added to rolls; AB unchanged." style={styles.bonusValue} />
        <span style={styles.abValue}>AB +{aspectBonusForRank(level)}</span>
        {p.cost}
      </div>
      {p.onRemove && (
        <button style={styles.removeButton} onClick={p.onRemove} aria-label={`Remove ${p.label}`} title="Remove">
          ×
        </button>
      )}
    </div>
  );
}

/**
 * Type a skill / jutsu level directly. Keeps its own draft text so the box
 * can be cleared while typing; valid numbers apply as you type, and Enter /
 * leaving the box clamps to min…max (and restores the value if left empty).
 * A text box, not type="number": that would add a second pair of up/down
 * arrows next to − / +. The arrow keys still step the level.
 */
function RankInput({ value, min, max, disabled, label, onChange }: {
  value: number; min: number; max: number; disabled?: boolean; label: string;
  onChange: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== "") {
      const n = Math.round(Number(draft));
      if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n)));
    }
    setDraft(null);
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      value={draft ?? String(value)}
      disabled={disabled}
      aria-label={label}
      style={styles.rankInput}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isInteger(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        const step = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
        if (step === 0) return;
        e.preventDefault();
        setDraft(null);
        onChange(Math.max(min, Math.min(max, value + step)));
      }}
    />
  );
}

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
  tabBar: { display: "flex", flexWrap: "wrap", borderBottom: "1px solid #2A2A30" },
  tab: {
    fontFamily: "'Barlow Condensed', sans-serif", fontSize: "15px", letterSpacing: "0.03em",
    padding: "0.6rem 0.9rem", background: "transparent", color: "#8C8A7E", cursor: "pointer",
    border: "none", borderBottom: "2px solid transparent",
  },
  tabActive: { color: "#E8E3D3", borderBottom: "2px solid #B08D57" },
  tabPanel: { display: "flex", flexDirection: "column", gap: "0.75rem" },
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
    // minmax(0, …): a plain 1fr track can't shrink below its widest child,
    // and a <select> is as wide as its longest option (some stunt names are
    // very long), which pushed the page wider than the window.
    gridTemplateColumns: "minmax(0, 1fr) 280px",
    gap: "1.5rem",
    maxWidth: "980px",
    margin: "0 auto",
    alignItems: "start",
  },
  mainColumn: {
    minWidth: 0,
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
    gridTemplateColumns: "minmax(0, 1fr) 28px 56px 28px 120px",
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
  rankInput: {
    width: "100%",
    boxSizing: "border-box",
    fontSize: "16px",
    fontFamily: "'IBM Plex Mono', monospace",
    color: "#E8E3D3",
    background: "#15151A",
    border: "1px solid #3A3A40",
    borderRadius: "3px",
    padding: "3px 4px",
    textAlign: "center",
  },
  abValue: {
    fontSize: "11px",
    color: "#5C7A6E",
  },
  costValue: {
    fontSize: "11px",
    color: "#7A786E",
  },
  bonusValue: {
    fontSize: "11px",
    color: "#B08D57",
    cursor: "help",
    whiteSpace: "nowrap",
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
    minWidth: 0, // shrink below the longest option's width
    width: "100%",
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
  stuntRow: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) minmax(120px, 190px) 70px 24px",
    alignItems: "center",
    gap: "0.75rem",
    padding: "0.6rem 1rem",
    borderTop: "1px solid #232328",
  },
  stuntKind: {
    fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px", color: "#9D8BC4",
    border: "1px solid #3A3350", borderRadius: "3px", padding: "1px 4px",
  },
  stuntUnmet: {
    fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px", color: "#A8332B",
    border: "1px solid #5A2420", borderRadius: "3px", padding: "1px 4px",
  },
  reqList: { display: "flex", flexWrap: "wrap", overflowWrap: "anywhere", gap: "0.2rem 0.6rem", marginTop: "3px" },
  reqMet: { fontSize: "11px", color: "#5C7A6E", fontFamily: "'IBM Plex Mono', monospace" },
  reqUnmet: { fontSize: "11px", color: "#A8332B", fontFamily: "'IBM Plex Mono', monospace" },
  reqUnknown: { fontSize: "11px", color: "#7A786E", fontFamily: "'IBM Plex Mono', monospace" },
  stuntNote: {
    minWidth: 0,
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontSize: "12px", padding: "4px 6px",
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
