// ---------------------------------------------------------------------------
// panZoom.ts
// Left-drag pans the board, the wheel zooms towards the pointer. A press that
// doesn't move is a click.
// ---------------------------------------------------------------------------

import type * as PIXI from "pixi.js";

const ZOOM_MIN = 0.25, ZOOM_MAX = 4.0, ZOOM_STEP = 0.001;
const CLICK_SLOP = 4; // px of movement before a press counts as a drag

interface Options {
  signal: AbortSignal;
  idleCursor: () => string;
  /** Left click without a drag. */
  onClick: () => void;
  /** Gets the wheel first; returns true if it used it. */
  onWheel: (e: WheelEvent) => boolean;
}

export function addPanZoom(canvas: HTMLCanvasElement, world: PIXI.Container, { signal, idleCursor, onClick, onWheel }: Options) {
  let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0;

  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    if (onWheel(e)) return;
    const rect  = canvas.getBoundingClientRect();
    const mx    = e.clientX - rect.left;
    const my    = e.clientY - rect.top;
    const scale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, world.scale.x * (1 - e.deltaY * ZOOM_STEP)));
    const ratio = scale / world.scale.x;
    world.x = mx - (mx - world.x) * ratio;
    world.y = my - (my - world.y) * ratio;
    world.scale.set(scale);
  }, { passive: false, signal });

  canvas.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    dragging = true;
    lastX = downX = e.clientX;
    lastY = downY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "grabbing";
  }, { signal });

  canvas.addEventListener("pointermove", e => {
    if (!dragging) return;
    world.x += e.clientX - lastX;
    world.y += e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
  }, { signal });

  canvas.addEventListener("pointerup", e => {
    const wasClick = dragging &&
      Math.abs(e.clientX - downX) < CLICK_SLOP &&
      Math.abs(e.clientY - downY) < CLICK_SLOP;
    dragging = false;
    canvas.style.cursor = idleCursor();
    if (wasClick) onClick();
  }, { signal });

  canvas.addEventListener("pointercancel", () => {
    dragging = false;
    canvas.style.cursor = idleCursor();
  }, { signal });
}
