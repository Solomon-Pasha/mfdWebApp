// ---------------------------------------------------------------------------
// ItemCreator.tsx
// Create / edit an item (rules: Weapons and Ninja Hands; Range). Weapons
// say which skill attacks with them, their Weapon rating (kunai 1, most
// melee weapons 2, really large or magic ones 3+) and, if ranged, how many
// zones they reach (thrown: 2). Armour says its rating (Armor:N), what it
// stops (physical, energy or both) and whether it is ablative; it counts only
// while worn on a sheet. Other categories are descriptive only.
// The server re-checks everything (ItemsController.cs); its 409 refusals
// show amber, other errors red.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api, errorText, noticeTone } from "../../../shared/api";
import { ARMOR_STOPS, ITEM_CATEGORIES, MAX_ARMOR_RATING, MAX_ITEM_RANGE, MAX_WEAPON_RATING, type Item, type ItemCategory } from "../lib/items";

interface ItemCreatorProps {
  apiBaseUrl?: string;
  /** Edit this item; omit to create one. */
  itemId?: number;
  onSaved: () => void;
}

type Form = Omit<Item, "id" | "description" | "notes"> & { description: string; notes: string };

const BLANK: Form = {
  name: "", description: "", category: "Weapon", melee: true, ranged: false,
  weaponRating: 2, range: 2, armorRating: 2, armorStops: "Physical", ablative: false, notes: "", isCanonical: false,
};

