// ---------------------------------------------------------------------------
// FriendShares.tsx
// One friend, opened in the Social tab: tick what you share with them, and
// see what they share with you. A shared character brings the custom skills
// and jutsu on its sheet; the server works those out and names the sheet in
// `via`.
// ---------------------------------------------------------------------------

import { useState } from "react";
import { Link } from "react-router";
import { api, errorText, noticeTone } from "../../../shared/api";
import { useApi } from "../../../shared/useApi";
import { rs } from "../../../shared/registry/RegistryList";
import { so } from "./socialStyles";

const KINDS = ["characters", "skills", "jutsu", "stunts"] as const;
type Kind = (typeof KINDS)[number];
interface Share { id: string | number; name: string; shared: boolean; via?: string[] }
type ShareSet = Record<Kind, Share[]>;

const LABELS: Record<Kind, string> = { characters: "Characters", skills: "Skills", jutsu: "Jutsu", stunts: "Stunts" };

const viaText = (s: Share) => (s.via?.length ? ` (on ${s.via.join(", ")})` : "");

/** onChanged: a share was given or taken, so the counts on the friend's row are out of date. */
export default function FriendShares({ base, username, onChanged }: { base: string; username: string; onChanged: () => void }) {
  const [version, setVersion] = useState(0);
  const { data, error } = useApi<{ mine: ShareSet; theirs: ShareSet } | null>(base, null, version);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "warn" | "error" } | null>(null);

  async function toggle(kind: Kind, item: Share) {
    setBusy(true);
    setNotice(null);
    try {
      await api(`${base}/${kind}/${item.id}`, { method: item.shared ? "DELETE" : "PUT" });
    } catch (err) {
      setNotice({ text: errorText(err, "Couldn't change that."), tone: noticeTone(err) });
    } finally {
      setBusy(false);
      setVersion((v) => v + 1);
      onChanged();
    }
  }

  if (!data) return <p style={{ ...(error ? rs.errorText : rs.statusText), padding: "0 1rem" }}>{error ?? "Loading…"}</p>;
  const nothing = (set: ShareSet) => KINDS.every((k) => set[k].length === 0);

  return (
    <div style={so.shares}>
      {notice && <p role="status" style={{ ...(notice.tone === "warn" ? rs.warn : rs.err), gridColumn: "1 / -1", margin: 0 }}>{notice.text}</p>}
      <div>
        <h4 style={so.heading}>You share with {username}</h4>
        <p style={so.hint}>
          A shared character can be opened and edited, and brings its skills and jutsu.
          Shared skills, jutsu and stunts can be used but not edited.
        </p>
        {nothing(data.mine) && <p style={rs.statusText}>You haven't made anything to share yet.</p>}
        {KINDS.filter((k) => data.mine[k].length > 0).map((k) => (
          <div key={k} role="group" aria-label={LABELS[k]} style={so.kind}>
            <span style={so.kindLabel}>{LABELS[k]}</span>
            {data.mine[k].map((s) => (
              <label key={s.id} style={so.check}>
                <input type="checkbox" checked={s.shared} disabled={busy} onChange={() => toggle(k, s)} />
                <span>{s.name}<span style={so.via}>{viaText(s)}</span></span>
              </label>
            ))}
          </div>
        ))}
      </div>
      <div>
        <h4 style={so.heading}>{username} shares with you</h4>
        {nothing(data.theirs) && <p style={rs.statusText}>Nothing yet.</p>}
        {KINDS.filter((k) => data.theirs[k].length > 0).map((k) => (
          <div key={k} style={so.kind}>
            <span style={so.kindLabel}>{LABELS[k]}</span>
            {data.theirs[k].map((s) => (
              <span key={s.id} style={so.check}>
                <span><Link to={`/${k}/${s.id}`} style={so.link}>{s.name}</Link><span style={so.via}>{viaText(s)}</span></span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
