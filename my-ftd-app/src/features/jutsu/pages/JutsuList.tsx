// ---------------------------------------------------------------------------
// JutsuList.tsx
// Lists all jutsu grouped by element with links to the jutsu editor; the
// page itself is the shared RegistryList. Canonical jutsu are shown dimmed
// with no delete button.
// Rows show a badge for stunts that need / unlock the jutsu.
// ---------------------------------------------------------------------------

import { ELEMENT_COLOURS, JUTSU_ELEMENTS, elementLabel } from "../../../shared/elements";
import RegistryList, { RowTag, useRegistry, type RegistryGroup } from "../../../shared/registry/RegistryList";
import { parseTags } from "../../../shared/tags";
import { StuntBadge } from "../../stunts/components/StuntLinks";
import { stuntsForJutsu, useStunts } from "../../stunts/lib/stunts";

interface JutsuEntry {
  id: number;
  name: string;
  element: string;
  type: string;
  isCanonical: boolean;
  isResearched: boolean;
  description?: string;
  tagsJson?: string | null;
}

interface JutsuListProps {
  apiBaseUrl?: string;
  refreshKey?: number;
}

export default function JutsuList({ apiBaseUrl = "/api", refreshKey = 0 }: JutsuListProps) {
  const { stunts } = useStunts(apiBaseUrl); // for the per-row stunt badges
  const reg = useRegistry<JutsuEntry>(`${apiBaseUrl}/jutsu`, refreshKey, "jutsu");

  const known = new Set<string>(JUTSU_ELEMENTS);
  const groups: RegistryGroup<JutsuEntry>[] = [
    ...JUTSU_ELEMENTS.map((el) => ({
      key: el, label: elementLabel(el), colour: ELEMENT_COLOURS[el],
      items: reg.items.filter((j) => j.element === el),
    })),
    { key: "_other", label: "Other", colour: ELEMENT_COLOURS.None, items: reg.items.filter((j) => !known.has(j.element)) },
  ];

  return (
    <RegistryList
      eyebrow="Jutsu registry" title="All jutsu" newLabel="+ New jutsu" newTo="/jutsu/new" newTone="green"
      loadingText="Loading jutsu registry…" emptyText="No jutsu in the registry yet."
      loading={reg.loading} error={reg.error} notice={reg.notice}
      groups={groups}
      linkTo={(j) => (j.isCanonical ? null : `/jutsu/${j.id}`)}
      renderName={(j) => (
        <>
          {j.name}
          {!!j.isCanonical && <RowTag>canonical</RowTag>}
          {!!j.isResearched && <RowTag tone="green">researched</RowTag>}
          <StuntBadge links={stuntsForJutsu(j.id, j.element, stunts, { name: j.name, tags: parseTags(j.tagsJson) })} />
        </>
      )}
      renderMeta={(j) => j.type}
      canDelete={(j) => !j.isCanonical}
      deleting={reg.deleting}
      onDelete={reg.remove}
    />
  );
}
