// ---------------------------------------------------------------------------
// RegistryList.tsx
// The page shape shared by the Skills, Jutsu and Stunts tabs (and the
// header of the character list): eyebrow + title + "New" button, a notice
// line, loading / error / empty text, then grouped rows. A row links to its
// editor, or is shown dimmed when it can't be edited (canonical skills and
// jutsu). Rows that may be deleted get a ✕ button.
//
// A search box (search prop, filtering in search.ts) sits above the list. When
// rows exist but the search matches none, the page says "Nothing matches".
//
// useRegistry() loads the list and deletes rows (confirm first; a 409 rule
// refusal — e.g. "stunt-in-use" — shows amber, other failures red).
// ---------------------------------------------------------------------------

import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import { api, errorText, noticeTone } from "../api";
import { useApi } from "../useApi";
import SearchBox from "./SearchBox";

export interface RegistryNotice { text: string; tone: "warn" | "error" }

export interface RegistryGroup<T> { key: string; label: string; colour?: string; items: T[] }

interface RegistryItem { id: number; name: string }

/** Deletes `${base}/{id}` after a confirm; onDeleted runs on success. */
export function useRegistryDelete<T extends RegistryItem>(base: string, noun: string, onDeleted: (item: T) => void) {
  const [deleting, setDeleting] = useState<number | null>(null);
  const [notice, setNotice] = useState<RegistryNotice | null>(null);

  async function remove(item: T) {
    if (!confirm(`Delete "${item.name}"? This cannot be undone.`)) return;
    setDeleting(item.id);
    setNotice(null);
    try {
      await api(`${base}/${item.id}`, { method: "DELETE" });
      onDeleted(item);
    } catch (err) {
      setNotice({ text: errorText(err, `Failed to delete ${noun}.`), tone: noticeTone(err) });
    } finally {
      setDeleting(null);
    }
  }

  return { deleting, notice, remove };
}

/** Loads `${base}` and deletes `${base}/{id}`. */
export function useRegistry<T extends RegistryItem>(base: string, refreshKey = 0, noun = "item") {
  const { data: items, setData, loading, error } = useApi<T[]>(base, [], refreshKey);
  const del = useRegistryDelete<T>(base, noun, (item) => setData((prev) => prev.filter((x) => x.id !== item.id)));
  return { items, loading, error, ...del };
}

/** Eyebrow, title and the "New …" button above a list. */
export function RegistryHeader(props: {
  eyebrow: string; title: string; newLabel: string; newTo: string;
  /** "gold" (skills, characters) or "green" (jutsu, stunts). */
  newTone?: "gold" | "green"; titleAs?: "h1" | "h2"; marginBottom?: string;
}) {
  const Title = props.titleAs ?? "h2";
  return (
    <header style={{ ...rs.header, marginBottom: props.marginBottom ?? "1.5rem" }}>
      <div>
        <p style={rs.eyebrow}>{props.eyebrow}</p>
        <Title style={rs.title}>{props.title}</Title>
      </div>
      <Link to={props.newTo} style={props.newTone === "green" ? rs.newGreen : rs.newGold}>{props.newLabel}</Link>
    </header>
  );
}

/** A small outlined label on a row (canonical, researched, spec, 1.5× xp…). */
export function RowTag({ tone = "gold", children }: { tone?: "gold" | "green" | "red" | "grey"; children: ReactNode }) {
  return <span style={{ ...rs.tag, ...TAG_TONES[tone] }}>{children}</span>;
}

interface RegistryListProps<T extends RegistryItem> {
  eyebrow: string;
  title: string;
  newLabel: string;
  newTo: string;
  newTone?: "gold" | "green";
  maxWidth?: string;
  loadingText: string;
  /** Shown when there are no rows at all. */
  emptyText: string;
  loading: boolean;
  error: string | null;
  notice?: RegistryNotice | null;
  /** Placed between the header and the list. */
  toolbar?: ReactNode;
  /** Search box above the list. The page filters its rows; the list only shows the box. */
  search?: { value: string; onChange: (value: string) => void; label: string; placeholder?: string };
  /** How many rows exist before the search filter (default: the rows shown). */
  registrySize?: number;
  groups: RegistryGroup<T>[];
  /** Editor link, or null to show the row dimmed and not clickable. */
  linkTo: (item: T) => string | null;
  /** The name line: name plus inline tags. */
  renderName: (item: T) => ReactNode;
  /** Lines under the name (description, requirements). */
  renderBody?: (item: T) => ReactNode;
  /** Right-hand text (type, XP cost). */
  renderMeta?: (item: T) => ReactNode;
  canDelete: (item: T) => boolean;
  deleting: number | null;
  onDelete: (item: T) => void;
}

