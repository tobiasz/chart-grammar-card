// The card's interactions on its mounted chart: browser events on the chart area become the press policy
// (activation.ts), the zoom gestures (gestures.ts) and the more-info dialog. TanStack's host keeps what it does well:
// hover and keyboard focus, the tooltip, pinning, the shared cursor. This class listens before it (capture phase) and
// takes over only what the card decides:
//
// - a click that ends a drag, a pinch or a double tap does nothing;
// - a finger's first tap on a moment shows its tooltip (controlled focus), not pinned; a tap outside the card hides it;
// - activating a point of an entity opens its more-info dialog (and lets the tooltip go); while zoomed a click waits
//   CLICK_DELAY for a second click, which makes it a double click that shows the whole window again;
// - any other activation goes on to TanStack, which pins the tooltip or lets it go (`pin`, its sticky tooltip).
//
// Listeners live as long as the chart host: the card makes one per mount and destroys it with the host.

import type { ChartCursorController, ChartHost, ChartPoint } from '@tanstack/charts';
import type { Interactions } from '../domain/config.ts';
import { isFullWindow, type ZoomWindow } from '../domain/zoom.ts';
import { activationOf, pressIntent } from './activation.ts';
import { type GesturePointer, type PointerKind, type ZoomFrame, ZoomGestures } from './gestures.ts';

/** What the interactions need of the card. */
export interface InteractionsCard {
  /** The chart area: the chart host's container. */
  readonly box: HTMLElement;
  readonly options: Interactions;
  host(): ChartHost | null;
  /** The plot and the zoom now; null when the chart does not zoom (option off, or an x axis of categories). */
  frame(): ZoomFrame | null;
  setZoom(window: ZoomWindow | null): void;
  /** The cursor of the card's sync group, if any. */
  cursor(): ChartCursorController | null;
  entityOf(point: ChartPoint): string | null;
  /** True for an entity Home Assistant knows. */
  known(entity: string): boolean;
  moreInfo(entity: string): void;
}

/** While zoomed, a click waits this long (ms) for a second click: a double click resets the zoom. */
export const CLICK_DELAY = 250;
/** A click this soon (ms) after a gesture ended is the gesture's. */
const GESTURE_CLICK = 400;

/** The fields of browser events the interactions read. */
interface PointerLike {
  pointerId?: number;
  pointerType?: string;
  clientX?: number;
  clientY?: number;
  button?: number;
  shiftKey?: boolean;
  target?: unknown;
  stopPropagation(): void;
}
interface WheelLike extends PointerLike {
  deltaX?: number;
  deltaY?: number;
  deltaMode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  preventDefault(): void;
}
interface KeyLike {
  key?: string;
  shiftKey?: boolean;
  target?: unknown;
  stopPropagation(): void;
  preventDefault(): void;
}

type Listener = (event: never) => void;

const timeOf = (v: unknown): number | null => (v instanceof Date ? v.getTime() : typeof v === 'number' && Number.isFinite(v) ? v : null);
const kindOf = (e: PointerLike): PointerKind => (e.pointerType === 'mouse' || e.pointerType === undefined ? 'mouse' : 'touch');

export class ChartInteractions {
  readonly #card: InteractionsCard;
  readonly #gestures: ZoomGestures;
  readonly #listeners: [target: EventTarget, type: string, listener: Listener, capture: boolean][] = [];
  #band: HTMLElement | null = null;
  /** The primary focused point (the host's onFocusChange), and the x shown when the last press began. */
  #point: ChartPoint | null = null;
  #pressKind: PointerKind = 'mouse';
  #shownAtPress: unknown = null;
  /** A first tap shows a tooltip until a tap elsewhere. */
  #inspecting = false;
  #suppressUntil = 0;
  #pending: ReturnType<typeof setTimeout> | null = null;