export default function ItemCreator({ apiBaseUrl = "/api", itemId, onSaved }: ItemCreatorProps) {
  const isEdit = itemId !== undefined;
  const [f, setF] = useState<Form>(BLANK);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "warn" | "error" } | null>(null);
  const set = (patch: Partial<Form>) => setF((prev) => ({ ...prev, ...patch }));
  const isWeapon = f.category === "Weapon";
  const isArmour = f.category === "Armor";

  useEffect(() => {
    if (itemId === undefined) return;
    let cancelled = false;
    api<Item>(`${apiBaseUrl}/items/${itemId}`)
      .then((i) => {
        if (cancelled) return;
        // A non-ranged item has range 0: offer the thrown range if it becomes ranged
        setF({ ...i, description: i.description ?? "", notes: i.notes ?? "", range: i.ranged ? i.range : BLANK.range });
      })
      .catch((e) => { if (!cancelled) setLoadError(errorText(e, "Failed to load item.")); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [apiBaseUrl, itemId]);

  const problem = !f.name.trim() ? "Give the item a name."
    : isWeapon && !f.melee && !f.ranged ? "Pick at least one skill the weapon works with."
    : null;

  async function save() {
    if (problem) { setNotice({ text: problem, tone: "warn" }); return; }
    setSaving(true);
    setNotice(null);
    try {
      await api(isEdit ? `${apiBaseUrl}/items/${itemId}` : `${apiBaseUrl}/items`, {
        method: isEdit ? "PUT" : "POST",
        body: {
          name: f.name.trim(), description: f.description, category: f.category, notes: f.notes,
          melee: f.melee, ranged: f.ranged, weaponRating: f.weaponRating, range: f.range,
          armorRating: f.armorRating, armorStops: f.armorStops, ablative: f.ablative,
        },
      });
      onSaved();
    } catch (e) {
      setNotice({ text: errorText(e, "Failed to save."), tone: noticeTone(e) });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p style={s.hint}>Loading item…</p>;
  if (loadError) return <p style={s.error}>{loadError}</p>;

  return (
    <div style={s.page}>
      <header style={s.header}>
        <Link to="/characters?tab=items" style={s.back}>← Items</Link>
        <p style={s.eyebrow}>{isEdit ? "Edit item" : "New item"}</p>
        <h2 style={s.title}>{f.name || "Untitled item"}</h2>
        {f.isCanonical && <p style={s.hint}>Canonical: can be edited, not renamed or deleted.</p>}
      </header>

      <section style={s.card}>
        <div style={s.row}>
          <label style={{ ...s.field, flex: 3 }}>Name
            <input style={s.input} value={f.name} maxLength={200} disabled={f.isCanonical} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <label style={s.field}>Category
            <select style={s.input} value={f.category} onChange={(e) => set({ category: e.target.value as ItemCategory })}>
              {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <label style={s.field}>Description
          <input style={s.input} value={f.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        {!isWeapon && !isArmour && <p style={s.hint}>Only weapons and worn armour do anything in combat; other items are just listed on the sheet.</p>}
      </section>

      {isWeapon && (
        <section style={s.card}>
          <h3 style={s.cardTitle}>Weapon</h3>
          <div style={s.checks}>
            <label style={s.check}>
              <input type="checkbox" checked={f.melee} onChange={(e) => set({ melee: e.target.checked })} />
              Attacks with Melee Weapons
            </label>
            <label style={s.check}>
              <input type="checkbox" checked={f.ranged} onChange={(e) => set({ ranged: e.target.checked })} />
              Attacks with Ranged Weapons
            </label>
          </div>
          <div style={s.row}>
            <NumberField label="Weapon rating" value={f.weaponRating} max={MAX_WEAPON_RATING} onChange={(weaponRating) => set({ weaponRating })} />
            {f.ranged && <NumberField label="Range (zones)" value={f.range} max={MAX_ITEM_RANGE} onChange={(range) => set({ range })} />}
          </div>
          <p style={s.hint}>
            The rating is added to the shifts of a hit: kunai 1, most melee weapons 2, really large or magic ones 3+.
            {f.ranged && " Thrown weapons reach 2 zones; 0 is the same zone only."}
          </p>
        </section>
      )}

      {isArmour && (
        <section style={s.card}>
          <h3 style={s.cardTitle}>Armor</h3>
          <div style={s.row}>
            <NumberField label="Armor rating" value={f.armorRating} max={MAX_ARMOR_RATING} onChange={(armorRating) => set({ armorRating })} />
            <label style={{ ...s.field, flex: "0 0 160px" }}>Stops
              <select style={s.input} value={f.armorStops} onChange={(e) => set({ armorStops: e.target.value as Item["armorStops"] })}>
                {ARMOR_STOPS.map((k) => <option key={k} value={k}>{k === "Physical" ? "Physical" : k === "Energy" ? "Energy only" : "Physical and energy"}</option>)}
              </select>
            </label>
          </div>
          <label style={s.check}>
            <input type="checkbox" checked={f.ablative} onChange={(e) => set({ ablative: e.target.checked })} />
            Ablative (loses a point for every shift it blocks, for that fight only)
          </label>
          <p style={s.hint}>
            Worn armour costs −3 per point on Athletics, Taijutsu, Melee Weapons and Ranged Weapons, and only the highest worn rating counts.
            Ratings don't stack. Tick Worn on the character's Inventory tab; carrying it does nothing.
          </p>
        </section>
      )}

      <section style={s.card}>
        <label style={s.field}>Notes
          <textarea style={{ ...s.input, minHeight: "60px" }} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </section>

      <div style={{ ...s.row, alignItems: "center" }}>
        <button style={{ ...s.save, opacity: saving ? 0.6 : 1 }} disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : isEdit ? "Save item" : "Create item"}
        </button>
        {notice && <span style={notice.tone === "warn" ? s.warn : s.error}>{notice.text}</span>}
      </div>
    </div>
  );
}

function NumberField({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (v: number) => void }) {
  return (
    <label style={{ ...s.field, flex: "0 0 130px" }}>{label}
      <input style={s.input} type="number" min={0} max={max} value={value}
        onChange={(e) => onChange(Math.max(0, Math.min(max, parseInt(e.target.value, 10) || 0)))} />
    </label>
  );
}

const cond = "'Barlow Condensed', sans-serif";

const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: "720px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "1rem" },
  header: { borderBottom: "2px solid #B08D57", paddingBottom: "0.75rem" },
  back: { color: "#8C8A7E", fontSize: "12px", textDecoration: "none", fontFamily: cond },
  eyebrow: { fontFamily: cond, fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase", color: "#B08D57", margin: "0.4rem 0 0.2rem" },
  title: { fontFamily: cond, fontSize: "28px", margin: 0 },
  card: {
    display: "flex", flexDirection: "column", gap: "0.6rem", padding: "1rem",
    background: "#1C1C22", border: "1px solid #2A2A30", borderRadius: "4px",
  },
  cardTitle: { fontFamily: cond, fontSize: "17px", color: "#B08D57", margin: 0, letterSpacing: "0.03em" },
  row: { display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-end" },
  field: { display: "flex", flexDirection: "column", gap: "3px", fontSize: "11px", color: "#8C8A7E", flex: 1, minWidth: "120px" },
  input: {
    background: "#15151A", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontSize: "13px", padding: "5px 7px", fontFamily: "'IBM Plex Sans', sans-serif",
  },
  checks: { display: "flex", gap: "1.25rem", flexWrap: "wrap" },
  check: { display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "13px" },
  save: {
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px",
    padding: "0.6rem 1.25rem", fontFamily: cond, fontSize: "15px", cursor: "pointer",
  },
  hint: { fontSize: "12px", color: "#7A786E", margin: 0 },
  warn: { color: "#D9A441", fontSize: "12px" },
  error: { color: "#D4564E", fontSize: "12px" },
};
