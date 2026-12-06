// Just enough DOM to run src/card.js in Node (test/card.test.js): a custom element registry, a shadow root built
// from the card's template (a flat list of elements, found by tag or by class), text, attributes, classes,
// inline style (also what getComputedStyle reads) and requestAnimationFrame as a queue the test runs by hand.

export const stats = { created: 0 };
export const frames = [];

/** Runs the queued animation frames. */
export function runFrames() {
  for (const frame of frames.splice(0)) frame();
}

class Style {
  display = '';
  #props = new Map();
  setProperty(name, value) {
    this.#props.set(name, String(value));
  }
  removeProperty(name) {
    this.#props.delete(name);
  }
  getPropertyValue(name) {
    return this.#props.get(name) ?? '';
  }
}

export class Element {
  children = [];
  attributes = {};
  style = new Style();
  hidden = false;
  title = '';
  clientWidth = 500;
  #text = '';

  constructor(tag, className = '') {
    this.tagName = tag.toUpperCase();
    this.className = className;
    stats.created += 1;
  }

  get textContent() {
    return this.#text + this.children.map((child) => child.textContent).join('');
  }
  set textContent(value) {
    this.#text = value == null ? '' : String(value);
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this.#text = '';
    this.children = nodes;
  }
}

class ShadowRoot {
  nodes = [];
  set innerHTML(html) {
    this.nodes = [...html.matchAll(/<([a-z][\w-]*)([^>]*)>/g)].map(([, tag, attributes]) => {
      const element = new Element(tag, /\bclass="([^"]*)"/.exec(attributes)?.[1] ?? '');
      element.hidden = /\shidden\b/.test(attributes);
      return element;
    });
  }
  querySelector(selector) {
    const matches = selector.startsWith('.')
      ? (element) => element.className.split(/\s+/).includes(selector.slice(1))
      : (element) => element.tagName === selector.toUpperCase();
    return this.nodes.find(matches) ?? null;
  }
}

globalThis.HTMLElement = class HTMLElement {
  style = new Style();
  shadowRoot = null;
  attachShadow() {
    this.shadowRoot = new ShadowRoot();
    return this.shadowRoot;
  }
};

const definitions = new Map();
globalThis.customElements = { get: (name) => definitions.get(name), define: (name, cls) => definitions.set(name, cls) };
globalThis.window = globalThis;
globalThis.document = { createElement: (tag) => new Element(tag) };
globalThis.getComputedStyle = (element) => element.style;
globalThis.requestAnimationFrame = (frame) => frames.push(frame);