  constructor(card: InteractionsCard) {
    this.#card = card;
    this.#gestures = new ZoomGestures(card.options.brush, () => card.frame(), {
      zoom: (w) => card.setZoom(w),
      brush: (band) => this.#showBrush(band),
      pause: () => this.#release(),
    });
    const box = card.box;
    this.#listen(box, 'pointerdown', (e: PointerLike) => this.#down(e));
    this.#listen(box, 'pointermove', (e: PointerLike) => this.#move(e));
    this.#listen(box, 'pointerup', (e: PointerLike) => this.#up(e));
    this.#listen(box, 'pointercancel', () => this.#gestures.cancel());
    this.#listen(box, 'click', (e: PointerLike) => this.#click(e));
    this.#listen(box, 'dblclick', (e: PointerLike) => this.#doubleClick(e));
    this.#listen(box, 'keydown', (e: KeyLike) => this.#key(e));
    this.#listen(box, 'wheel', (e: WheelLike) => this.#wheel(e));
    this.#listen(document, 'pointerdown', (e: { composedPath?: () => EventTarget[] }) => this.#outside(e));
  }

  /** The host's focus changed (onFocusChange). */
  focused(point: ChartPoint | null): void {
    this.#point = point;
    if (!point) this.#inspecting = false;
  }

  /** Removes every listener, a waiting click and the brush band. */
  destroy(): void {
    for (const [target, type, listener, capture] of this.#listeners.splice(0)) {
      target.removeEventListener(type, listener as unknown as EventListener, capture);
    }
    if (this.#pending !== null) clearTimeout(this.#pending);
    this.#pending = null;
    this.#band?.remove();
    this.#band = null;
  }

  #listen(target: EventTarget, type: string, listener: Listener): void {
    // Capture: before the chart host's own listeners on the same element. Wheels and keys may be cancelled.
    target.addEventListener(type, listener as unknown as EventListener, { capture: true, passive: type.startsWith('pointer') });
    this.#listeners.push([target, type, listener, true]);
  }

  // The chart's SVG (the host's surface): presses elsewhere in the area (legend buttons, the tooltip) are not ours.
  #onChart(target: unknown): boolean {
    const svg = Array.from(this.#card.box.children).find((c) => c.tagName.toLowerCase() === 'svg');
    return Boolean(svg && target && svg.contains(target as Node));
  }

  #pointer(e: PointerLike): GesturePointer | null {
    const at = this.#card.host()?.interaction.clientToScene(e.clientX ?? 0, e.clientY ?? 0);
    if (!at) return null;
    return { id: e.pointerId ?? 1, kind: kindOf(e), x: at.x, button: e.button ?? 0, shift: Boolean(e.shiftKey), time: Date.now() };
  }

  #zoomed(): boolean {
    const f = this.#card.frame();
    return Boolean(f && !isFullWindow(f.window, f.extent));
  }

  #down(e: PointerLike): void {
    if (!this.#onChart(e.target)) return;
    this.#pressKind = kindOf(e);
    this.#shownAtPress = this.#point?.xValue ?? null;
    const p = this.#card.frame() ? this.#pointer(e) : null;
    if (p && this.#gestures.down(p)) e.stopPropagation();
  }

  #move(e: PointerLike): void {
    if (!this.#card.frame()) return;
    const p = this.#pointer(e);
    if (!p || !this.#gestures.move(p)) return;
    e.stopPropagation();
    // A drag past the chart keeps going until the button is released.
    if (p.kind === 'mouse') this.#card.box.setPointerCapture?.(p.id);
  }

  #up(e: PointerLike): void {
    if (!this.#card.frame()) return;
    const p = this.#pointer(e);
    if (p && this.#gestures.up(p)) this.#suppressUntil = Date.now() + GESTURE_CLICK;
  }

  #wheel(e: WheelLike): void {
    if (!this.#onChart(e.target) || !this.#card.frame()) return;
    const at = this.#card.host()?.interaction.clientToScene(e.clientX ?? 0, e.clientY ?? 0);
    if (!at) return;
    // Lines and pages in px, as browsers scroll them.
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (this.#card.frame()?.plotWidth ?? 1) : 1;
    const handled = this.#gestures.wheel({
      x: at.x, deltaX: (e.deltaX ?? 0) * unit, deltaY: (e.deltaY ?? 0) * unit, zoomKey: Boolean(e.ctrlKey || e.metaKey),
      shift: Boolean(e.shiftKey),
    });
    if (!handled) return;
    e.preventDefault();
    e.stopPropagation();
  }

  #click(e: PointerLike): void {
    if (Date.now() < this.#suppressUntil) {
      this.#suppressUntil = 0;
      e.stopPropagation();
      return;
    }
    const host = this.#card.host();
    if (!host || !this.#onChart(e.target)) return;
    const r = host.interaction.resolvePointer(e.clientX ?? 0, e.clientY ?? 0);
    // A blank click goes on to TanStack (it lets a pinned tooltip go).
    if (!r) return;
    if (this.#pending !== null) {
      // The second click of a double click, while the first waits: neither opens anything.
      clearTimeout(this.#pending);
      this.#pending = null;
      e.stopPropagation();
      return;
    }
    if (pressIntent(this.#pressKind, r.point.xValue, this.#shownAtPress) === 'inspect') {
      e.stopPropagation();
      this.#unpinShared();
      host.interaction.setControlledFocus(r);
      this.#inspecting = true;
      return;
    }
    const act = activationOf(this.#card.entityOf(r.point), (entity) => this.#card.known(entity), this.#card.options);
    if (act.kind !== 'more-info') return;
    e.stopPropagation();
    const open = (): void => {
      this.#release();
      this.#card.moreInfo(act.entity);
    };
    if (this.#pressKind === 'mouse' && this.#zoomed()) {
      this.#pending = setTimeout(() => {
        this.#pending = null;
        open();
      }, CLICK_DELAY);
    } else open();
  }

  #doubleClick(e: PointerLike): void {
    if (this.#pending !== null) clearTimeout(this.#pending);
    this.#pending = null;
    if (this.#gestures.doubleClick()) e.stopPropagation();
  }

  #key(e: KeyLike): void {
    if (!this.#onChart(e.target)) return;
    if (e.key === 'Escape') {
      if (this.#gestures.cancel()) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    const point = this.#point;
    if (this.#card.frame() && this.#gestures.key(e.key ?? '', Boolean(e.shiftKey), point ? timeOf(point.xValue) : null)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if ((e.key !== 'Enter' && e.key !== ' ') || !point) return;
    const act = activationOf(this.#card.entityOf(point), (entity) => this.#card.known(entity), this.#card.options);
    // Pinning is TanStack's (Enter toggles its sticky tooltip).
    if (act.kind !== 'more-info') return;
    e.preventDefault();
    e.stopPropagation();
    this.#release();
    this.#card.moreInfo(act.entity);
  }

  // A press outside the card hides a tooltip a tap showed (TanStack keeps controlled focus).
  #outside(e: { composedPath?: () => EventTarget[] }): void {
    if (!this.#inspecting) return;
    if ((e.composedPath?.() ?? []).includes(this.#card.box)) return;
    this.#release();
  }

  // The tooltip goes: focus nobody (a pinned shared cursor stays, as TanStack keeps it).
  #release(): void {
    this.#inspecting = false;
    this.#card.host()?.interaction.setControlledFocus(null);
  }

  // A tap on another moment moves a pinned shared cursor's tooltip there: the pin goes first.
  #unpinShared(): void {
    const cursor = this.#card.cursor();
    if (cursor?.getState()?.pinned) cursor.setState(null);
  }

  #showBrush(band: readonly [number, number] | null): void {
    const f = this.#card.frame();
    if (!band || !f) {
      if (this.#band) this.#band.hidden = true;
      return;
    }
    const box = this.#card.box;
    if (!this.#band) {
      this.#band = box.ownerDocument.createElement('div');
      this.#band.className = 'brush';
    }
    if (this.#band.parentNode !== box) box.append(this.#band);
    // The chart's SVG sits inside the area's padding.
    const svg = Array.from(box.children).find((c) => c.tagName.toLowerCase() === 'svg') as HTMLElement | undefined;
    const left = Math.min(band[0], band[1]);
    Object.assign(this.#band.style, {
      left: `${(svg?.offsetLeft ?? 0) + left}px`,
      top: `${(svg?.offsetTop ?? 0) + f.plotY}px`,
      width: `${Math.abs(band[1] - band[0])}px`,
      height: `${f.plotHeight}px`,
    });
    this.#band.hidden = false;
  }
}
