// ---------------------------------------------------------------------------
// InventoryPanel.tsx
// The Inventory tab of the character editor: items from the registry with a
// quantity and a note. Attacking with Melee Weapons or Ranged Weapons takes
// a carried weapon (rules: Weapons and Ninja Hands), so it warns when the
// sheet has one of those skills and nothing to use it with. Armour counts in
// combat only while worn (rules: Armor), so each armour line has a Worn tick.
// Quantities are for bookkeeping: combat doesn't use weapons up.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ITEM_CATEGORIES, MAX_ITEM_QUANTITY, armourCostText, describeItem, unarmedSkills, type CharacterItem, type Item } from "../../items/lib/items";

interface InventoryPanelProps {
  registry: Item[];
  registryLoaded: boolean;
  registryError: string | null;
  skillRanks: Record<string, number>;
  value: CharacterItem[];
  onChange: (items: CharacterItem[]) => void;
  /** Re-read the registry (an item may have been created in another tab). */
  onRefresh: () => void;
}

export default function InventoryPanel({ registry, registryLoaded, registryError, skillRanks, value, onChange, onRefresh }: InventoryPanelProps) {
  const [toAdd, setToAdd] = useState("");
  useEffect(() => {
    window.addEventListener("focus", onRefresh);
    return () => window.removeEventListener("focus", onRefresh);
  }, [onRefresh]);
  const byId = new Map(registry.map((i) => [i.id, i] as const));
  const unarmed = registryLoaded ? unarmedSkills(skillRanks, value.flatMap((x) => byId.get(x.itemId) ?? [])) : [];
  const available = registry.filter((i) => !value.some((x) => x.itemId === i.id));
  const patch = (id: number, p: Partial<CharacterItem>) => onChange(value.map((x) => (x.itemId === id ? { ...x, ...p } : x)));

  function add() {
    const item = byId.get(Number(toAdd));
    if (!item) return;
    onChange([...value, { itemId: item.id, name: item.name, quantity: 1, note: null }]);
    setToAdd("");
  }

  return (
    <section style={s.panel}>
      <div style={s.head}>
        <span style={s.title}>Inventory</span>
        {/* New tab, so unsaved edits here aren't lost; onRefresh picks the item up on return */}
        <Link to="/items/new" target="_blank" style={s.link}>Create a new item</Link>
      </div>
      {registryError && <p style={{ ...s.note, color: "#D4564E" }}>{registryError}</p>}
      {unarmed.length > 0 && (
        <p style={{ ...s.note, color: "#D9A441" }}>
          No weapon for {unarmed.join(" or ")}: {unarmed.length > 1 ? "they" : "it"} can't be used to attack in combat until one is carried.
        </p>
      )}
      {value.length === 0 && <p style={s.note}>Nothing carried yet.</p>}
      {value.map((x) => {
        const item = byId.get(x.itemId);
        return (
          <div key={x.itemId} style={s.row}>
            <span style={s.name}>
              {item?.name ?? x.name}
              <span style={s.sub}>
                {item ? [describeItem(item) || item.category, item.description].filter(Boolean).join(" · ")
                  : registryLoaded ? "Not in your item registry (kept as saved)" : ""}
              </span>
              {item?.category === "Armor" && (
                <label style={s.wornRow}>
                  <input type="checkbox" checked={!!x.worn} aria-label={`${x.name} worn`}
                    onChange={(e) => patch(x.itemId, { worn: e.target.checked })} />
                  Worn{x.worn && item.armorRating > 0 ? ` · ${armourCostText(item.armorRating)}` : ""}
                </label>
              )}
            </span>
            <input style={s.input} placeholder="Note" aria-label={`${x.name} note`}
              value={x.note ?? ""} onChange={(e) => patch(x.itemId, { note: e.target.value })} />
            <input style={{ ...s.input, textAlign: "right" }} type="number" min={1} max={MAX_ITEM_QUANTITY} aria-label={`${x.name} quantity`}
              value={x.quantity}
              onChange={(e) => patch(x.itemId, { quantity: Math.max(1, Math.min(MAX_ITEM_QUANTITY, parseInt(e.target.value, 10) || 1)) })} />
            <button style={s.remove} title="Remove" aria-label={`Remove ${x.name}`}
              onClick={() => onChange(value.filter((o) => o.itemId !== x.itemId))}>×</button>
          </div>
        );
      })}
      <div style={s.addRow}>
        <select style={{ ...s.input, flex: 1 }} value={toAdd} aria-label="Item to add" onChange={(e) => setToAdd(e.target.value)}>
          <option value="">Choose an item…</option>
          {ITEM_CATEGORIES.map((c) => {
            const items = available.filter((i) => i.category === c);
            return items.length > 0 && (
              <optgroup key={c} label={c}>
                {items.map((i) => <option key={i.id} value={i.id}>{[i.name, describeItem(i)].filter(Boolean).join(" — ")}</option>)}
              </optgroup>
            );
          })}
        </select>
        <button style={{ ...s.add, opacity: toAdd ? 1 : 0.6 }} disabled={!toAdd} onClick={add}>Add item</button>
      </div>
    </section>
  );
}

const cond = "'Barlow Condensed', sans-serif";

const s: Record<string, React.CSSProperties> = {
  panel: { border: "1px solid #2A2A30", borderRadius: "4px", overflow: "hidden" },
  head: { display: "flex", justifyContent: "space-between", alignItems: "center", background: "#1C1C22", padding: "0.75rem 1rem" },
  title: { fontFamily: cond, fontSize: "16px", letterSpacing: "0.03em" },
  link: { color: "#B08D57", fontSize: "12px" },
  note: { fontSize: "12px", color: "#7A786E", margin: 0, padding: "0.6rem 1rem" },
  row: {
    display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(100px, 180px) 70px 24px",
    gap: "0.75rem", alignItems: "center", padding: "0.6rem 1rem", borderTop: "1px solid #232328",
  },
  name: { display: "flex", flexDirection: "column", fontSize: "14px" },
  sub: { fontSize: "11px", color: "#7A786E", marginTop: "2px" },
  wornRow: { display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "12px", color: "#E8E3D3", marginTop: "4px" },
  input: {
    minWidth: 0, background: "#15151A", border: "1px solid #3A3A40", borderRadius: "3px", color: "#E8E3D3",
    fontSize: "13px", padding: "0.35rem 0.4rem",
  },
  addRow: { display: "flex", gap: "0.5rem", padding: "0.6rem 1rem", borderTop: "1px solid #232328" },
  add: {
    background: "#B08D57", color: "#15151A", border: "none", borderRadius: "4px", padding: "0.35rem 0.9rem",
    fontFamily: cond, fontSize: "14px", cursor: "pointer",
  },
  remove: {
    width: "24px", height: "24px", borderRadius: "4px", border: "1px solid #3A3A40",
    background: "transparent", color: "#8C8A7E", cursor: "pointer", fontSize: "14px", lineHeight: 1,
  },
};
