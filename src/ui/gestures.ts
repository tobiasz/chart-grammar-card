// Zoom gestures over the plot (`interactions.zoom: x`), without the DOM: the card's interaction wiring (interactions.ts)
// turns browser events into these calls, in scene coordinates. As Home Assistant's own charts:
//
// - Ctrl/⌘ + wheel zooms at the pointer (a trackpad pinch arrives so too); a plain wheel scrolls the page. While
//   zoomed, Shift + wheel and a horizontal wheel pan.
// - A mouse drag pans while zoomed; with `brush`, a drag selects a range and zooms to it, and Shift + drag pans.
// - Touch: one finger moves the tooltip along the line (the chart's own hover; the page still scrolls vertically),
//   two fingers pinch to zoom and pan. A pen counts as touch.
// - A double click, or a double tap, shows the whole window again. Keys: + and − zoom at the focused point (else the
//   middle), Shift + arrows pan; Escape cancels a drag.

import { brushWindow, isFullWindow, panWindow, zoomAround, type ZoomWindow } from '../domain/zoom.ts';

/** The plot and what it shows now, in scene coordinates. */
export interface ZoomFrame {
  plotX: number;
  plotY: number;
  plotWidth: number;
  plotHeight: number;
  /** The whole x extent, and the part shown (the extent when not zoomed). */
  extent: ZoomWindow;
  window: ZoomWindow;
}

export type PointerKind = 'mouse' | 'touch';

/** A pointer event as the gestures read it: its pointer, scene x, button, Shift, and when (ms). */
export interface GesturePointer {
  id: number;
  kind: PointerKind;
  x: number;
  button: number;
  shift: boolean;
  time: number;
}

/** A wheel event: scene x, deltas in px, the zoom modifier (Ctrl or ⌘) and Shift. */
export interface GestureWheel {
  x: number;
  deltaX: number;
  deltaY: number;
  zoomKey: boolean;
  shift: boolean;
}

export interface GestureEffects {
  /** Show this window; null: the whole extent. */
  zoom(window: ZoomWindow | null): void;
  /** The brush band between two scene x, or none. */
  brush(band: readonly [from: number, to: number] | null): void;
  /** A gesture took the pointer: the tooltip goes. */
  pause(): void;
}

/** A pointer moving this far (px) drags; a narrower brush is a click. */
export const DRAG_DISTANCE = 4;
export const MIN_BRUSH = 8;
/** Two taps this close in time (ms) and place (px) are a double tap. */
export const DOUBLE_TAP_TIME = 300;
const DOUBLE_TAP_DISTANCE = 30;
/** Wheel px per zoom factor 2. */
const WHEEL_STEP = 240;
/** Shift + arrow pans a quarter of the window. */
const KEY_PAN = 0.25;

type Drag = { kind: 'pan' | 'brush'; id: number; startX: number; window: ZoomWindow; active: boolean };
type Pinch = { distance: number; anchor: number; window: ZoomWindow };

const span = (w: ZoomWindow): number => w[1] - w[0];

export class ZoomGestures {
  readonly #brush: boolean;
  readonly #frame: () => ZoomFrame | null;
  readonly #effects: GestureEffects;
  #drag: Drag | null = null;
  #pinch: Pinch | null = null;
  #touches = new Map<number, { x: number; startX: number; time: number }>();
  #lastTap: { x: number; time: number } | null = null;

  constructor(brush: boolean, frame: () => ZoomFrame | null, effects: GestureEffects) {
    this.#brush = brush;
    this.#frame = frame;
    this.#effects = effects;
  }

