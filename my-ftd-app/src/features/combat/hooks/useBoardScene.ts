// ---------------------------------------------------------------------------
// useBoardScene.ts
// Puts the Pixi board (board/boardScene.ts) in the page and keeps it up to
// date. The scene is built once per combat; after that only its data
// changes, so pan and zoom survive every refresh.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState, type RefObject } from "react";
import { createBoardScene, type BoardEvents, type BoardScene } from "../board/boardScene";
import type { Targeting } from "../lib/targeting";
import type { CardinalDir, CombatSession, CombatZone } from "../lib/types";

interface Props {
  session: CombatSession | null;
  targeting: Targeting | null;
  /** Zones to tint while targeting. */
  reach: CombatZone[];
  gridMode: boolean;
  /** Zone whose panel is open, and the border hovered in it. */
  panelZoneId: string | null;
  highlightEdge: CardinalDir | null;
  events: BoardEvents;
  onError: (message: string) => void;
}

export function useBoardScene(
  mount: RefObject<HTMLDivElement | null>,
  { session, targeting, reach, gridMode, panelZoneId, highlightEdge, events, onError }: Props,
): BoardScene | null {
  const [scene, setScene] = useState<BoardScene | null>(null);
  // The scene outlives many renders, so it always asks for the newest handlers
  const latest = useRef({ session, events, onError });
  latest.current = { session, events, onError };

  const sessionId = session?.id;
  useEffect(() => {
    const initial = latest.current.session;
    if (!initial || !mount.current || initial.zones.length === 0) return;
    const life = new AbortController();
    createBoardScene(mount.current, initial, () => latest.current.events, life.signal)
      .then(made => { if (made) setScene(made); })
      .catch(err => { if (!life.signal.aborted) latest.current.onError(`Pixi init failed: ${err}`); });
    return () => { life.abort(); setScene(null); };
  }, [sessionId, mount]);

  // The session goes first: the others draw on top of its zones
  useEffect(() => { if (session) scene?.setSession(session); }, [scene, session]);
  useEffect(() => { scene?.drawTiles(panelZoneId, highlightEdge); }, [scene, session, panelZoneId, highlightEdge]);
  useEffect(() => { scene?.setTargeting(targeting, reach); }, [scene, targeting, reach]);
  useEffect(() => { scene?.setGridMode(gridMode); }, [scene, gridMode]);

  return scene;
}
