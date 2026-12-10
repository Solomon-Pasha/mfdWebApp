// ---------------------------------------------------------------------------
// JutsuCreator.tsx
// Full jutsu spec-sheet builder. Features are modelled as structured rows
// matching the stat-block format from the PLAYERS - Known Jutsu doc:
//   Type, Element, Effect, Duration, Durability, Range, Casting Speed,
//   AOE, Weapons, Advantages, Disadvantages.
// Effect range: 1…N×AB (any multiplier, rounding, +N, cap, from 0, or the AB
// of another skill), a fixed Effect, or custom text. Range, AOE, Durability,
// Weapons and any advantage / disadvantage can scale with Effect: a value
// and a strain per level (PerLevelFields); combat reads the values.
// Durability is the one source for the toughness of whatever the jutsu
// makes (constructs included): fixed boxes, a per-Effect table, or a
// formula (k×Effect, level÷k, k×AB, flat) that combat evaluates per cast.
// Formula strain comes from the durability table — per Effect level for
// k×Effect, at a chosen jutsu level for level / AB ones. Older sheets that
// set a construct durability in the combat effects get it moved here.
// Combat effects (buffs / debuffs, power-up aspect, armor, initiative) are
// edited in JutsuEffectsEditor and saved as features.effects.
// Strain and CP are auto-calculated per effect level from the rules.
// The features object is stored as JSON in JutsuEntity.FeaturesJson.
// Requirements (PrerequisitesEditor) go to PrerequisitesJson. Stunt actions
// (tag stunt:Action, e.g. Kamui: Space Stretch) require their stunt and set
// features.levelSkill: the jutsu's level is the character's rank in that
// skill, and it costs no XP.
// ---------------------------------------------------------------------------

import { useEffect, useState, useMemo } from "react";
import { JUTSU_TAGS } from "../../../shared/tags";
import TagSelector from "../../../shared/TagSelector";
import PrerequisitesEditor, { cleanPrerequisites } from "../../stunts/components/PrerequisitesEditor";
import { EMPTY_PREREQUISITES, parsePrerequisites, type StuntPrerequisites } from "../../stunts/lib/stunts";
import { useSkills } from "../../skills/lib/useSkills";
import JutsuEffectsEditor, { EMPTY_EFFECTS, hasEffects, normaliseEffects, FormulaInput, SkillList } from "./JutsuEffectsEditor";
import type { CombatEffectsSpec, EffectFormula } from "../../combat/lib/types";
import { describeFormula, evalFormula } from "../../combat/lib/abilities";
import {
  DURATION_OPTIONS, CAST_SPEED_OPTIONS, RANGE_OPTIONS, AOE_OPTIONS,
  ADV_PRESETS, CUSTOM_PRESET, presetFor, presetStrainPerLevel, type AdvParams,
  rangeStrain, durabilityStrain, weaponsStrain,
  aoeNTargetsStrain, defaultRangeForType,
  calculateTotals, parseStrainList, formatStrainList,
  effectLevelsFor, effectStrainAtLevel, maxEffectAtLevel, levelsForMaxLevel, MAX_SKILL_LEVEL,
  type JutsuFeatures, type JutsuRow, type EffectRangeType, type TimeLadderStep,
} from "../lib/jutsuCalc";

const ELEMENTS = [
  { value: "None", label: "Non-elemental" },
  { value: "Fire", label: "Fire" },
  { value: "Water", label: "Water" },
  { value: "Earth", label: "Earth" },
  { value: "Wind", label: "Wind" },
  { value: "Lightning", label: "Lightning" },
];

const TYPES = [
  { value: "Attack", label: "Attack" },
  { value: "Block", label: "Block" },
  { value: "Sprint", label: "Sprint" },
  { value: "Maneuver", label: "Maneuver" },
  { value: "Utility", label: "Utility" },
  { value: "Buff", label: "Buff" },
];

interface JutsuCreatorProps {
  apiBaseUrl?: string;
  onCreated?: (jutsuName: string) => void;
  onSaved?: (jutsuName: string) => void;
  jutsuId?: number;
  creatorId?: string;
}

interface AdvDisRow {
  id: number;
  type: "advantage" | "disadvantage";
  /** ADV_PRESETS key, or CUSTOM_PRESET. */
  preset: string;
  /** Skill Bonus / Penalty: skills, amount, who. */
  params?: AdvParams;
  strain: number;
  customLabel: string;
  /** Strain per Effect level instead of one figure. */
  scales: boolean;
  perLevel: number[];
}

/** Values and strains per Effect level for a row that scales (A1). */
interface LevelData { values: string[]; strains: number[]; }
const EMPTY_LEVELS: LevelData = { values: [], strains: [] };

/** Starting params for a Skill Bonus / Penalty preset row: +AB to nothing yet. */
function defaultParams(): AdvParams {
  return { skills: [], formula: { kind: "ab", k: 1, round: "up" }, who: "target" };
}

/** Pads / trims a list to n entries, repeating the last one. */
function fit<T>(arr: T[], n: number, fill: T): T[] {
  const out = arr.slice(0, n);
  while (out.length < n) out.push(out.length ? out[out.length - 1] : fill);
  return out;
}

const num = (v: string) => { const n = parseInt(v); return Number.isFinite(n) ? n : 0; };

interface JutsuRef { id: number; name: string; element: string; }

let nextId = 1;
function uid() { return nextId++; }

