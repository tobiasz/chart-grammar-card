// Just enough DOM to run the card element in Node (test/chart/ui/card.test.ts, test/dist.test.ts): a custom element
// registry, a shadow root built from the card's template (a flat list of elements, found by tag or by class), text,
// attributes, classes, inline style (also what getComputedStyle reads), a tree (parents, siblings, insertBefore,
// remove, contains), event listeners (`dispatch` calls them with any event fields, a listener may stop the event going
// on to `stopped` and cancel it to `prevented`; no propagation), focus (`focus.element`), events the card element
// dispatches (`dispatched`) and requestAnimationFrame as a queue the test runs by hand.

export const stats = { created: 0 };
export const frames: (() => void)[] = [];
/** The element focused last (element.focus()). */
export const focus: { element: Element | null } = { element: null };

/** A test event: its type and key (and any field a test gives it), and whether a listener stopped or cancelled it. */
export interface TestEvent {
  type: string;
  key?: string;
  stopped: boolean;
  prevented: boolean;
  stopPropagation(): void;
  preventDefault(): void;
  [field: string]: unknown;
}

/** Fields of a dispatched test event (pointer and wheel events: clientX, pointerType, deltaY, …). */
export type EventInit = Readonly<Record<string, unknown>>;

/** Runs the queued animation frames. */
export function runFrames(): void {
  for (const frame of frames.splice(0)) frame();
}

class Style {
  display = '';
  height = '';
  #props = new Map<string, string>();
  setProperty(name: string, value: unknown): void {
    this.#props.set(name, String(value));
  }
  removeProperty(name: string): void {
    this.#props.delete(name);
  }
  getPropertyValue(name: string): string {
    return this.#props.get(name) ?? '';
  }
}

export class Element {
  readonly tagName: string;
  className: string;
  children: Element[] = [];
  attributes: Record<string, string> = {};
  style = new Style();
  hidden = false;
  title = '';
  clientWidth = 500;
  scrollTop = 0;
  scrollLeft = 0;
  offsetLeft = 0;
  offsetTop = 0;
  dataset: Record<string, string> = {};
  parentNode: Element | null = null;
  type = '';
  onclick: (() => void) | null = null;
  onpointerenter: (() => void) | null = null;
  onpointerleave: (() => void) | null = null;
  onfocus: (() => void) | null = null;
  onblur: (() => void) | null = null;
  #text = '';
  #listeners = new Map<string, ((event: TestEvent) => void)[]>();

  constructor(tag: string, className = '') {
    this.tagName = tag.toUpperCase();
    this.className = className;
    stats.created += 1;
  }

