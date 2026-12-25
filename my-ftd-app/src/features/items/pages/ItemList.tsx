// ---------------------------------------------------------------------------
// ItemList.tsx
// Items tab on the main screen (rules: Weapons and Ninja Hands): the item
// registry by category, weapons with their rating and reach, armour with its
// rating and what it stops. Rows link to
// the item editor; seeded items can be edited but not deleted. A search box
// filters by name, description and category. The page itself is the shared
// RegistryList.
// ---------------------------------------------------------------------------

import { useMemo, useState } from "react";
import RegistryList, { RowTag, rs, useRegistry } from "../../../shared/registry/RegistryList";
import { filterBySearch } from "../../../shared/registry/search";
import { ITEM_CATEGORIES, describeItem, type Item } from "../lib/items";

export default function ItemList({ apiBaseUrl = "/api" }: { apiBaseUrl?: string }) {
  const { items, loading, error, deleting, notice, remove } = useRegistry<Item>(`${apiBaseUrl}/items`, 0, "item");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterBySearch(items, query, (i) => [i.name, i.description, i.category]), [items, query]);
  return (
    <RegistryList
      eyebrow="Item registry" title="Items" newLabel="+ New item" newTo="/items/new"
      search={{ value: query, onChange: setQuery, label: "Search items", placeholder: "Search items by name, description or category…" }}
      registrySize={items.length}
      loadingText="Loading items…" emptyText="No items yet."
      loading={loading} error={error} notice={notice}
      groups={ITEM_CATEGORIES.map((c) => ({ key: c, label: c, items: shown.filter((i) => i.category === c) }))}
      linkTo={(i) => `/items/${i.id}`}
      renderName={(i) => <>{i.name}{i.isCanonical && <RowTag>canonical</RowTag>}</>}
      renderBody={(i) => i.description && <span style={rs.rowDesc}>{i.description}</span>}
      renderMeta={(i) => describeItem(i)}
      canDelete={(i) => !i.isCanonical}
      deleting={deleting}
      onDelete={remove}
    />
  );
}