export default function JutsuCreator({
  apiBaseUrl = "/api", onCreated, onSaved, jutsuId, creatorId,
}: JutsuCreatorProps) {
  const isEditMode = jutsuId !== undefined;

  // Identity fields
  const [name, setName] = useState("");
  const [element, setElement] = useState("None");
  const [type, setType] = useState("Attack");
  const [description, setDescription] = useState("");
  const [basedOnId, setBasedOnId] = useState("");
  const [existingJutsu, setExistingJutsu] = useState<JutsuRef[]>([]);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [prereqs, setPrereqs] = useState<StuntPrerequisites>(EMPTY_PREREQUISITES);
  const [levelSkill, setLevelSkill] = useState("");

  // Effect spec
  const [effectRangeType, setEffectRangeType] = useState<EffectRangeType>("ab_times");
  const [effectMultiplier, setEffectMultiplier] = useState(1);
  const [effectCustomFormula, setEffectCustomFormula] = useState("");
  const [effectRounding, setEffectRounding] = useState<"up" | "down">("down");
  const [effectPlus, setEffectPlus] = useState(0);
  const [effectMin, setEffectMin] = useState(1);
  const [effectCap, setEffectCap] = useState("");
  const [effectFixed, setEffectFixed] = useState(1);
  const [effectAbSkill, setEffectAbSkill] = useState("");
  /** Levels tabulated for AB-based sheets (the caster's AB isn't known here). */
  const [levelCount, setLevelCount] = useState(5);
  // Rows that scale with Effect (A1)
  const [rangeLevels, setRangeLevels] = useState<LevelData>(EMPTY_LEVELS);
  const [aoeLevels, setAoeLevels] = useState<LevelData>(EMPTY_LEVELS);
  const [durabilityScales, setDurabilityScales] = useState(false);
  const [durabilityLevels, setDurabilityLevels] = useState<LevelData>(EMPTY_LEVELS);
  const [weaponsScales, setWeaponsScales] = useState(false);
  const [weaponsLevels, setWeaponsLevels] = useState<LevelData>(EMPTY_LEVELS);
  // Toggle to show/hide the manual per-level strain entry
  const [showManualStrain, setShowManualStrain] = useState(false);
  const [effectStrainRaw, setEffectStrainRaw] = useState("10, 30, 60, 100, 150");
  const [effectStrainError, setEffectStrainError] = useState<string | null>(null);
  const [durationStep, setDurationStep] = useState<TimeLadderStep>("AnInstant");
  const [durabilityBoxes, setDurabilityBoxes] = useState(0);
  /** Durability in formula mode (null = fixed / table). */
  const [durabilityFormula, setDurabilityFormula] = useState<EffectFormula | null>(null);
  /** Level / AB formulas: the jutsu level the strain is priced at. */
  const [durabilityPricedAt, setDurabilityPricedAt] = useState(20);
  const [hasRange, setHasRange] = useState(true);
  // Attack default: zone 0 (+40). Sprint/Block/Maneuver default: personal -2 (0).
  const [rangeZones, setRangeZones] = useState<number>(0);
  const [rangeScalesWithEffect, setRangeScalesWithEffect] = useState(false);
  const [rangeCustomStrain, setRangeCustomStrain] = useState("");
  const [castSpeedStep, setCastSpeedStep] = useState<TimeLadderStep>("Seconds");
  // AOE mode uses sentinel values from AOE_OPTIONS.strain
  const [aoeMode, setAoeMode] = useState<number>(0); // 0=single, 20=melee, 40=zone, -1=scaling, -2=N targets, -3=custom (AOE_OPTIONS.strain)
  const [aoeNTargets, setAoeNTargets] = useState(2);
  const [aoeCustomStrain, setAoeCustomStrain] = useState("");
  const [aoeCustomLabel, setAoeCustomLabel] = useState("");
  const [weaponsN, setWeaponsN] = useState(0);
  const [hasWeapons, setHasWeapons] = useState(false);
  const [advDisRows, setAdvDisRows] = useState<AdvDisRow[]>([]);

  // What casting it does on the combat board
  const [effects, setEffects] = useState<CombatEffectsSpec>(EMPTY_EFFECTS);
  const [showEffects, setShowEffects] = useState(false);
  const { skills: skillDefs } = useSkills(apiBaseUrl);

  // UI state
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(isEditMode);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successName, setSuccessName] = useState<string | null>(null);

  // Fetch jutsu list for "based on" picker
  useEffect(() => {
    fetch(`${apiBaseUrl}/jutsu`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((d: JutsuRef[]) => setExistingJutsu(d))
      .catch(() => {});
  }, [apiBaseUrl]);

  // Fills the form from a saved jutsu. Used to load the jutsu being edited
  // and to inherit everything from a "Based on" jutsu (withName = false keeps
  // the name the user typed). Restores every spec row the form can express.
  function applyJutsu(j: any, withName: boolean) {
    if (withName) setName(j.name ?? "");
    setElement(j.element ?? "None");
    setType(j.type ?? "Attack");
    setDescription(j.description ?? "");
    try {
      const parsedTags = JSON.parse(j.tagsJson ?? "[]");
      setTags(Array.isArray(parsedTags) ? parsedTags : []);
    } catch { setTags([]); }
    if (withName) setPrereqs(parsePrerequisites(j.prerequisitesJson));

    let f: JutsuFeatures | null = null;
    if (j.featuresJson && j.featuresJson !== "{}") {
      try { f = JSON.parse(j.featuresJson); } catch { f = null; }
    }
    if (!f) return;
    setNotes(f.notes ?? "");
    setLevelSkill(f.levelSkill ?? "");

    const fx = normaliseEffects(f.effects, f.buff);
    setEffects(fx);
    setShowEffects(hasEffects(fx));

    // Effect spec. Legacy range types map onto the two-option model:
    // "ab"/"zero_to_ab" → 1×AB, "ab_half" → ½×AB, "fixed" → custom text.
    const storedStrain = f.effectSpec?.strainPerLevel ?? f.effectStrainPerLevel;
    if (f.effectSpec) {
      const legacyType = f.effectSpec.rangeType as string;
      if (legacyType === "ab" || legacyType === "zero_to_ab") {
        setEffectRangeType("ab_times"); setEffectMultiplier(1);
      } else if (legacyType === "ab_half") {
        setEffectRangeType("ab_times"); setEffectMultiplier(0.5);
      } else if (legacyType === "fixed") {
        setEffectRangeType("custom"); setEffectCustomFormula(f.effectSpec.formula ?? "Fixed effect");
      } else {
        setEffectRangeType(f.effectSpec.rangeType as EffectRangeType);
        setEffectMultiplier(f.effectSpec.multiplier ?? 1);
        setEffectCustomFormula(f.effectSpec.formula ?? "");
      }
      setEffectRounding(f.effectSpec.rounding === "up" ? "up" : "down");
      setEffectPlus(f.effectSpec.plus ?? 0);
      setEffectMin(f.effectSpec.min === 0 ? 0 : 1);
      setEffectCap(f.effectSpec.cap ? String(f.effectSpec.cap) : "");
      setEffectFixed(f.effectSpec.fixed ?? 1);
      setEffectAbSkill(f.effectSpec.abSkill ?? "");
    }
    if (storedStrain?.length) setLevelCount(Math.max(1, storedStrain.length));
    if (storedStrain?.length) {
      setEffectStrainRaw(formatStrainList(storedStrain));
      // Only open manual entry when the strain isn't the standard ladder.
      const lv = effectLevelsFor({
        rangeType: (f.effectSpec?.rangeType ?? "ab_times") as EffectRangeType,
        min: f.effectSpec?.min, fixed: f.effectSpec?.fixed, cap: null,
      }, storedStrain.length);
      setShowManualStrain(storedStrain.some((v, i) => v !== effectStrainAtLevel(lv[i] ?? 0)));
    } else {
      setShowManualStrain(false);
    }

    // Rows. Anything absent falls back to the "none" setting so inheriting
    // never leaves stale values from the previous form state.
    const rows = f.rows ?? [];
    const find = (key: string) => rows.find(r => r.key === key);

    const dur = find("Duration");
    setDurationStep(DURATION_OPTIONS.find(o => o.label === dur?.value)?.step ?? "AnInstant");

    const levelsOf = (r: JutsuRow | undefined, fromStrain?: (s: number) => string): LevelData => ({
      strains: r?.strainPerLevel ?? [],
      values: r?.valuePerLevel?.map(String) ?? (fromStrain ? (r?.strainPerLevel ?? []).map(fromStrain) : []),
    });

    const durab = find("Durability");
    // Older sheets kept a construct's durability in the combat effects;
    // move it onto the Durability row (it's stripped from effects on save)
    const legacyDur = (!durab || durab.value === "n/a") ? fx.construct?.durability ?? null : null;
    setDurabilityFormula(durab?.formula ?? legacyDur);
    setDurabilityPricedAt(durab?.pricedAtLevel ?? 20);
    setDurabilityScales(!durab?.formula && !!durab?.strainPerLevel);
    setDurabilityLevels(levelsOf(durab));
    setDurabilityBoxes(parseInt(durab?.value ?? "") || 0);

    const range = find("Range");
    setHasRange(!!range);
    setRangeScalesWithEffect(!!range?.strainPerLevel);
    // Older sheets stored only strain per level, at (zones + 2) × 20
    setRangeLevels(levelsOf(range, s => String(Math.round(s / 20) - 2)));
    if (range && !range.strainPerLevel) {
      if (range.value === "Custom") {
        setRangeZones(-100); setRangeCustomStrain(String(range.strain ?? 0));
      } else {
        setRangeZones(RANGE_OPTIONS.find(r => r.label === range.value)?.zones ?? defaultRangeForType(j.type ?? "Attack"));
      }
    }

    const cs = find("Casting Speed");
    setCastSpeedStep(CAST_SPEED_OPTIONS.find(o => o.label === cs?.value)?.step ?? "Seconds");

    const aoe = find("AOE");
    const nTargets = aoe?.value?.match(/^(\d+) specific targets$/);
    const presetAoe = AOE_OPTIONS.find(o => o.strain >= 0 && o.label === aoe?.value);
    setAoeCustomLabel(""); setAoeCustomStrain("");
    if (!aoe) setAoeMode(0);
    else if (aoe.strainPerLevel) {
      setAoeMode(-1); setAoeCustomLabel(aoe.value === "Scales with Effect" ? "" : aoe.value ?? "");
      setAoeLevels(levelsOf(aoe));
    }
    else if (nTargets) { setAoeMode(-2); setAoeNTargets(parseInt(nTargets[1])); }
    else if (presetAoe) setAoeMode(presetAoe.strain);
    else { setAoeMode(-3); setAoeCustomLabel(aoe.value ?? ""); setAoeCustomStrain(String(aoe.strain ?? 0)); }

    const wRow = find("Weapons");
    const weapons = parseInt(wRow?.value?.replace("Weapons:", "") ?? "") || 0;
    setWeaponsScales(!!wRow?.strainPerLevel);
    setWeaponsLevels(levelsOf(wRow));
    setHasWeapons(weapons > 0 || !!wRow?.strainPerLevel); setWeaponsN(Math.max(1, weapons));

    const adRows: AdvDisRow[] = [];
    for (const row of rows) {
      if (row.key !== "Advantage" && row.key !== "Disadvantage") continue;
      const isAdv = row.key === "Advantage";
      const label = row.label ?? "";
      const type = isAdv ? "advantage" : "disadvantage";
      // Saved preset key, else a preset with the same label (older sheets)
      const preset = presetFor(row.preset)
        ?? ADV_PRESETS.find(a => a.type === type && a.label.toLowerCase() === label.toLowerCase());
      adRows.push({
        id: uid(),
        type,
        preset: preset?.key ?? CUSTOM_PRESET,
        params: preset?.params ? (row.params ?? defaultParams()) : undefined,
        strain: row.strain ?? preset?.strain ?? 0,
        customLabel: preset ? "" : label,
        scales: !preset && !!row.strainPerLevel,
        perLevel: row.strainPerLevel ?? [],
      });
    }
    setAdvDisRows(adRows);
  }

  // Load existing jutsu in edit mode
  useEffect(() => {
    if (!jutsuId) return;
    let cancelled = false;
    setLoading(true);
    fetch(`${apiBaseUrl}/jutsu/${jutsuId}`)
      .then(async r => {
        if (!r.ok) throw new Error(`Server responded with ${r.status}`);
        return r.json();
      })
      .then(j => {
        if (cancelled) return;
        applyJutsu(j, true);
        setBasedOnId(j.basedOnJutsuId ? String(j.basedOnJutsuId) : "");
        setLoading(false);
      })
      .catch(err => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load jutsu.");
        setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applyJutsu only calls setters
  }, [jutsuId, apiBaseUrl]);

  // Picking "Based on" copies that jutsu's whole spec (everything but the
  // name) into the form as a starting point. When editing, ask first since
  // it overwrites the current spec.
  async function inheritFrom(id: string) {
    if (!id) { setBasedOnId(""); return; }
    if (isEditMode && !window.confirm("Replace this jutsu's spec with the base jutsu's?")) {
      setBasedOnId(id);
      return;
    }
    setError(null);
    try {
      const r = await fetch(`${apiBaseUrl}/jutsu/${id}`);
      if (!r.ok) throw new Error(`Couldn't load the base jutsu (${r.status}).`);
      applyJutsu(await r.json(), false);
      setBasedOnId(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load the base jutsu.");
    }
  }

  // Auto-clear success
  useEffect(() => {
    if (!successName) return;
    const t = setTimeout(() => setSuccessName(null), 3000);
    return () => clearTimeout(t);
  }, [successName]);

  // Derive the human-readable Effect formula string from the range type
  const effectFormula = useMemo(() => {
    if (effectRangeType === "fixed") return `${effectFixed} (fixed)`;
    if (effectRangeType === "ab_times") {
      const ab = effectAbSkill ? `${effectAbSkill} AB` : "AB";
      const m = effectMultiplier === 1 ? ab
        : effectMultiplier === 0.5 ? `½${ab}`
        : Math.abs(effectMultiplier - 1 / 3) < 0.01 ? `${ab}/3`
        : `${effectMultiplier}×${ab}`;
      const round = effectMultiplier !== 1 ? ` (round ${effectRounding})` : "";
      const plus = effectPlus ? `${effectPlus > 0 ? "+" : ""}${effectPlus}` : "";
      const cap = parseInt(effectCap) > 0 ? `, max ${parseInt(effectCap)}` : "";
      return `${effectMin} to ${m}${plus}${round}${cap}`;
    }
    return effectCustomFormula || "Custom";
  }, [effectRangeType, effectMultiplier, effectCustomFormula, effectFixed, effectAbSkill, effectRounding, effectPlus, effectCap, effectMin]);

  // Level 120 (MAX_SKILL_LEVEL) is the highest a caster can be: how far this
  // sheet's Effect range reaches there, and so how many levels may be costed
  const effectShape = {
    rangeType: effectRangeType, multiplier: effectMultiplier, rounding: effectRounding, plus: effectPlus,
    min: effectMin, cap: parseInt(effectCap) > 0 ? parseInt(effectCap) : null, fixed: effectFixed,
  };
  const effectAtMaxLevel = maxEffectAtLevel(effectShape, MAX_SKILL_LEVEL);
  const levelsAtMax = levelsForMaxLevel(effectShape);
  const levelLimit = Math.max(20, levelsAtMax);

  // The Effects tabulated on this sheet (index i of every per-level list)
  const levelNums = useMemo(() => effectLevelsFor({
    rangeType: effectRangeType, min: effectMin, fixed: effectFixed,
    cap: parseInt(effectCap) > 0 ? parseInt(effectCap) : null,
  }, effectRangeType === "custom" ? (parseStrainList(effectStrainRaw)?.length || levelCount) : levelCount),
  [effectRangeType, effectMin, effectFixed, effectCap, levelCount, effectStrainRaw]);

  // Parsed effect strain list
  const parsedEffectStrain = useMemo(() => {
    const parsed = parseStrainList(effectStrainRaw);
    if (parsed === null) {
      setEffectStrainError("Must be comma-separated integers, e.g. 10, 30, 60, 100");
      return null;
    }
    setEffectStrainError(null);
    return parsed;
  }, [effectStrainRaw]);

  const effectLevels = levelNums.length;
  const fitLevels = (d: LevelData, value: string, strain: number): LevelData => ({
    values: fit(d.values, effectLevels, value), strains: fit(d.strains, effectLevels, strain),
  });

  // ---- Build features object and calculate totals ----
  const features = useMemo((): JutsuFeatures => {
    const rows: JutsuRow[] = [];

    // Duration
    const dOpt = DURATION_OPTIONS.find(o => o.step === durationStep) ?? DURATION_OPTIONS[0];
    rows.push({ key: "Duration", value: dOpt.label, strain: dOpt.strain });

    // Durability
    if (durabilityFormula) {
      const f = durabilityFormula;
      const desc = `Formula: ${describeFormula(f)}`;
      const at = (effect: number, level: number) => Math.max(1, evalFormula(f, effect, level));
      if (f.kind === "effect") {
        const values = levelNums.map(e => at(e, 0));
        rows.push({ key: "Durability", value: desc, formula: f, valuePerLevel: values, strainPerLevel: values.map(durabilityStrain) });
      } else if (f.kind === "level" || f.kind === "ab") {
        const v = at(0, durabilityPricedAt);
        rows.push({ key: "Durability", value: desc, formula: f, pricedAtLevel: durabilityPricedAt, strain: durabilityStrain(v) });
      } else {
        const v = at(0, 0);
        rows.push({ key: "Durability", value: desc, formula: f, strain: durabilityStrain(v) });
      }
    } else if (durabilityScales) {
      const d = fitLevels(durabilityLevels, "1", durabilityStrain(1));
      rows.push({ key: "Durability", value: "Scales with Effect", valuePerLevel: d.values.map(num), strainPerLevel: d.strains });
    } else if (durabilityBoxes > 0) {
      rows.push({ key: "Durability", value: `${durabilityBoxes} boxes`, strain: durabilityStrain(durabilityBoxes) });
    } else {
      rows.push({ key: "Durability", value: "n/a", strain: 0 });
    }

    // Range
    if (hasRange) {
      if (rangeScalesWithEffect) {
        const d = fitLevels(rangeLevels, "1", rangeStrain(1));
        rows.push({ key: "Range", value: "Scales with Effect", valuePerLevel: d.values.map(num), strainPerLevel: d.strains });
      } else if (rangeZones === -100) {
        rows.push({ key: "Range", value: "Custom", strain: parseInt(rangeCustomStrain) || 0 });
      } else {
        rows.push({ key: "Range", value: RANGE_OPTIONS.find(r => r.zones === rangeZones)?.label ?? "Personal", strain: rangeStrain(rangeZones) });
      }
    }

    // Casting Speed
    const csOpt = CAST_SPEED_OPTIONS.find(o => o.step === castSpeedStep) ?? CAST_SPEED_OPTIONS[1];
    rows.push({ key: "Casting Speed", value: csOpt.label, strain: csOpt.strain });

    // AOE
    if (aoeMode === -1) {
      // Scales with effect: +20 per effect level
      const d = fitLevels(aoeLevels, "", 20);
      rows.push({ key: "AOE", value: aoeCustomLabel || "Scales with Effect", valuePerLevel: d.values, strainPerLevel: d.strains });
    } else if (aoeMode === -2) {
      // N specific targets: 20×N
      rows.push({ key: "AOE", value: `${aoeNTargets} specific targets`, strain: aoeNTargetsStrain(aoeNTargets) });
    } else if (aoeMode === -3) {
      rows.push({ key: "AOE", value: aoeCustomLabel, strain: parseInt(aoeCustomStrain) || 0 });
    } else {
      rows.push({ key: "AOE", value: AOE_OPTIONS.find(a => a.strain === aoeMode)?.label ?? "Single target", strain: aoeMode });
    }

    // Weapons
    if (hasWeapons && weaponsScales) {
      const d = fitLevels(weaponsLevels, "1", weaponsStrain(1));
      rows.push({ key: "Weapons", value: "Scales with Effect", valuePerLevel: d.values.map(num), strainPerLevel: d.strains });
    } else if (hasWeapons && weaponsN > 0) {
      rows.push({ key: "Weapons", value: `Weapons:${weaponsN}`, strain: weaponsStrain(weaponsN) });
    }

    // Advantages and disadvantages: presets carry their fixed cost and key
    // (the combat server applies the mechanic); custom rows are free-form
    const effectStrains = showManualStrain ? (parsedEffectStrain ?? []) : levelNums.map(effectStrainAtLevel);
    for (const row of advDisRows) {
      const key = row.type === "advantage" ? "Advantage" : "Disadvantage";
      const preset = presetFor(row.preset);
      if (preset) {
        const per = presetStrainPerLevel(preset, effectStrains);
        rows.push({
          key, label: preset.label, preset: preset.key,
          ...(per ? { strainPerLevel: per } : { strain: preset.strain }),
          ...(preset.params && row.params ? { params: row.params } : {}),
        });
        continue;
      }
      rows.push({
        key,
        label: row.customLabel,
        ...(row.scales
          ? { strainPerLevel: fit(row.perLevel, effectLevels, row.strain) }
          : { strain: row.strain }),
      });
    }

    return {
      rows,
      effectSpec: {
        rangeType: effectRangeType,
        multiplier: effectMultiplier,
        rounding: effectRounding,
        plus: effectPlus || undefined,
        min: effectMin,
        cap: parseInt(effectCap) > 0 ? parseInt(effectCap) : undefined,
        fixed: effectRangeType === "fixed" ? effectFixed : undefined,
        abSkill: effectAbSkill || undefined,
        formula: effectFormula,
        strainPerLevel: showManualStrain ? (parsedEffectStrain ?? []) : levelNums.map(effectStrainAtLevel),
      },
      notes: notes || undefined,
      levelSkill: levelSkill.trim() || undefined,
      // Construct durability lives on the Durability row now
      effects: hasEffects(effects)
        ? (effects.construct?.durability ? { ...effects, construct: { ...effects.construct, durability: null } } : effects)
        : undefined,
    };
  }, [
    durationStep,
    durabilityBoxes, hasRange, rangeZones, rangeScalesWithEffect, rangeCustomStrain,
    castSpeedStep,
    aoeMode, aoeNTargets, aoeCustomStrain, aoeCustomLabel,
    hasWeapons, weaponsN, advDisRows,
    effectRangeType, effectMultiplier, effectFormula, effectRounding, effectPlus, effectMin, effectCap,
    effectFixed, effectAbSkill, levelNums,
    parsedEffectStrain, effectLevels, showManualStrain, notes, levelSkill,
    durabilityScales, durabilityLevels, durabilityFormula, durabilityPricedAt, rangeLevels, aoeLevels, weaponsScales, weaponsLevels,
    effects,
  ]);

  const totals = useMemo(() => calculateTotals(features), [features]);

  function addAdvDis(type: "advantage" | "disadvantage") {
    setAdvDisRows(prev => [...prev, { id: uid(), type, preset: CUSTOM_PRESET, strain: 0, customLabel: "", scales: false, perLevel: [] }]);
  }

  function updateAdvDis(id: number, patch: Partial<AdvDisRow>) {
    setAdvDisRows(prev => prev.map(r => r.id === id ? { ...r, ...patch } : r));
  }

  function removeAdvDis(id: number) {
    setAdvDisRows(prev => prev.filter(r => r.id !== id));
  }



  async function handleSubmit() {
    setError(null);
    setSuccessName(null);
    if (!name.trim()) { setError("Jutsu name is required."); return; }
    if (effects.buffs.some(b => !b.element && b.skills.length === 0)) {
      setError("Each buff / debuff needs a skill, group or element."); return;
    }
    if (effects.powerUp && !effects.powerUp.aspect.trim()) {
      setError("Name the power-up aspect."); return;
    }

    // Build per-level arrays for the legacy fields
    const strainArr = totals.strain;
    const cpArr = totals.cp;

    const body: Record<string, unknown> = {
      name: name.trim(),
      element,
      type,
      description: description.trim() || null,
      strainPerLevelJson: JSON.stringify(strainArr),
      cpPerLevelJson: JSON.stringify(cpArr),
      featuresJson: JSON.stringify(features),
      tagsJson: JSON.stringify(tags),
      prerequisites: cleanPrerequisites(prereqs),
      basedOnJutsuId: basedOnId ? parseInt(basedOnId) : null,
    };

    if (!isEditMode) body.creatorId = creatorId ?? null;

    setSubmitting(true);
    try {
      const url = isEditMode ? `${apiBaseUrl}/jutsu/${jutsuId}` : `${apiBaseUrl}/jutsu`;
      const method = isEditMode ? "PUT" : "POST";
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const b = await response.json().catch(() => null);
        throw new Error(b?.message ?? `Server responded with ${response.status}`);
      }

      const saved = await response.json();
      setSuccessName(saved.name);
      if (isEditMode) {
        onSaved?.(saved.name);
      } else {
        setExistingJutsu(prev => [...prev, { id: saved.id, name: saved.name, element: saved.element }]);
        onCreated?.(saved.name);
        // Reset
        setName(""); setDescription(""); setElement("None"); setType("Attack");
        setBasedOnId(""); setNotes(""); setAdvDisRows([]); setTags([]);
        setDurationStep("AnInstant");
        setDurabilityBoxes(0); setRangeZones(0); setRangeScalesWithEffect(false);
        setCastSpeedStep("Seconds");
        setAoeMode(0); setAoeNTargets(2); setHasWeapons(false); setWeaponsN(0);
        setEffectRangeType("ab_times"); setEffectMultiplier(1); setEffectCustomFormula("");
        setEffectRounding("down"); setEffectPlus(0); setEffectMin(1); setEffectCap(""); setEffectFixed(1);
        setEffectAbSkill(""); setLevelCount(5);
        setRangeLevels(EMPTY_LEVELS); setAoeLevels(EMPTY_LEVELS);
        setDurabilityScales(false); setDurabilityLevels(EMPTY_LEVELS);
        setDurabilityFormula(null); setDurabilityPricedAt(20);
        setWeaponsScales(false); setWeaponsLevels(EMPTY_LEVELS);
        setEffectStrainRaw("10, 30, 60, 100, 150"); setShowManualStrain(false);
        setEffects(EMPTY_EFFECTS); setShowEffects(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div style={s.page}><p style={s.muted}>Loading jutsu…</p></div>;
  if (loadError) return <div style={s.page}><p style={s.error}>{loadError}</p></div>;

  return (
    <div style={s.page}>
      <header style={s.header}>
        <p style={s.eyebrow}>{isEditMode ? "Jutsu registry — editing" : "Jutsu registry — new entry"}</p>
        <h2 style={s.title}>{isEditMode ? "Edit jutsu" : "Add jutsu"}</h2>
      </header>

      {/* Identity section */}
      <section style={s.section}>
        <h3 style={s.sectionTitle}>Identity</h3>
        <div style={s.row2}>
          <div style={s.field}>
            <label style={s.label}>Name</label>
            <input style={s.input} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Water Dragon Bullet" />
          </div>
          <div style={s.field}>
            <label style={s.label}>Based on</label>
            <select style={s.select} value={basedOnId} onChange={e => inheritFrom(e.target.value)}>
              <option value="">— original —</option>
              {existingJutsu.filter(j => j.id !== jutsuId).map(j => <option key={j.id} value={j.id}>{j.name} ({j.element})</option>)}
            </select>
          </div>
        </div>
        <div style={s.row3}>
          <div style={s.field}>
            <label style={s.label}>Type</label>
            <select style={s.select} value={type} onChange={e => {
              setType(e.target.value);
              // Reset range to the correct default for this jutsu type
              setRangeZones(defaultRangeForType(e.target.value));
            }}>
              {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div style={s.field}>
            <label style={s.label}>Element</label>
            <select style={s.select} value={element} onChange={e => setElement(e.target.value)}>
              {ELEMENTS.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
            </select>
          </div>
        </div>

        {/* Effect range (A2) */}
        <div style={s.field}>
          <label style={s.label}>Effect range</label>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
            <select style={{ ...s.select, flex: "0 0 auto", width: "auto" }}
              value={effectRangeType}
              onChange={e => setEffectRangeType(e.target.value as EffectRangeType)}>
              <option value="ab_times">From 0/1 to N×AB</option>
              <option value="fixed">Fixed Effect</option>
              <option value="custom">Custom formula (text)</option>
            </select>
            {effectRangeType === "ab_times" && (
              <>
                <label style={s.inlineField}>from
                  <select style={{ ...s.select, width: "auto" }} value={effectMin} onChange={e => setEffectMin(parseInt(e.target.value))}>
                    <option value={1}>1</option>
                    <option value={0}>0</option>
                  </select>
                </label>
                <label style={s.inlineField}>N =
                  <input style={{ ...s.input, width: "70px" }} type="number" step="any" min="0.1"
                    value={effectMultiplier} onChange={e => setEffectMultiplier(parseFloat(e.target.value) || 1)} />
                </label>
                <label style={s.inlineField}>round
                  <select style={{ ...s.select, width: "auto" }} value={effectRounding}
                    onChange={e => setEffectRounding(e.target.value as "up" | "down")}>
                    <option value="down">down</option>
                    <option value="up">up</option>
                  </select>
                </label>
                <label style={s.inlineField}>+
                  <input style={{ ...s.input, width: "55px" }} type="number" value={effectPlus}
                    onChange={e => setEffectPlus(parseInt(e.target.value) || 0)} />
                </label>
                <label style={s.inlineField}>max
                  <input style={{ ...s.input, width: "55px" }} type="number" min={0} value={effectCap} placeholder="—"
                    onChange={e => setEffectCap(e.target.value)} />
                </label>
                <label style={s.inlineField}>AB of
                  <select style={{ ...s.select, width: "auto" }} value={effectAbSkill} onChange={e => setEffectAbSkill(e.target.value)}>
                    <option value="">this jutsu's level</option>
                    {skillDefs.map(sk => <option key={sk.name} value={sk.name}>{sk.name}</option>)}
                  </select>
                </label>
                <label style={s.inlineField} title={`How many Effect levels to cost out (the caster's AB isn't known here). Combat can't cast above the last costed Effect; at level ${MAX_SKILL_LEVEL} this sheet reaches Effect ${effectAtMaxLevel}.`}>
                  levels
                  <input style={{ ...s.input, width: "55px" }} type="number" min={1} max={levelLimit} value={levelCount}
                    onChange={e => setLevelCount(Math.min(levelLimit, Math.max(1, parseInt(e.target.value) || 1)))} />
                </label>
                {levelCount < levelsAtMax && (
                  <button type="button" style={s.inlineLink}
                    title={`A level-${MAX_SKILL_LEVEL} caster reaches Effect ${effectAtMaxLevel}; Effects above the costed levels can't be cast in combat`}
                    onClick={() => setLevelCount(levelsAtMax)}>
                    cost out to level {MAX_SKILL_LEVEL} (Effect {effectAtMaxLevel}, {levelsAtMax} levels)
                  </button>
                )}
              </>
            )}
            {effectRangeType === "fixed" && (
              <label style={s.inlineField}>Effect
                <input style={{ ...s.input, width: "60px" }} type="number" min={0} value={effectFixed}
                  onChange={e => setEffectFixed(Math.max(0, parseInt(e.target.value) || 0))} />
              </label>
            )}
            {effectRangeType === "custom" && (
              <input style={{ ...s.input, flex: 1 }} value={effectCustomFormula}
                onChange={e => setEffectCustomFormula(e.target.value)}
                placeholder="e.g. Effect = number of clones" />
            )}
            <span style={{ ...s.strainTag, background: "transparent", border: "none", color: "#8C8A7E", fontSize: "12px" }}>
              → {effectFormula}
            </span>
          </div>
        </div>

        {/* Per-level strain — hidden behind a toggle */}
        <div style={s.field}>
          <label style={s.checkLabel}>
            <input type="checkbox" checked={showManualStrain}
              onChange={e => setShowManualStrain(e.target.checked)} />
            <span style={{ color: "#E8E3D3", fontSize: "12px" }}>
              Override strain per effect level
            </span>
            {!showManualStrain && (
              <span style={{ color: "#5C5A50", fontSize: "11px", marginLeft: "0.25rem" }}>
                (default: {levelNums.map(effectStrainAtLevel).join(", ")})
              </span>
            )}
          </label>
          {showManualStrain && (
            <>
              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", marginTop: "0.4rem" }}>
                <input
                  style={{ ...s.input, flex: 1, borderColor: effectStrainError ? "#A8332B" : "#3A3A40" }}
                  value={effectStrainRaw}
                  onChange={e => setEffectStrainRaw(e.target.value)}
                  placeholder="10, 30, 60, 100, 150"
                />
                <button style={{ ...s.addAdvBtn, whiteSpace: "nowrap" }}
                  onClick={() => setEffectStrainRaw(levelNums.map(effectStrainAtLevel).join(", "))}>
                  Reset to standard
                </button>
              </div>
              {effectStrainError && (
                <p style={{ color: "#D4564E", fontSize: "11px", margin: "2px 0 0" }}>{effectStrainError}</p>
              )}
              {parsedEffectStrain && parsedEffectStrain.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "3px", marginTop: "4px" }}>
                  {parsedEffectStrain.map((v, i) => (
                    <span key={i} style={s.strainTag}>
                      E{(levelNums[0] ?? 1) + i}: {v > 0 ? "+" : ""}{v}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* Combat effects (B, C, D) */}
      <section style={s.section}>
        <div style={s.sectionHeader}>
          <h3 style={s.sectionTitle}>Combat effects</h3>
          {!showEffects && !hasEffects(effects) && (
            <button style={s.addAdvBtn} onClick={() => setShowEffects(true)}>+ Add cast effects</button>
          )}
        </div>
        {showEffects || hasEffects(effects) || type === "Buff" ? (
          <JutsuEffectsEditor value={effects} onChange={setEffects} skillNames={skillDefs.map(sk => sk.name)} />
        ) : (
          <p style={s.muted}>
            None — the jutsu is rolled (attack, block, maneuver…). Add effects for buffs, debuffs,
            power-up aspects, armor or initiative.
          </p>
        )}
      </section>

      {/* Stat-sheet rows */}
      <section style={s.section}>
        <h3 style={s.sectionTitle}>Spec sheet</h3>

        {/* Duration */}
        <div style={s.specRow}>
          <span style={s.specKey}>Duration</span>
          <select style={s.specSelect} value={durationStep} onChange={e => setDurationStep(e.target.value as TimeLadderStep)}>
            {DURATION_OPTIONS.map(o => <option key={o.step} value={o.step}>{o.label} (+{o.strain} / {o.turns < 1 ? "<1 turn" : `${o.turns} turn${o.turns === 1 ? "" : "s"}`})</option>)}
          </select>
          <span style={s.strainTag}>{DURATION_OPTIONS.find(o => o.step === durationStep)?.strain ?? 0}</span>
        </div>

        {/* Durability */}
        <div style={s.specRow}>
          <span style={s.specKey}>Durability</span>
          <select style={s.specSelect}
            value={durabilityFormula ? "formula" : durabilityScales ? "table" : "fixed"}
            title="How tough the object the jutsu makes is: TN 10 × D to damage, D stress boxes. Barriers and persistent jutsu use this."
            onChange={e => {
              const mode = e.target.value;
              setDurabilityScales(mode === "table");
              setDurabilityFormula(mode === "formula" ? (durabilityFormula ?? { kind: "effect", k: 1, round: "up" }) : null);
            }}>
            <option value="fixed">fixed</option>
            <option value="table">scales with Effect (table)</option>
            <option value="formula">formula</option>
          </select>
          {!durabilityScales && !durabilityFormula && (
            <select style={s.specSelect} value={durabilityBoxes} onChange={e => setDurabilityBoxes(parseInt(e.target.value))}>
              <option value={0}>n/a (0)</option>
              {[1,2,3,4,5,6,7].map(n => <option key={n} value={n}>{n} boxes (+{durabilityStrain(n)})</option>)}
            </select>
          )}
          <span style={s.strainTag}>
            {durabilityFormula
              ? (features.rows.find(r => r.key === "Durability")?.strainPerLevel ? "per level" : features.rows.find(r => r.key === "Durability")?.strain ?? 0)
              : durabilityScales ? "per level" : durabilityStrain(durabilityBoxes)}
          </span>
        </div>
        {durabilityFormula && (
          <div style={s.specRow}>
            <span style={s.specKey} />
            <FormulaInput label="Durability (boxes)" value={durabilityFormula} onChange={setDurabilityFormula} />
            {(durabilityFormula.kind === "level" || durabilityFormula.kind === "ab") && (
              <label style={s.checkLabel} title="The caster's level isn't known here; strain is charged for the durability at this jutsu level. Combat uses the caster's real level.">
                strain priced at level
                <input style={{ ...s.specSelect, width: 56 }} type="number" min={1} value={durabilityPricedAt}
                  onChange={e => setDurabilityPricedAt(Math.max(1, parseInt(e.target.value) || 1))} />
              </label>
            )}
            <span style={s.strainTag}>
              {durabilityFormula.kind === "effect"
                ? levelNums.map(e => `E${e}: ${Math.max(1, evalFormula(durabilityFormula, e, 0))}`).join(" · ")
                : durabilityFormula.kind === "flat"
                ? `${Math.max(1, evalFormula(durabilityFormula, 0, 0))} boxes`
                : `${Math.max(1, evalFormula(durabilityFormula, 0, durabilityPricedAt))} boxes at L${durabilityPricedAt}`}
            </span>
          </div>
        )}
        {durabilityScales && !durabilityFormula && (
          <PerLevelFields levels={levelNums} valueLabel="boxes" data={fitLevels(durabilityLevels, "1", durabilityStrain(1))}
            onChange={setDurabilityLevels} rule={v => durabilityStrain(num(v))} ruleText="durability table" />
        )}

        {/* Range */}
        <div style={s.specRow}>
          <span style={s.specKey}>Range</span>
          <label style={s.checkLabel}>
            <input type="checkbox" checked={!hasRange} onChange={e => setHasRange(!e.target.checked)} />
            N/A
          </label>
          {hasRange && !rangeScalesWithEffect && (
            <select style={s.specSelect} value={rangeZones}
              onChange={e => { const v = parseInt(e.target.value); setRangeZones(v); }}>
              {RANGE_OPTIONS.filter(r => r.zones !== -99).map(r => (
                <option key={r.zones} value={r.zones}>{r.label} (+{rangeStrain(r.zones)})</option>
              ))}
            </select>
          )}
          {hasRange && (
            <label style={s.checkLabel}>
              <input type="checkbox" checked={rangeScalesWithEffect} onChange={e => setRangeScalesWithEffect(e.target.checked)} />
              Scales with effect
            </label>
          )}
          {hasRange && rangeZones === -100 && !rangeScalesWithEffect && (
            <input style={s.specInput} type="number" placeholder="strain" value={rangeCustomStrain} onChange={e => setRangeCustomStrain(e.target.value)} />
          )}
          {hasRange && (
            <span style={s.strainTag}>
              {rangeScalesWithEffect ? "per level" : rangeZones === -100 ? parseInt(rangeCustomStrain) || 0 : rangeStrain(rangeZones)}
            </span>
          )}
        </div>
        {hasRange && rangeScalesWithEffect && (
          <PerLevelFields levels={levelNums} valueLabel="zones (−2 self, −1 melee, 0 zone)"
            data={fitLevels(rangeLevels, "1", rangeStrain(1))}
            onChange={setRangeLevels} rule={v => rangeStrain(num(v))} ruleText="(zones + 2) × 20" />
        )}

        {/* Casting Speed */}
        <div style={s.specRow}>
          <span style={s.specKey}>Casting Speed</span>
          <select style={s.specSelect} value={castSpeedStep} onChange={e => setCastSpeedStep(e.target.value as TimeLadderStep)}>
            {CAST_SPEED_OPTIONS.map(o => <option key={o.step} value={o.step}>{o.label}</option>)}
          </select>
          <span style={s.strainTag}>{CAST_SPEED_OPTIONS.find(o => o.step === castSpeedStep)?.strain ?? 0}</span>
        </div>

        {/* AOE */}
        <div style={s.specRow}>
          <span style={s.specKey}>AOE</span>
          <select style={s.specSelect} value={aoeMode}
            onChange={e => setAoeMode(parseInt(e.target.value))}>
            {AOE_OPTIONS.map(o => (
              <option key={o.mode} value={o.strain}>{o.label}</option>
            ))}
          </select>
          {aoeMode === -2 && (
            <input style={{ ...s.specInput, width: "60px" }} type="number" min={2} value={aoeNTargets}
              onChange={e => setAoeNTargets(Math.max(2, parseInt(e.target.value) || 2))}
              title="Number of specific targets (N)" />
          )}
          {aoeMode === -3 && (
            <>
              <input style={s.specInput} placeholder="description" value={aoeCustomLabel} onChange={e => setAoeCustomLabel(e.target.value)} />
              <input style={{ ...s.specInput, width: "70px" }} type="number" placeholder="strain" value={aoeCustomStrain} onChange={e => setAoeCustomStrain(e.target.value)} />
            </>
          )}
          {aoeMode === -1 && (
            <input style={s.specInput} placeholder="description" value={aoeCustomLabel} onChange={e => setAoeCustomLabel(e.target.value)} />
          )}
          <span style={s.strainTag}>
            {aoeMode === -1 ? "per level" :
             aoeMode === -2 ? `+${aoeNTargetsStrain(aoeNTargets)} (${aoeNTargets}×20)` :
             aoeMode === -3 ? parseInt(aoeCustomStrain) || 0 :
             `+${aoeMode}`}
          </span>
        </div>

        {aoeMode === -1 && (
          <PerLevelFields levels={levelNums} valueLabel="area" data={fitLevels(aoeLevels, "", 20)}
            onChange={setAoeLevels} rule={(_, lv) => 20 * Math.max(1, lv)} ruleText="+20 per level" />
        )}

        {/* Weapons */}
        <div style={s.specRow}>
          <span style={s.specKey}>Weapons</span>
          <label style={s.checkLabel}>
            <input type="checkbox" checked={hasWeapons} onChange={e => setHasWeapons(e.target.checked)} />
            Has weapon rating
          </label>
          {hasWeapons && !weaponsScales && (
            <select style={s.specSelect} value={weaponsN} onChange={e => setWeaponsN(parseInt(e.target.value))}>
              {[1,2,3,4,5].map(n => <option key={n} value={n}>Weapons:{n} (+{weaponsStrain(n)})</option>)}
            </select>
          )}
          {hasWeapons && (
            <label style={s.checkLabel}>
              <input type="checkbox" checked={weaponsScales} onChange={e => setWeaponsScales(e.target.checked)} />
              Scales with effect
            </label>
          )}
          {hasWeapons && <span style={s.strainTag}>{weaponsScales ? "per level" : weaponsStrain(weaponsN)}</span>}
        </div>
        {hasWeapons && weaponsScales && (
          <PerLevelFields levels={levelNums} valueLabel="weapon rating" data={fitLevels(weaponsLevels, "1", weaponsStrain(1))}
            onChange={setWeaponsLevels} rule={v => weaponsStrain(num(v))} ruleText="N × 30" />
        )}
      </section>

      {/* Advantages */}
      <section style={s.section}>
        <div style={s.sectionHeader}>
          <h3 style={s.sectionTitle}>Advantages & Disadvantages</h3>
          <div style={s.addBtns}>
            <button style={s.addAdvBtn} onClick={() => addAdvDis("advantage")}>+ Advantage</button>
            <button style={s.addDisBtn} onClick={() => addAdvDis("disadvantage")}>+ Disadvantage</button>
          </div>
        </div>

        {advDisRows.length === 0 && <p style={s.muted}>None added yet.</p>}

        {advDisRows.map(row => {
          const preset = presetFor(row.preset);
          const adv = row.type === "advantage";
          const effectStrains = showManualStrain ? (parsedEffectStrain ?? []) : levelNums.map(effectStrainAtLevel);
          const per = preset ? presetStrainPerLevel(preset, effectStrains) : null;
          return (
          <div key={row.id} style={{ ...s.specRow, background: adv ? "#1A2820" : "#241A19", border: `1px solid ${adv ? "#2A3A34" : "#3A2420"}` }}>
            <span style={{ ...s.specKey, color: adv ? "#5C7A6E" : "#A8332B" }}>
              {adv ? "Adv" : "Dis"}
            </span>
            <select style={s.specSelect} value={row.preset}
              onChange={e => {
                const p = presetFor(e.target.value);
                updateAdvDis(row.id, {
                  preset: e.target.value,
                  strain: p?.strain ?? row.strain,
                  params: p?.params ? (row.params ?? defaultParams()) : undefined,
                  scales: p ? false : row.scales,
                });
              }}>
              <optgroup label="Combat effect">
                {ADV_PRESETS.filter(a => a.type === row.type && a.mechanic).map(a => (
                  <option key={a.key} value={a.key}>{a.label}</option>
                ))}
              </optgroup>
              <optgroup label="Story only (strain)">
                {ADV_PRESETS.filter(a => a.type === row.type && !a.mechanic).map(a => (
                  <option key={a.key} value={a.key}>{a.label}</option>
                ))}
              </optgroup>
              <option value={CUSTOM_PRESET}>Custom</option>
            </select>
            {!preset && (
              <input style={s.specInput} placeholder="description" value={row.customLabel}
                onChange={e => updateAdvDis(row.id, { customLabel: e.target.value })} />
            )}
            {preset ? (
              <span style={{ ...s.muted, margin: 0, fontFamily: "'IBM Plex Mono', monospace" }}
                title="Fixed cost from the rules">
                {per ? `5×Effect strain: ${per.map(v => (v > 0 ? "+" : "") + v).join(", ")}`
                  : `${preset.strain > 0 ? "+" : ""}${preset.strain}`}
              </span>
            ) : (
              <>
                {!row.scales && (
                  <input style={{ ...s.specInput, width: "70px" }} type="number" value={row.strain}
                    onChange={e => updateAdvDis(row.id, { strain: parseInt(e.target.value) || 0 })} />
                )}
                <label style={s.checkLabel} title="Strain differs per Effect level">
                  <input type="checkbox" checked={row.scales}
                    onChange={e => updateAdvDis(row.id, { scales: e.target.checked, perLevel: fit(row.perLevel, effectLevels, row.strain) })} />
                  per level
                </label>
              </>
            )}
            <button style={s.removeBtn} onClick={() => removeAdvDis(row.id)}>✕</button>
            {preset && (
              <div style={{ flexBasis: "100%", fontSize: "0.78rem", color: preset.mechanic ? "#B08D57" : "#5C5A50" }}>
                {preset.mechanic ? `⚙ ${preset.mechanic}` : "No combat effect — strain only."}
              </div>
            )}
            {preset?.params && row.params && (
              <div style={{ flexBasis: "100%", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                <SkillList value={row.params.skills} skillNames={skillDefs.map(sk => sk.name)}
                  onChange={skills => updateAdvDis(row.id, { params: { ...row.params!, skills } })} />
                <FormulaInput label={adv ? "Bonus" : "Penalty"} value={row.params.formula}
                  onChange={f => updateAdvDis(row.id, { params: { ...row.params!, formula: { ...f, kind: f.kind === "armor" ? "effect" : f.kind } } })} />
                <label style={s.checkLabel}>
                  On
                  <select style={{ ...s.specSelect, marginLeft: "0.4rem" }} value={row.params.who}
                    onChange={e => updateAdvDis(row.id, { params: { ...row.params!, who: e.target.value as AdvParams["who"] } })}>
                    <option value="target">whoever it's cast on</option>
                    <option value="caster">its user, whenever it's used</option>
                  </select>
                </label>
                {row.params.skills.length === 0 && (
                  <span style={{ fontSize: "0.78rem", color: "#D97A4A" }}>Add a skill — combat ignores it until one is named.</span>
                )}
              </div>
            )}
            {!preset && row.scales && (
              <div style={{ flexBasis: "100%" }}>
                <PerLevelFields levels={levelNums}
                  data={{ values: [], strains: fit(row.perLevel, effectLevels, row.strain) }}
                  onChange={d => updateAdvDis(row.id, { perLevel: d.strains })} />
              </div>
            )}
          </div>
          );
        })}
      </section>

      {/* Totals */}
      <section style={s.section}>
        <h3 style={s.sectionTitle}>Calculated totals</h3>
        <div style={s.totalsTable}>
          <div style={s.totalsRow}>
            <span style={s.totalsCell}>Effect</span>
            {totals.strain.map((_, i) => <span key={i} style={s.totalsCell}>E{(levelNums[0] ?? 1) + i}</span>)}
          </div>
          <div style={s.totalsRow}>
            <span style={s.totalsCell}>Strain</span>
            {totals.strain.map((v, i) => <span key={i} style={{ ...s.totalsCell, color: v < 0 ? "#5C7A6E" : "#E8E3D3" }}>{v > 0 ? "+" : ""}{v}</span>)}
          </div>
          <div style={s.totalsRow}>
            <span style={s.totalsCell}>CP</span>
            {totals.cp.map((v, i) => <span key={i} style={{ ...s.totalsCell, color: "#B08D57" }}>{v}</span>)}
          </div>
        </div>
      </section>

      {/* Description + Notes */}
      <section style={s.section}>
        <h3 style={s.sectionTitle}>Description</h3>
        <textarea style={s.textarea} rows={4} value={description}
          placeholder="What the jutsu does in the fiction."
          onChange={e => setDescription(e.target.value)} />
        <TagSelector
          available={JUTSU_TAGS}
          selected={tags}
          onChange={setTags}
          label="Tags"
        />
        <label style={{ ...s.label, marginTop: "0.75rem", display: "block" }}>
          Level follows skill (stunt actions: the jutsu's level is this skill's rank; no XP)
        </label>
        <select style={s.select} value={levelSkill} onChange={e => setLevelSkill(e.target.value)}>
          <option value="">— its own level (normal jutsu)</option>
          {levelSkill && !skillDefs.some(sk => sk.name === levelSkill) && <option value={levelSkill}>{levelSkill}</option>}
          {skillDefs.map(sk => <option key={sk.name} value={sk.name}>{sk.name}</option>)}
        </select>
        <label style={{ ...s.label, marginTop: "0.75rem", display: "block" }}>Design / translation notes</label>
        <textarea style={s.textarea} rows={2} value={notes}
          placeholder="Optional: notes on design decisions, system translation, etc."
          onChange={e => setNotes(e.target.value)} />
      </section>

      {/* Requirements */}
      <section style={s.section}>
        <h3 style={s.sectionTitle}>Requirements</h3>
        <p style={{ ...s.label, margin: 0 }}>
          Warned on character sheets, never blocking. A stunt action requires its stunt (tag it "Stunt action").
        </p>
        <PrerequisitesEditor apiBaseUrl={apiBaseUrl} value={prereqs} onChange={setPrereqs} excludeJutsuId={jutsuId} />
      </section>

      {/* Submit */}
      <div style={s.submitRow}>
        <button style={{ ...s.submitBtn, ...(submitting ? s.submitBtnDisabled : {}) }}
          onClick={handleSubmit} disabled={submitting}>
          {submitting ? (isEditMode ? "Saving…" : "Adding…") : (isEditMode ? "Save changes" : "Add jutsu")}
        </button>
        {error && <p style={s.error}>{error}</p>}
        {successName && <p style={s.success}>✓ "{successName}" {isEditMode ? "updated." : "added."}</p>}
      </div>
    </div>
  );
}

/**
 * Values and strain per Effect level for a row that scales with Effect
 * (A1). Spec sheets don't always follow the rule formula, so strain is
 * typed per level; "from rule" fills it from the value where a rule exists.
 * Without `valueLabel` only strain is edited (advantages / disadvantages).
 */
function PerLevelFields({ levels, data, onChange, valueLabel, rule, ruleText }: {
  levels: number[];
  data: LevelData;
  onChange: (d: LevelData) => void;
  valueLabel?: string;
  rule?: (value: string, effect: number) => number;
  ruleText?: string;
}) {
  const setAt = (field: "values" | "strains", i: number, v: string) => {
    const next: LevelData = { values: [...data.values], strains: [...data.strains] };
    if (field === "values") next.values[i] = v; else next.strains[i] = parseInt(v) || 0;
    onChange(next);
  };
  return (
    <div style={s.perLevel}>
      <div style={{ ...s.perLevelGrid, gridTemplateColumns: `auto repeat(${levels.length}, minmax(42px, 1fr))` }}>
        <span style={s.perLevelHead}>Effect</span>
        {levels.map(lv => <span key={lv} style={s.perLevelHead}>E{lv}</span>)}
        {valueLabel && (
          <>
            <span style={s.perLevelHead}>{valueLabel}</span>
            {levels.map((lv, i) => (
              <input key={lv} style={s.perLevelInput} value={data.values[i] ?? ""}
                onChange={e => setAt("values", i, e.target.value)} />
            ))}
          </>
        )}
        <span style={s.perLevelHead}>strain</span>
        {levels.map((lv, i) => (
          <input key={lv} style={s.perLevelInput} type="number" value={data.strains[i] ?? 0}
            onChange={e => setAt("strains", i, e.target.value)} />
        ))}
      </div>
      {rule && (
        <button style={s.addAdvBtn}
          onClick={() => onChange({ values: data.values, strains: levels.map((lv, i) => rule(data.values[i] ?? "", lv)) })}>
          Strain from rule{ruleText ? `: ${ruleText}` : ""}
        </button>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: { fontFamily: "'IBM Plex Sans', sans-serif", background: "#15151A", color: "#E8E3D3", minHeight: "100vh", padding: "1.5rem", maxWidth: "860px", margin: "0 auto" },
  header: { borderBottom: "2px solid #B08D57", paddingBottom: "1rem", marginBottom: "1.5rem" },
  eyebrow: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase", color: "#B08D57", margin: "0 0 0.25rem" },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "28px", margin: 0, color: "#E8E3D3" },
  section: { background: "#1C1C22", border: "1px solid #2A2A30", borderRadius: "6px", padding: "1rem", marginBottom: "1rem" },
  sectionHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" },
  sectionTitle: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "14px", letterSpacing: "0.06em", textTransform: "uppercase", color: "#B08D57", margin: "0 0 0.75rem" },
  row2: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem", marginBottom: "0.75rem" },
  row3: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.75rem", marginBottom: "0.75rem" },
  field: { display: "flex", flexDirection: "column", gap: "0.3rem" },
  label: { fontSize: "11px", letterSpacing: "0.04em", textTransform: "uppercase", color: "#8C8A7E", fontFamily: "'Barlow Condensed', sans-serif" },
  input: { background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3", fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "14px", padding: "0.4rem 0.6rem", outline: "none", width: "100%", boxSizing: "border-box" },
  select: { background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3", fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "14px", padding: "0.4rem 0.6rem", outline: "none", width: "100%", boxSizing: "border-box" },
  textarea: { background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px", color: "#E8E3D3", fontFamily: "'IBM Plex Sans', sans-serif", fontSize: "14px", padding: "0.5rem 0.75rem", outline: "none", width: "100%", resize: "vertical", boxSizing: "border-box", marginBottom: "0.5rem" },
  specRow: { display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.4rem 0.5rem", borderRadius: "4px", marginBottom: "0.35rem", background: "#15151A", border: "1px solid #2A2A30", flexWrap: "wrap" },
  specKey: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: "13px", color: "#8C8A7E", minWidth: "100px", letterSpacing: "0.03em" },
  specSelect: { background: "#1C1C22", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3", fontSize: "13px", padding: "0.25rem 0.5rem", flex: 1, minWidth: "120px" },
  specInput: { background: "#1C1C22", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3", fontSize: "13px", padding: "0.25rem 0.5rem", width: "120px" },
  strainTag: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "11px", color: "#B08D57", background: "#2A2415", border: "1px solid #4A3A25", borderRadius: "3px", padding: "1px 6px", whiteSpace: "nowrap" },
  checkLabel: { display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "12px", color: "#8C8A7E", whiteSpace: "nowrap" },
  inlineField: { display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "12px", color: "#8C8A7E" },
  inlineLink: {
    background: "transparent", border: "1px solid #B08D57", borderRadius: "3px", color: "#B08D57",
    fontSize: "11px", padding: "2px 8px", cursor: "pointer",
  },
  perLevel: { display: "flex", flexDirection: "column", gap: "0.35rem", margin: "-0.2rem 0 0.6rem", padding: "0.5rem", background: "#1A1A20", border: "1px dashed #3A3A40", borderRadius: "4px", alignItems: "flex-start" },
  perLevelGrid: { display: "grid", gridAutoFlow: "row", gridTemplateColumns: "auto repeat(var(--n, 8), minmax(42px, 1fr))", gap: "3px", alignItems: "center", width: "100%", overflowX: "auto" },
  perLevelHead: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "10px", color: "#8C8A7E", whiteSpace: "nowrap" },
  perLevelInput: { background: "#15151A", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3", fontFamily: "'IBM Plex Mono', monospace", fontSize: "11px", padding: "2px 4px", minWidth: 0 },
  addBtns: { display: "flex", gap: "0.5rem" },
  addAdvBtn: { background: "#1A2820", border: "1px solid #2A3A34", color: "#5C7A6E", borderRadius: "3px", padding: "0.3rem 0.75rem", fontSize: "12px", cursor: "pointer" },
  addDisBtn: { background: "#241A19", border: "1px solid #3A2420", color: "#A8332B", borderRadius: "3px", padding: "0.3rem 0.75rem", fontSize: "12px", cursor: "pointer" },
  removeBtn: { background: "transparent", border: "none", color: "#5C5A50", cursor: "pointer", fontSize: "13px", padding: "0 4px" },
  totalsTable: { display: "flex", flexDirection: "column", gap: "2px" },
  totalsRow: { display: "flex", gap: "2px" },
  totalsCell: { fontFamily: "'IBM Plex Mono', monospace", fontSize: "12px", background: "#15151A", border: "1px solid #2A2A30", borderRadius: "3px", padding: "3px 8px", minWidth: "48px", textAlign: "center", color: "#8C8A7E" },
  submitRow: { display: "flex", flexDirection: "column", gap: "0.5rem", paddingTop: "0.5rem" },
  submitBtn: { background: "#5C7A6E", color: "#E8E3D3", border: "none", borderRadius: "4px", padding: "0.75rem 1.5rem", fontFamily: "'Barlow Condensed', sans-serif", fontSize: "15px", cursor: "pointer" },
  submitBtnDisabled: { opacity: 0.6, cursor: "default" },
  muted: { color: "#5C5A50", fontSize: "13px" },
  error: { color: "#D4564E", fontSize: "13px", margin: 0 },
  success: { color: "#5C7A6E", fontSize: "13px", margin: 0 },
};
