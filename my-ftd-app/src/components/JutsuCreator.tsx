// ---------------------------------------------------------------------------
// JutsuCreator.tsx
// Full jutsu spec-sheet builder. Features are modelled as structured rows
// matching the stat-block format from the PLAYERS - Known Jutsu doc:
//   Type, Element, Effect, Duration, Durability, Range, Casting Speed,
//   AOE, Weapons, Advantages, Disadvantages.
// Strain and CP are auto-calculated per effect level from the rules.
// The features object is stored as JSON in JutsuEntity.FeaturesJson.
// ---------------------------------------------------------------------------

import { useEffect, useState, useMemo } from "react";
import { JUTSU_TAGS } from "../lib/tags";
import TagSelector from "./TagSelector";
import {
  DURATION_OPTIONS, CAST_SPEED_OPTIONS, RANGE_OPTIONS, AOE_OPTIONS,
  COMMON_ADVANTAGES, COMMON_DISADVANTAGES,
  STANDARD_EFFECT_STRAIN,
  rangeStrain, durabilityStrain, weaponsStrain,
  aoeNTargetsStrain, defaultRangeForType,
  calculateTotals, parseStrainList, formatStrainList, standardStrainList,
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
  label: string;
  strain: number;
  customLabel: string;
}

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

  // Effect spec
  const [effectRangeType, setEffectRangeType] = useState<EffectRangeType>("ab_times");
  const [effectMultiplier, setEffectMultiplier] = useState(1);
  const [effectCustomFormula, setEffectCustomFormula] = useState("");
  // Toggle to show/hide the manual per-level strain entry
  const [showManualStrain, setShowManualStrain] = useState(false);
  const [effectStrainRaw, setEffectStrainRaw] = useState("10, 30, 60, 100, 150");
  const [effectStrainError, setEffectStrainError] = useState<string | null>(null);
  const [durationStep, setDurationStep] = useState<TimeLadderStep>("AnInstant");
  const [durabilityBoxes, setDurabilityBoxes] = useState(0);
  const [hasRange, setHasRange] = useState(true);
  // Attack default: zone 0 (+40). Sprint/Block/Maneuver default: personal -2 (0).
  const [rangeZones, setRangeZones] = useState<number>(0);
  const [rangeScalesWithEffect, setRangeScalesWithEffect] = useState(false);
  const [rangeCustomStrain, setRangeCustomStrain] = useState("");
  const [castSpeedStep, setCastSpeedStep] = useState<TimeLadderStep>("Seconds");
  // AOE mode uses sentinel values from AOE_OPTIONS.strain
  const [aoeMode, setAoeMode] = useState<number>(0); // 0=single, 20=melee, 40=zone, -1=scaling, -2=N targets, -3=custom
  const [aoeNTargets, setAoeNTargets] = useState(2);
  const [aoeCustomStrain, setAoeCustomStrain] = useState("");
  const [aoeCustomLabel, setAoeCustomLabel] = useState("");
  const [weaponsN, setWeaponsN] = useState(0);
  const [hasWeapons, setHasWeapons] = useState(false);
  const [advDisRows, setAdvDisRows] = useState<AdvDisRow[]>([]);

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
        setName(j.name ?? "");
        setElement(j.element ?? "None");
        setType(j.type ?? "Attack");
        setDescription(j.description ?? "");
        setBasedOnId(j.basedOnJutsuId ? String(j.basedOnJutsuId) : "");
        try {
          const parsedTags = JSON.parse(j.tagsJson ?? "[]");
          setTags(Array.isArray(parsedTags) ? parsedTags : []);
        } catch { setTags([]); }

        if (j.featuresJson && j.featuresJson !== "{}") {
          try {
            const f: JutsuFeatures = JSON.parse(j.featuresJson);
            setNotes(f.notes ?? "");

            // Restore effect spec
            if (f.effectSpec) {
              // Migrate legacy range types to the two-option model.
              // Old types: "ab", "ab_half", "ab_times", "fixed", "zero_to_ab", "custom"
              // New types: "ab_times" (with multiplier) or "custom" (free text)
              const legacyType = f.effectSpec.rangeType as string;
              if (legacyType === "ab" || legacyType === "zero_to_ab") {
                setEffectRangeType("ab_times");
                setEffectMultiplier(1);
              } else if (legacyType === "ab_half") {
                setEffectRangeType("ab_times");
                setEffectMultiplier(0.5);
              } else if (legacyType === "fixed") {
                // "fixed" had no multiplier — use the stored formula string
                setEffectRangeType("custom");
                setEffectCustomFormula(f.effectSpec.formula ?? "Fixed effect");
              } else {
                // "ab_times" and "custom" map directly
                setEffectRangeType(f.effectSpec.rangeType as EffectRangeType);
                setEffectMultiplier(f.effectSpec.multiplier ?? 1);
                setEffectCustomFormula(f.effectSpec.formula ?? "");
              }
              if (f.effectSpec.strainPerLevel?.length) {
                setEffectStrainRaw(formatStrainList(f.effectSpec.strainPerLevel));
                setShowManualStrain(true);
              }
            } else if (f.effectStrainPerLevel) {
              // Legacy format
              setEffectStrainRaw(formatStrainList(f.effectStrainPerLevel));
              setShowManualStrain(true);
            }

            // Restore rows
            const adRows: AdvDisRow[] = [];
            for (const row of f.rows ?? []) {
              if (row.key === "Advantage" || row.key === "Disadvantage") {
                adRows.push({
                  id: uid(),
                  type: row.key === "Advantage" ? "advantage" : "disadvantage",
                  label: row.label ?? "Custom",
                  strain: row.strain ?? 0,
                  customLabel: row.label ?? "",
                });
              }
              if (row.key === "Duration" && row.value) {
                const dOpt = DURATION_OPTIONS.find(o => o.label === row.value);
                if (dOpt) setDurationStep(dOpt.step);
              }
              if (row.key === "Durability") setDurabilityBoxes(row.strain ? Math.round(row.strain / 10) : 0);
              if (row.key === "Casting Speed" && row.value) {
                const csOpt = CAST_SPEED_OPTIONS.find(o => o.label === row.value);
                if (csOpt) setCastSpeedStep(csOpt.step);
              }
            }
            setAdvDisRows(adRows);
          } catch { /* leave defaults */ }
        }
        setLoading(false);
      })
      .catch(err => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load jutsu.");
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [jutsuId, apiBaseUrl]);

  // Auto-clear success
  useEffect(() => {
    if (!successName) return;
    const t = setTimeout(() => setSuccessName(null), 3000);
    return () => clearTimeout(t);
  }, [successName]);

  // Derive the human-readable Effect formula string from the range type
  const effectFormula = useMemo(() => {
    if (effectRangeType === "ab_times") {
      if (effectMultiplier === 1) return "1 to AB";
      if (effectMultiplier === 0.5) return "1 to AB/2";
      return `1 to ${effectMultiplier}×AB`;
    }
    return effectCustomFormula || "Custom";
  }, [effectRangeType, effectMultiplier, effectCustomFormula]);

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

  // Determine the number of effect levels from the strain list
  const effectLevels = parsedEffectStrain?.length ?? 5;

  // ---- Build features object and calculate totals ----
  const features = useMemo((): JutsuFeatures => {
    const rows: JutsuRow[] = [];

    // Duration
    const dOpt = DURATION_OPTIONS.find(o => o.step === durationStep) ?? DURATION_OPTIONS[0];
    rows.push({ key: "Duration", value: dOpt.label, strain: dOpt.strain });

    // Durability
    if (durabilityBoxes > 0) {
      rows.push({ key: "Durability", value: `${durabilityBoxes} boxes`, strain: durabilityStrain(durabilityBoxes) });
    } else {
      rows.push({ key: "Durability", value: "n/a", strain: 0 });
    }

    // Range
    if (hasRange) {
      if (rangeScalesWithEffect) {
        rows.push({ key: "Range", value: "Scales with Effect", strainPerLevel: [20, 40, 60, 80, 100, 120, 140, 160].slice(0, effectLevels) });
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
      rows.push({ key: "AOE", value: aoeCustomLabel || "Scales with Effect", strainPerLevel: Array.from({ length: effectLevels }, (_, i) => 20 * (i + 1)) });
    } else if (aoeMode === -2) {
      // N specific targets: 20×N
      rows.push({ key: "AOE", value: `${aoeNTargets} specific targets`, strain: aoeNTargetsStrain(aoeNTargets) });
    } else if (aoeMode === -3) {
      rows.push({ key: "AOE", value: aoeCustomLabel, strain: parseInt(aoeCustomStrain) || 0 });
    } else {
      rows.push({ key: "AOE", value: AOE_OPTIONS.find(a => a.strain === aoeMode)?.label ?? "Single target", strain: aoeMode });
    }

    // Weapons
    if (hasWeapons && weaponsN > 0) {
      rows.push({ key: "Weapons", value: `Weapons:${weaponsN}`, strain: weaponsStrain(weaponsN) });
    }

    // Advantages and disadvantages
    for (const row of advDisRows) {
      rows.push({
        key: row.type === "advantage" ? "Advantage" : "Disadvantage",
        label: row.label === "Custom" ? row.customLabel : row.label,
        strain: row.strain,
      });
    }

    return {
      rows,
      effectSpec: {
        rangeType: effectRangeType,
        multiplier: effectMultiplier,
        formula: effectFormula,
        strainPerLevel: showManualStrain ? (parsedEffectStrain ?? []) : standardStrainList(5),
      },
      notes: notes || undefined,
    };
  }, [
    durationStep,
    durabilityBoxes, hasRange, rangeZones, rangeScalesWithEffect, rangeCustomStrain,
    castSpeedStep,
    aoeMode, aoeNTargets, aoeCustomStrain, aoeCustomLabel,
    hasWeapons, weaponsN, advDisRows,
    effectRangeType, effectMultiplier, effectFormula,
    parsedEffectStrain, effectLevels, showManualStrain, notes,
  ]);

  const totals = useMemo(() => calculateTotals(features), [features]);

  function addAdvDis(type: "advantage" | "disadvantage") {
    setAdvDisRows(prev => [...prev, { id: uid(), type, label: "Custom", strain: 0, customLabel: "" }]);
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
        setEffectStrainRaw("10, 30, 60, 100, 150"); setShowManualStrain(false);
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
            <select style={s.select} value={basedOnId} onChange={e => setBasedOnId(e.target.value)}>
              <option value="">— original —</option>
              {existingJutsu.map(j => <option key={j.id} value={j.id}>{j.name} ({j.element})</option>)}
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

        {/* Effect range */}
        <div style={s.field}>
          <label style={s.label}>Effect range</label>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
            <select style={{ ...s.select, flex: "0 0 auto", width: "auto" }}
              value={effectRangeType}
              onChange={e => setEffectRangeType(e.target.value as EffectRangeType)}>
              <option value="ab_times">1 to N×AB</option>
              <option value="custom">Custom formula</option>
            </select>
            {effectRangeType === "ab_times" && (
              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                <span style={{ fontSize: "13px", color: "#8C8A7E" }}>N =</span>
                <input style={{ ...s.input, width: "70px" }} type="number" step="0.5" min="0.5"
                  value={effectMultiplier} onChange={e => setEffectMultiplier(parseFloat(e.target.value) || 1)}
                  placeholder="1" />
              </div>
            )}
            {effectRangeType === "custom" && (
              <input style={{ ...s.input, flex: 1 }} value={effectCustomFormula}
                onChange={e => setEffectCustomFormula(e.target.value)}
                placeholder="e.g. Fixed Effect 2, 0 to AB, 1 to 1.5×AB (round up)" />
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
                (default: {STANDARD_EFFECT_STRAIN.slice(0, 5).join(", ")}…)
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
                  onClick={() => setEffectStrainRaw(standardStrainList(5).join(", "))}>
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
                      E{i + 1}: {v > 0 ? "+" : ""}{v} / {Math.max(1, Math.ceil(v / 5))} CP
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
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
          <select style={s.specSelect} value={durabilityBoxes} onChange={e => setDurabilityBoxes(parseInt(e.target.value))}>
            <option value={0}>n/a (0)</option>
            {[1,2,3,4,5,6,7].map(n => <option key={n} value={n}>{n} boxes (+{durabilityStrain(n)})</option>)}
          </select>
          <span style={s.strainTag}>{durabilityStrain(durabilityBoxes)}</span>
        </div>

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
          <span style={s.strainTag}>
            {aoeMode === -1 ? "+20 per level" :
             aoeMode === -2 ? `+${aoeNTargetsStrain(aoeNTargets)} (${aoeNTargets}×20)` :
             aoeMode === -3 ? parseInt(aoeCustomStrain) || 0 :
             `+${aoeMode}`}
          </span>
        </div>

        {/* Weapons */}
        <div style={s.specRow}>
          <span style={s.specKey}>Weapons</span>
          <label style={s.checkLabel}>
            <input type="checkbox" checked={hasWeapons} onChange={e => setHasWeapons(e.target.checked)} />
            Has weapon rating
          </label>
          {hasWeapons && (
            <select style={s.specSelect} value={weaponsN} onChange={e => setWeaponsN(parseInt(e.target.value))}>
              {[1,2,3,4,5].map(n => <option key={n} value={n}>Weapons:{n} (+{weaponsStrain(n)})</option>)}
            </select>
          )}
          {hasWeapons && <span style={s.strainTag}>{weaponsStrain(weaponsN)}</span>}
        </div>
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

        {advDisRows.map(row => (
          <div key={row.id} style={{ ...s.specRow, background: row.type === "advantage" ? "#1A2820" : "#241A19", border: `1px solid ${row.type === "advantage" ? "#2A3A34" : "#3A2420"}` }}>
            <span style={{ ...s.specKey, color: row.type === "advantage" ? "#5C7A6E" : "#A8332B" }}>
              {row.type === "advantage" ? "Adv" : "Dis"}
            </span>
            <select style={s.specSelect} value={row.label}
              onChange={e => {
                const preset = row.type === "advantage"
                  ? COMMON_ADVANTAGES.find(a => a.label === e.target.value)
                  : COMMON_DISADVANTAGES.find(a => a.label === e.target.value);
                updateAdvDis(row.id, { label: e.target.value, strain: preset?.strain ?? row.strain });
              }}>
              {(row.type === "advantage" ? COMMON_ADVANTAGES : COMMON_DISADVANTAGES).map(a => (
                <option key={a.label} value={a.label}>{a.label}</option>
              ))}
            </select>
            {row.label === "Custom" && (
              <input style={s.specInput} placeholder="description" value={row.customLabel}
                onChange={e => updateAdvDis(row.id, { customLabel: e.target.value })} />
            )}
            <input style={{ ...s.specInput, width: "70px" }} type="number" value={row.strain}
              onChange={e => updateAdvDis(row.id, { strain: parseInt(e.target.value) || 0 })} />
            <button style={s.removeBtn} onClick={() => removeAdvDis(row.id)}>✕</button>
          </div>
        ))}
      </section>

      {/* Totals */}
      <section style={s.section}>
        <h3 style={s.sectionTitle}>Calculated totals</h3>
        <div style={s.totalsTable}>
          <div style={s.totalsRow}>
            <span style={s.totalsCell}>Effect</span>
            {totals.strain.map((_, i) => <span key={i} style={s.totalsCell}>E{i + 1}</span>)}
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
        <label style={{ ...s.label, marginTop: "0.75rem", display: "block" }}>Design / translation notes</label>
        <textarea style={s.textarea} rows={2} value={notes}
          placeholder="Optional: notes on design decisions, system translation, etc."
          onChange={e => setNotes(e.target.value)} />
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
