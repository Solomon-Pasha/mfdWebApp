// ---------------------------------------------------------------------------
// SheetImportPanel.tsx
// "Import from Google Sheets" in the character creator: paste an address,
// read the sheet, review what was matched and what wasn't, then fill in the
// form. Nothing is saved until the character itself is saved; the one
// exception, creating missing skills and blank jutsu in the shared registry,
// is two ticked options here. Reading and matching live in lib/sheetImport.ts.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { matchSheet, parseCsv, readSheet, type MatchJutsu, type MatchSkill, type MatchStunt, type ParsedSheet, type SheetMatch } from "../lib/sheetImport";
import { createCustomSkill } from "../../skills/lib/createSkill";
import { createBlankJutsu, type CreatedJutsu } from "../../jutsu/lib/createBlankJutsu";
import { api } from "../../../shared/api";

export interface SheetImportResult {
  sheet: ParsedSheet;
  match: SheetMatch;
  /** Added to the registry by this import; already in match.skills / match.jutsu. */
  createdSkills: number;
  createdJutsu: CreatedJutsu[];
}

interface Props {
  apiBaseUrl: string;
  /** The logged-in user, recorded as creator of the blank jutsu. */
  userId: string;
  skills: MatchSkill[];
  jutsu: MatchJutsu[];
  stunts: MatchStunt[];
  onApply: (result: SheetImportResult) => void;
}