  /** A gesture holds the pointer (a drag past the slop, or a pinch). */
  get active(): boolean {
    return Boolean(this.#drag?.active || this.#pinch);
  }

  /** A wheel over the plot; true when it zoomed or panned (the page must not scroll). */
  wheel(w: GestureWheel): boolean {
    const f = this.#frame();
    if (!f || !inPlot(f, w.x)) return false;
    if (w.zoomKey) {
      if (!w.deltaY) return false;
      this.#show(f, zoomAround(f.window, f.extent, valueAt(f, f.window, w.x), 2 ** (w.deltaY / WHEEL_STEP)));
      return true;
    }
    const sideways = Math.abs(w.deltaX) > Math.abs(w.deltaY);
    if (isFullWindow(f.window, f.extent) || !(w.shift || sideways)) return false;
    const delta = sideways ? w.deltaX : w.deltaX || w.deltaY;
    if (!delta) return false;
    this.#show(f, panWindow(f.window, f.extent, (delta / f.plotWidth) * span(f.window)));
    return true;
  }

  /** A pointer went down; true when a gesture took it over (a second finger: a pinch). */
  down(p: GesturePointer): boolean {
    const f = this.#frame();
    if (!f) return false;
    if (p.kind === 'touch') {
      this.#touches.set(p.id, { x: p.x, startX: p.x, time: p.time });
      if (this.#touches.size !== 2) return false;
      const [a, b] = [...this.#touches.values()];
      if (!a || !b) return false;
      this.#drag = null;
      this.#pinch = { distance: Math.max(1, Math.abs(a.x - b.x)), anchor: valueAt(f, f.window, (a.x + b.x) / 2), window: f.window };
      this.#effects.pause();
      return true;
    }
    if (p.button !== 0 || !inPlot(f, p.x)) return false;
    const zoomed = !isFullWindow(f.window, f.extent);
    const kind = this.#brush && !p.shift ? 'brush' : zoomed ? 'pan' : null;
    this.#drag = kind ? { kind, id: p.id, startX: p.x, window: f.window, active: false } : null;
    return false;
  }

  /** A pointer moved; true when the move belongs to a gesture (the chart's hover must not follow it). */
  move(p: GesturePointer): boolean {
    const f = this.#frame();
    const touch = this.#touches.get(p.id);
    if (touch) touch.x = p.x;
    if (!f) return false;
    if (this.#pinch) {
      const [a, b] = [...this.#touches.values()];
      if (!a || !b) return true;
      const pinch = this.#pinch;
      const zoomed = zoomAround(pinch.window, f.extent, pinch.anchor, pinch.distance / Math.max(1, Math.abs(a.x - b.x)));
      // The value that was between the fingers stays between them.
      const drift = pinch.anchor - valueAt(f, zoomed, (a.x + b.x) / 2);
      this.#show(f, panWindow(zoomed, f.extent, drift));
      return true;
    }
    const drag = this.#drag;
    if (!drag || drag.id !== p.id) return false;
    if (!drag.active) {
      if (Math.abs(p.x - drag.startX) < DRAG_DISTANCE) return false;
      drag.active = true;
      this.#effects.pause();
    }
    if (drag.kind === 'pan') this.#show(f, panWindow(drag.window, f.extent, (-(p.x - drag.startX) / f.plotWidth) * span(drag.window)));
    else this.#effects.brush([clampToPlot(f, drag.startX), clampToPlot(f, p.x)]);
    return true;
  }

  /**
   * A pointer went up; true when it ended a gesture, so the click that follows is no activation: a drag, a pinch, or
   * the second tap of a double tap (which shows the whole window again).
   */
  up(p: GesturePointer): boolean {
    const f = this.#frame();
    const touch = this.#touches.get(p.id);
    this.#touches.delete(p.id);
    if (this.#pinch) {
      if (this.#touches.size < 2) this.#pinch = null;
      this.#lastTap = null;
      return true;
    }
    if (touch) return this.#tap(f, p, touch);
    const drag = this.#drag;
    this.#drag = null;
    if (!drag?.active || drag.id !== p.id) return false;
    if (drag.kind === 'brush') {
      this.#effects.brush(null);
      if (f && Math.abs(p.x - drag.startX) >= MIN_BRUSH) {
        this.#show(f, brushWindow(valueAt(f, drag.window, clampToPlot(f, drag.startX)), valueAt(f, drag.window, clampToPlot(f, p.x)), f.extent));
      }
    }
    return true;
  }

  /** The gesture ends without taking effect (the pointer was cancelled, or Escape): a pan goes back where it started. */
  cancel(): boolean {
    const drag = this.#drag;
    const was = this.active;
    this.#drag = null;
    this.#pinch = null;
    this.#touches.clear();
    if (drag?.active) {
      if (drag.kind === 'brush') this.#effects.brush(null);
      else {
        const f = this.#frame();
        if (f) this.#show(f, drag.window);
      }
    }
    return was;
  }

  /** A double click: the whole window again; true when it was zoomed. */
  doubleClick(): boolean {
    const f = this.#frame();
    if (!f || isFullWindow(f.window, f.extent)) return false;
    this.#effects.zoom(null);
    return true;
  }

  /** A key on the chart; `anchor` is the focused point's value, if any. True when the key zoomed or panned. */
  key(key: string, shift: boolean, anchor: number | null): boolean {
    const f = this.#frame();
    if (!f) return false;
    const at = anchor ?? (f.window[0] + f.window[1]) / 2;
    let next: ZoomWindow | null = null;
    if (key === '+' || key === '=') next = zoomAround(f.window, f.extent, at, 0.5);
    else if (key === '-' || key === '_') next = zoomAround(f.window, f.extent, at, 2);
    else if (shift && (key === 'ArrowLeft' || key === 'ArrowRight') && !isFullWindow(f.window, f.extent)) {
      next = panWindow(f.window, f.extent, (key === 'ArrowLeft' ? -KEY_PAN : KEY_PAN) * span(f.window));
    }
    if (!next || (next[0] === f.window[0] && next[1] === f.window[1])) return false;
    this.#show(f, next);
    return true;
  }

  // A finger lifted without a pinch: a second tap soon after the first, near it, while zoomed, resets the zoom.
  #tap(f: ZoomFrame | null, p: GesturePointer, touch: { startX: number; time: number }): boolean {
    if (Math.abs(p.x - touch.startX) >= DRAG_DISTANCE) {
      this.#lastTap = null;
      return false;
    }
    const last = this.#lastTap;
    const double = last !== null && p.time - last.time < DOUBLE_TAP_TIME && Math.abs(p.x - last.x) < DOUBLE_TAP_DISTANCE;
    this.#lastTap = double ? null : { x: p.x, time: p.time };
    if (!double || !f || isFullWindow(f.window, f.extent)) return false;
    this.#effects.zoom(null);
    return true;
  }

  #show(f: ZoomFrame, w: ZoomWindow): void {
    this.#effects.zoom(isFullWindow(w, f.extent) ? null : w);
  }
}

/** The value at scene x in window `w` of the plot. */
export function valueAt(f: ZoomFrame, w: ZoomWindow, x: number): number {
  return w[0] + ((x - f.plotX) / f.plotWidth) * span(w);
}

const inPlot = (f: ZoomFrame, x: number): boolean => x >= f.plotX && x <= f.plotX + f.plotWidth;
const clampToPlot = (f: ZoomFrame, x: number): number => Math.min(f.plotX + f.plotWidth, Math.max(f.plotX, x));
