// ---------------------------------------------------------------------------
// SocialPage.tsx
// The Social tab: your friend code, a box for someone else's, requests both
// ways, your friends with how much is shared each way (opening one shows
// FriendShares), and the custom skills and jutsu open to everyone. Server:
// Controllers/SocialController.cs (which makes every check).
// ---------------------------------------------------------------------------

import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api, errorText, noticeTone } from "../../../shared/api";
import { useApi } from "../../../shared/useApi";
import { rs } from "../../../shared/registry/RegistryList";
import FriendShares from "../components/FriendShares";
import { so } from "../components/socialStyles";

interface OpenEntry { id: number; name: string }
interface Social {
  code: string | null;
  /** given / received: things shared directly, not what a shared character brings. */
  friends: { id: string; username: string; given: number; received: number }[];
  incoming: { id: number; username: string }[];
  outgoing: { id: number; code: string }[];
  /** Custom entries with no recorded maker: every player has them. */
  open: { skills: OpenEntry[]; jutsu: OpenEntry[] };
}

/** 0123456789 → 012 345 6789, easier to read out. */
const spaced = (code: string) => code.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1 $2 $3");

export default function SocialPage({ apiBaseUrl = "/api" }: { apiBaseUrl?: string }) {
  const base = `${apiBaseUrl}/social`;
  const [version, setVersion] = useState(0);
  const { data, loading, error } = useApi<Social | null>(base, null, version);
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "warn" | "error" | "ok" } | null>(null);

  /** Sends one change, then reloads (also after a refusal: the page may be out of date). */
  async function run(url: string, method: string, done?: string, body?: unknown) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await api(url, { method, body });
      if (done) setNotice({ text: result?.status === "friends" ? "You're friends now." : done, tone: "ok" });
      return true;
    } catch (err) {
      setNotice({ text: errorText(err, "That didn't work."), tone: noticeTone(err) });
      return false;
    } finally {
      setBusy(false);
      setVersion((v) => v + 1);
    }
  }

  async function ask(e: FormEvent) {
    e.preventDefault();
    if (await run(`${base}/requests`, "POST", "Request sent.", { code: typed })) setTyped("");
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice({ text: "Couldn't copy. Select the code and copy it by hand.", tone: "error" });
    }
  }

  function unfriend(id: string, username: string) {
    if (!confirm(`Remove ${username} as a friend? Everything you share with each other stops being shared.`)) return;
    void run(`${base}/friends/${id}`, "DELETE");
  }

  if (!data) return <p style={error ? rs.errorText : rs.statusText}>{error ?? (loading ? "Loading…" : "")}</p>;

  return (
    <div style={{ maxWidth: "720px", margin: "0 auto" }}>
      <header style={{ ...rs.header, marginBottom: "1.5rem" }}>
        <div>
          <p style={rs.eyebrow}>Social</p>
          <h2 style={rs.title}>Friends</h2>
        </div>
      </header>

      {(notice ?? (error && { text: error, tone: "error" as const })) && (
        <p role="status" style={notice?.tone === "warn" ? rs.warn : notice?.tone === "ok" ? so.ok : rs.err}>{notice?.text ?? error}</p>
      )}

      <div style={so.cards}>
        <section style={so.card}>
          <h3 style={so.heading}>Your friend code</h3>
          <div style={so.line}>
            <span style={so.code}>{data.code ? spaced(data.code) : "—"}</span>
            {data.code && <button style={so.button} onClick={() => copy(data.code!)}>{copied ? "Copied" : "Copy"}</button>}
          </div>
          <p style={so.hint}>Give this to someone so they can add you.</p>
        </section>

        <form style={so.card} onSubmit={ask}>
          <h3 style={so.heading}><label htmlFor="friend-code">Add a friend</label></h3>
          <div style={so.line}>
            <input id="friend-code" style={so.input} value={typed} onChange={(e) => setTyped(e.target.value)}
              placeholder="Their ten-digit code" inputMode="numeric" autoComplete="off" maxLength={20} />
            <button type="submit" style={so.primary} disabled={busy || !typed.trim()}>Send</button>
          </div>
          <p style={so.hint}>They have to accept before you can share anything.</p>
        </form>
      </div>

      {data.incoming.length + data.outgoing.length > 0 && (
        <section style={{ marginBottom: "1.5rem" }}>
          <h3 style={so.heading}>Requests</h3>
          <ul style={rs.list}>
            {data.incoming.map((r) => (
              <li key={r.id} style={so.row}>
                <span style={so.name}>{r.username} wants to be friends</span>
                <button style={so.primary} disabled={busy} onClick={() => run(`${base}/requests/${r.id}/accept`, "POST", "You're friends now.")}>Accept</button>
                <button style={so.button} disabled={busy} onClick={() => run(`${base}/requests/${r.id}`, "DELETE")}>Decline</button>
              </li>
            ))}
            {data.outgoing.map((r) => (
              <li key={r.id} style={so.row}>
                <span style={so.name}>Waiting for {spaced(r.code)}</span>
                <button style={so.button} disabled={busy} onClick={() => run(`${base}/requests/${r.id}`, "DELETE")}>Cancel</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 style={so.heading}>Your friends</h3>
        {data.friends.length === 0 && <p style={rs.statusText}>No friends yet. Send someone a request to start sharing.</p>}
        <ul style={rs.list}>
          {data.friends.map((f) => (
            <li key={f.id} style={so.friend}>
              <div style={{ ...so.line, padding: "0.5rem 1rem" }}>
                <button style={so.expand} aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
                  {open === f.id ? "▾" : "▸"} {f.username}
                  <span style={so.counts}>You share {f.given} · Shares {f.received} with you</span>
                </button>
                <button style={so.button} disabled={busy} onClick={() => unfriend(f.id, f.username)}>Remove</button>
              </div>
              {open === f.id && <FriendShares base={`${base}/friends/${f.id}/shares`} username={f.username}
                onChanged={() => setVersion((v) => v + 1)} />}
            </li>
          ))}
        </ul>
      </section>

      {data.open.skills.length + data.open.jutsu.length > 0 && (
        <section style={{ marginTop: "1.5rem" }}>
          <h3 style={so.heading}>Open to everyone</h3>
          <p style={so.hint}>
            These have no recorded maker, so every player can already use and edit them. They can't be shared or taken back.
          </p>
          {(["skills", "jutsu"] as const).filter((k) => data.open[k].length > 0).map((k) => (
            <div key={k} style={so.kind}>
              <span style={so.kindLabel}>{k === "skills" ? "Skills" : "Jutsu"}</span>
              {data.open[k].map((s) => <span key={s.id} style={so.check}><Link to={`/${k}/${s.id}`} style={so.link}>{s.name}</Link></span>)}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