export default function RegistryList<T extends RegistryItem>(p: RegistryListProps<T>) {
  const total = p.groups.reduce((n, g) => n + g.items.length, 0);
  const query = p.search?.value.trim() ?? "";
  const registrySize = p.registrySize ?? total;
  const hasToolbar = !!p.toolbar || !!p.search;
  return (
    <div style={{ maxWidth: p.maxWidth ?? "720px", margin: "0 auto" }}>
      <RegistryHeader eyebrow={p.eyebrow} title={p.title} newLabel={p.newLabel} newTo={p.newTo} newTone={p.newTone}
        marginBottom={hasToolbar ? "1rem" : "1.5rem"} />
      {p.search && <SearchBox value={p.search.value} onChange={p.search.onChange} label={p.search.label} placeholder={p.search.placeholder} />}
      {p.toolbar}

      {p.notice && <p style={p.notice.tone === "warn" ? rs.warn : rs.err}>{p.notice.text}</p>}
      {p.loading && <p style={rs.statusText}>{p.loadingText}</p>}
      {p.error && <p style={rs.errorText}>{p.error}</p>}
      {!p.loading && !p.error && total === 0 && (
        <p style={rs.statusText}>
          {registrySize === 0 || !query ? p.emptyText : `Nothing matches "${query}".`}
        </p>
      )}

      {!p.loading && !p.error && (
        <div style={rs.groupList}>
          {p.groups.filter((g) => g.items.length > 0).map((g) => (
            <section key={g.key}>
              <h3 style={{ ...rs.groupHeading, color: g.colour ?? "#B08D57" }}>{g.label}</h3>
              <ul style={rs.list}>
                {g.items.map((item) => {
                  const to = p.linkTo(item);
                  const content = (
                    <>
                      <span style={rs.rowMain}>
                        <span style={rs.rowName}>{p.renderName(item)}</span>
                        {p.renderBody?.(item)}
                      </span>
                      {p.renderMeta && <span style={rs.rowMeta}>{p.renderMeta(item)}</span>}
                    </>
                  );
                  return (
                    <li key={item.id} style={rs.row}>
                      {to
                        ? <Link to={to} style={rs.rowLink}>{content}</Link>
                        : <span style={{ ...rs.rowLink, cursor: "default", opacity: 0.7 }}>{content}</span>}
                      {p.canDelete(item) && (
                        <button
                          style={{ ...rs.deleteButton, opacity: p.deleting === item.id ? 0.5 : 1 }}
                          onClick={() => p.onDelete(item)}
                          disabled={p.deleting === item.id}
                          aria-label={`Delete ${item.name}`}
                        >
                          ✕
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

const cond = "'Barlow Condensed', sans-serif";
const mono = "'IBM Plex Mono', monospace";

const TAG_TONES: Record<string, CSSProperties> = {
  gold: { color: "#B08D57", borderColor: "#5A4A2A" },
  green: { color: "#5C7A6E", borderColor: "#2A3A34" },
  red: { color: "#A8332B", borderColor: "#5A2420" },
  grey: { color: "#7A786E", borderColor: "#3A3A40" },
};

const newButton: CSSProperties = {
  border: "none", borderRadius: "4px", padding: "0.6rem 1.1rem",
  fontFamily: cond, fontSize: "14px", letterSpacing: "0.03em", textDecoration: "none",
};

/** Shared styles (also used by CharacterList for its rows). */
export const rs: Record<string, CSSProperties> = {
  header: {
    display: "flex", justifyContent: "space-between", alignItems: "flex-end",
    borderBottom: "2px solid #B08D57", paddingBottom: "1rem",
  },
  eyebrow: {
    fontFamily: cond, fontSize: "13px", letterSpacing: "0.08em",
    textTransform: "uppercase", color: "#B08D57", margin: "0 0 0.25rem",
  },
  title: { fontFamily: cond, fontSize: "28px", margin: 0, color: "#E8E3D3" },
  newGold: { ...newButton, background: "#B08D57", color: "#15151A" },
  newGreen: { ...newButton, background: "#5C7A6E", color: "#E8E3D3" },
  statusText: { color: "#8C8A7E", fontSize: "14px" },
  errorText: { color: "#D4564E", fontSize: "14px" },
  warn: {
    color: "#D9A441", fontSize: "13px", padding: "0.5rem 0.75rem", border: "1px solid #5A4A2A",
    borderRadius: "4px", background: "#231E14", marginBottom: "1rem",
  },
  err: {
    color: "#D4564E", fontSize: "13px", padding: "0.5rem 0.75rem", border: "1px solid #5A2420",
    borderRadius: "4px", background: "#241A19", marginBottom: "1rem",
  },
  groupList: { display: "flex", flexDirection: "column", gap: "1.5rem" },
  groupHeading: {
    fontFamily: cond, fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase", margin: "0 0 0.5rem",
  },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "2px" },
  row: { display: "flex", alignItems: "stretch", border: "1px solid #2A2A30", borderRadius: "4px", background: "#1C1C22" },
  rowLink: {
    flex: 1, display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem",
    padding: "0.65rem 1rem", textDecoration: "none", color: "#E8E3D3", minWidth: 0,
  },
  rowMain: { display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 },
  rowName: { display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", fontSize: "15px", fontFamily: cond },
  rowDesc: { fontSize: "12px", color: "#8C8A7E" },
  rowSub: { fontSize: "11px", color: "#7A786E", fontFamily: mono },
  rowMeta: { fontSize: "12px", color: "#7A786E", fontFamily: mono, whiteSpace: "nowrap" },
  tag: { fontFamily: mono, fontSize: "10px", border: "1px solid", borderRadius: "3px", padding: "1px 4px" },
  deleteButton: {
    background: "transparent", border: "none", borderLeft: "1px solid #2A2A30", color: "#A8332B",
    cursor: "pointer", padding: "0.65rem 0.75rem", fontSize: "13px",
  },
};
