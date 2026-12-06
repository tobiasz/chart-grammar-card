// Just enough DOM to run the card element in Node (test/ui/card.test.ts, test/dist.test.ts): a custom element
// registry, a shadow root built from the card's template (a flat list of elements, found by tag or by class), text,
// attributes, classes, inline style (also what getComputedStyle reads), event listeners (`dispatch` calls them, a
// listener may stop the event going on to `stopped`), focus (`focus.element`) and requestAnimationFrame as a queue
// the test runs by hand.

export const stats = { created: 0 };
export const frames: (() => void)[] = [];
/** The element focused last (element.focus()). */
export const focus: { element: Element | null } = { element: null };

/** A test event: its type and key, and whether a listener stopped it. */
export interface TestEvent {
  type: string;
  key?: string;
  stopped: boolean;
  stopPropagation(): void;
  preventDefault(): void;
}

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
    this.children = [];
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes[name] = String(value);
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  append(...nodes: Element[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: Element[]): void {
    this.#text = '';
    this.children = nodes;
  }
  addEventListener(type: string, listener: (event: TestEvent) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }
  removeEventListener(type: string, listener: (event: TestEvent) => void): void {
    this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter((l) => l !== listener));
  }
  /** Calls the listeners of `type` with an event (Escape: {key: 'Escape'}); returns the event. */
  dispatch(type: string, init: { key?: string } = {}): TestEvent {
    const event: TestEvent = { type, ...init, stopped: false, stopPropagation() { event.stopped = true; }, preventDefault() {} };
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
    return event;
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

class HTMLElement {
  style = new Style();
  shadowRoot: ShadowRoot | null = null;
  attachShadow(): ShadowRoot {
    this.shadowRoot = new ShadowRoot();
    return this.shadowRoot;
  }
}

const definitions = new Map<string, unknown>();

// The shim stands in for the browser globals the card reads; their real types are DOM types.
Object.assign(globalThis, {
  HTMLElement,
  customElements: { get: (name: string) => definitions.get(name), define: (name: string, cls: unknown) => definitions.set(name, cls) },
  window: globalThis,
  document: { createElement: (tag: string) => new Element(tag) },
  getComputedStyle: (element: { style: Style }) => element.style,
  requestAnimationFrame: (frame: () => void) => frames.push(frame),
});

/**
 * Lets TanStack's real mountChart run in the shim (test/dist.test.ts): elements get an ownerDocument without a
 * window (no canvas, so text is estimated) whose <template> keeps the SVG markup the host renders instead of
 * parsing it. Returns that markup, newest last; the chart area itself stays empty.
 */
export function captureChartMarkup(): string[] {
  const markup: string[] = [];
  const ownerDocument = {
    defaultView: undefined,
    fonts: undefined,
    addEventListener() {},
    removeEventListener() {},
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
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect(this: Element) {
      return { x: 0, y: 0, top: 0, left: 0, width: this.clientWidth, height: 180, right: this.clientWidth, bottom: 180 };
    },
  });
  return markup;
}