  get textContent(): string {
    return this.#text + this.children.map((child) => child.textContent).join('');
  }
  set textContent(value: unknown) {
    this.#text = value == null ? '' : String(value);
    this.#adopt([]);
  }
  get ownerDocument(): unknown {
    return document;
  }
  get nextSibling(): Element | null {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  // Children with their parent set; nodes taken from another parent leave it.
  #adopt(nodes: Element[]): void {
    for (const child of this.children) if (child.parentNode === this) child.parentNode = null;
    this.children = nodes;
    for (const node of nodes) node.#moveTo(this);
  }
  #moveTo(parent: Element): void {
    if (this.parentNode && this.parentNode !== parent) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = parent;
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes[name] = String(value);
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  append(...nodes: Element[]): void {
    for (const node of nodes) {
      node.remove();
      node.#moveTo(this);
      this.children.push(node);
    }
  }
  insertBefore(node: Element, before: Element | null): void {
    node.remove();
    const i = before ? this.children.indexOf(before) : -1;
    node.#moveTo(this);
    if (i < 0) this.children.push(node);
    else this.children.splice(i, 0, node);
  }
  remove(): void {
    const parent = this.parentNode;
    if (!parent) return;
    parent.children = parent.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  contains(node: unknown): boolean {
    return node === this || this.descendants().includes(node as Element);
  }
  replaceChildren(...nodes: Element[]): void {
    this.#text = '';
    this.#adopt(nodes);
  }
  addEventListener(type: string, listener: (event: TestEvent) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }
  removeEventListener(type: string, listener: (event: TestEvent) => void): void {
    this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter((l) => l !== listener));
  }
  /** Calls the listeners of `type` with an event (Escape: {key: 'Escape'}); returns the event. */
  dispatch(type: string, init: EventInit = {}): TestEvent {
    const event: TestEvent = {
      type, target: this, ...init, stopped: false, prevented: false,
      stopPropagation() { event.stopped = true; },
      preventDefault() { event.prevented = true; },
    };
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
    return event;
  }
  /** Listeners of `type` registered now. */
  listeners(type: string): number {
    return this.#listeners.get(type)?.length ?? 0;
  }
  focus(): void {
    focus.element = this;
  }
  /** Every element below this one, depth first. */
  descendants(): Element[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

export class ShadowRoot {
  nodes: Element[] = [];
  set innerHTML(html: string) {
    this.nodes = [...html.matchAll(/<([a-z][\w-]*)([^>]*)>/g)].map(([, tag = '', attributes = '']) => {
      const element = new Element(tag, /\bclass="([^"]*)"/.exec(attributes)?.[1] ?? '');
      element.hidden = /\shidden\b/.test(attributes);
      return element;
    });
  }
  querySelector(selector: string): Element | null {
    const matches = selector.startsWith('.')
      ? (element: Element) => element.className.split(/\s+/).includes(selector.slice(1))
      : (element: Element) => element.tagName === selector.toUpperCase();
    return this.nodes.find(matches) ?? null;
  }
}

/** Events the card elements dispatched (hass-more-info), oldest first. */
export const dispatched: { type: string; bubbles?: boolean; composed?: boolean; detail?: unknown }[] = [];

class HTMLElement {
  style = new Style();
  shadowRoot: ShadowRoot | null = null;
  attachShadow(): ShadowRoot {
    this.shadowRoot = new ShadowRoot();
    return this.shadowRoot;
  }
  dispatchEvent(event: { type: string; bubbles?: boolean; composed?: boolean; detail?: unknown }): boolean {
    dispatched.push({ type: event.type, bubbles: event.bubbles, composed: event.composed, detail: event.detail });
    return true;
  }
}

/** The document's listeners (the card's outside taps), by type. */
const documentListeners = new Map<string, ((event: TestEvent) => void)[]>();
export const testDocument = {
  createElement: (tag: string) => new Element(tag),
  createElementNS: (_ns: string, tag: string) => new Element(tag),
  addEventListener(type: string, listener: (event: TestEvent) => void): void {
    documentListeners.set(type, [...(documentListeners.get(type) ?? []), listener]);
  },
  removeEventListener(type: string, listener: (event: TestEvent) => void): void {
    documentListeners.set(type, (documentListeners.get(type) ?? []).filter((l) => l !== listener));
  },
  /** Calls the document's listeners of `type`; `path` is the event's composed path. */
  dispatch(type: string, path: readonly unknown[] = []): void {
    const event = { type, composedPath: () => path, stopped: false, prevented: false, stopPropagation() {}, preventDefault() {} };
    for (const listener of documentListeners.get(type) ?? []) listener(event as unknown as TestEvent);
  },
  listeners(type: string): number {
    return documentListeners.get(type)?.length ?? 0;
  },
};

const definitions = new Map<string, unknown>();

// The shim stands in for the browser globals the card reads; their real types are DOM types.
Object.assign(globalThis, {
  HTMLElement,
  customElements: { get: (name: string) => definitions.get(name), define: (name: string, cls: unknown) => definitions.set(name, cls) },
  window: globalThis,
  document: testDocument,
  getComputedStyle: (element: { style: Style }) => element.style,
  requestAnimationFrame: (frame: () => void) => frames.push(frame),
});

/**
 * Lets TanStack's real mountChart run in the shim (test/dist.test.ts): elements get an ownerDocument without a
 * window (no canvas, so text is estimated) whose <template> keeps the SVG markup the host renders instead of
 * parsing it. Returns that markup, newest last; the chart area keeps only the host's controls (legend buttons) and
 * a stand-in root the surface paints focus on.
 */
export function captureChartMarkup(): string[] {
  const markup: string[] = [];
  const roots = new WeakMap<Element, Element>();
  const ownerDocument = {
    defaultView: undefined,
    fonts: undefined,
    addEventListener() {},
    removeEventListener() {},
    createElementNS: (_ns: string, tag: string) => new Element(tag),
    createElement(tag: string) {
      if (tag !== 'template') return new Element(tag);
      const template = { content: { firstElementChild: null } };
      Object.defineProperty(template, 'innerHTML', { set: (html: string) => markup.push(html) });
      return template;
    },
  };
  Object.defineProperty(Element.prototype, 'ownerDocument', { get: () => ownerDocument });
  Object.assign(Element.prototype, {
    addEventListener() {},
    removeEventListener() {},
    // The chart's root, as the SVG surface finds it to paint focus (a synced card paints its cursor on mount).
    querySelector(this: Element, selector: string) {
      if (selector !== 'svg.ts-chart') return null;
      roots.set(this, roots.get(this) ?? new Element('svg', 'ts-chart'));
      return roots.get(this) ?? null;
    },
    querySelectorAll: () => [],
    getBoundingClientRect(this: Element) {
      return { x: 0, y: 0, top: 0, left: 0, width: this.clientWidth, height: 180, right: this.clientWidth, bottom: 180 };
    },
  });
  return markup;
}