export default function SheetImportPanel({ apiBaseUrl, userId, skills, jutsu, stunts, onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [createMissing, setCreateMissing] = useState(true);
  const [createJutsu, setCreateJutsu] = useState(true);

  // Matched on every render, so a skill created meanwhile is picked up.
  const match = sheet ? matchSheet(sheet, { skills, jutsu, stunts }) : null;

  async function read() {
    setBusy(true); setError(null); setDone(null); setSheet(null);
    try {
      const body = await api<{ csv: string }>(`${apiBaseUrl}/import/google-sheet`, { body: { url } });
      const parsed = readSheet(parseCsv(body.csv));
      if (parsed.skills.length === 0)
        throw new Error("No skills found on that tab. It needs a “Skills” heading with a “Level” column beside it. If the character is on another tab, open that tab and copy its address.");
      setSheet(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read the sheet.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!sheet || !match) return;
    setBusy(true); setError(null);
    const ranks = { ...match.skills };
    const failed: string[] = [];
    let created = 0;
    if (createMissing) {
      for (const s of match.missingSkills) {
        try {
          ranks[await createCustomSkill(apiBaseUrl, s)] = s.level;
          created++;
        } catch (err) {
          failed.push(`${s.name}: ${err instanceof Error ? err.message : "failed"}`);
        }
      }
    }
    const levels = { ...match.jutsu };
    const createdJutsu: CreatedJutsu[] = [];
    if (createJutsu) {
      for (const j of match.missingJutsu) {
        try {
          const made = await createBlankJutsu(apiBaseUrl, j, userId);
          levels[made.id] = j.level;
          createdJutsu.push(made);
        } catch (err) {
          failed.push(`${j.name}: ${err instanceof Error ? err.message : "failed"}`);
        }
      }
    }
    onApply({ sheet, match: { ...match, skills: ranks, jutsu: levels }, createdSkills: created, createdJutsu });
    setSheet(null);
    setBusy(false);
    setDone("Filled in. Check the character below, then save it.");
    if (failed.length > 0) setError(`Some entries couldn't be created. ${failed.join(" ")}`);
  }

  return (
    <section style={s.panel}>
      <button style={s.toggle} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {open ? "▾" : "▸"} Import from Google Sheets
      </button>
      {open && (
        <div style={s.body}>
          <p style={s.note}>
            The sheet must be shared as “Anyone with the link”. Open the character's tab and paste its address here.
          </p>
          <div style={s.row}>
            <input
              style={s.input}
              type="url"
              value={url}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              aria-label="Google Sheets address"
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && url.trim() && !busy) void read(); }}
            />
            <button style={{ ...s.button, opacity: busy || !url.trim() ? 0.5 : 1 }} disabled={busy || !url.trim()} onClick={() => void read()}>
              {busy && !sheet ? "Reading…" : "Read sheet"}
            </button>
          </div>
          {error && <p style={s.error}>{error}</p>}
          {done && <p style={s.ok}>{done}</p>}
          {sheet && match && (
            <div style={s.review}>
              <p style={s.found}>
                <b>{sheet.name ?? "Unnamed character"}</b>: {Object.keys(match.skills).length} skills,{" "}
                {Object.keys(match.jutsu).length} jutsu, {match.stunts.length} stunts and {sheet.aspects.length} aspects matched.
              </p>
              {match.renamed.length > 0 && (
                <List title="Matched under a different name" items={match.renamed.map((r) => `${r.from} → ${r.to}`)} />
              )}
              {match.capped.length > 0 && <List title="Lowered to the maximum level" items={match.capped} />}
              {match.missingSkills.length > 0 && (
                <>
                  <List title="Skills not in the app" items={match.missingSkills.map((m) => `${m.name} ${m.level}`)} />
                  <label style={s.check}>
                    <input type="checkbox" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} />
                    Create these as custom skills (everyone will see them; edit them in the Skills tab)
                  </label>
                </>
              )}
              {match.missingJutsu.length > 0 && (
                <>
                  <List title="Jutsu not in the app" items={match.missingJutsu.map((m) => `${m.name} ${m.level}`)} />
                  <label style={s.check}>
                    <input type="checkbox" checked={createJutsu} onChange={(e) => setCreateJutsu(e.target.checked)} />
                    Create these as blank jutsu (everyone will see them; they do nothing in combat until filled in on the Jutsu tab)
                  </label>
                </>
              )}
              {match.missingStunts.length > 0 && <List title="Stunts not in the app (left out)" items={match.missingStunts} />}
              <p style={s.note}>
                This replaces the name and aspects, and sets the levels found. Anything else already on the character stays.
              </p>
              <div style={s.row}>
                <button style={{ ...s.button, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => void apply()}>
                  {busy ? "Filling in…" : "Fill in the character"}
                </button>
                <button style={s.button} disabled={busy} onClick={() => setSheet(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p style={s.listTitle}>{title} ({items.length})</p>
      <p style={s.list}>{items.join(" · ")}</p>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  panel: { background: "#1C1C22", border: "1px solid #2E2E35", borderRadius: "6px" },
  toggle: {
    width: "100%", textAlign: "left", background: "transparent", border: "none", color: "#E8E3D3",
    padding: "0.75rem 1rem", cursor: "pointer", fontFamily: "'Barlow Condensed', sans-serif",
    fontSize: "16px", letterSpacing: "0.03em",
  },
  body: { padding: "0 1rem 1rem", display: "flex", flexDirection: "column", gap: "0.6rem" },
  row: { display: "flex", gap: "0.5rem", flexWrap: "wrap" },
  input: {
    flex: "1 1 260px", minWidth: 0, background: "#15151A", border: "1px solid #3A3A40", borderRadius: "4px",
    color: "#E8E3D3", padding: "0.45rem 0.6rem", fontSize: "13px",
  },
  button: {
    background: "#22222A", border: "1px solid #B08D57", borderRadius: "4px", color: "#E8E3D3",
    padding: "0.45rem 0.9rem", cursor: "pointer", fontSize: "13px",
  },
  note: { margin: 0, fontSize: "12px", color: "#8C8A7E" },
  found: { margin: 0, fontSize: "14px", color: "#E8E3D3" },
  review: { display: "flex", flexDirection: "column", gap: "0.6rem", borderTop: "1px solid #2E2E35", paddingTop: "0.6rem" },
  listTitle: { margin: 0, fontSize: "12px", color: "#B08D57" },
  list: { margin: "2px 0 0", fontSize: "12px", color: "#A8A597", lineHeight: 1.5 },
  check: { fontSize: "12px", color: "#E8E3D3", display: "flex", gap: "0.4rem", alignItems: "center" },
  error: { margin: 0, fontSize: "13px", color: "#D0675E" },
  ok: { margin: 0, fontSize: "13px", color: "#8FB5A3" },
};
