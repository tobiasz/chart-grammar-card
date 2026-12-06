// The card element's lifecycle (src/ui/card.ts) in a minimal DOM (fixtures/dom.ts), with mountChart replaced by a
// recorder (fixtures/tc-recorder.ts) and a fake Home Assistant whose websocket answers can be held back, so the
// races between setConfig, hass updates, the timer and fetches are played in a fixed order.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { Hass, HassEntity } from '../../src/adapters/home-assistant.ts';
import type { CardConfig } from '../../src/domain/config.ts';
import type { ChartGrammarCard } from '../../src/ui/card.ts';
import { type Element, runFrames, type ShadowRoot, stats } from '../fixtures/dom.ts';
import { createFakeHass } from '../fixtures/fake-hass.js';
import { hosts } from '../fixtures/tc-recorder.ts';

// src/ui/card.ts gets the recorder for '@tanstack/charts'; everything else (the chart builder too) the real package.
const RECORDER = new URL('../fixtures/tc-recorder.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tanstack/charts' && context.parentURL?.endsWith('/src/ui/card.ts')) {
      return { url: RECORDER, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { CARD_TAG, CSS_PREFIX } = await import('../../src/names.ts');
await import('../../src/index.ts');
const Card = customElements.get(CARD_TAG) as typeof ChartGrammarCard;

// Interval timers the test fires by hand (the card's refresh timer).
const intervals = new Map<unknown, { fn: () => void; ms: number }>();
let nextTimer = 1;
Object.assign(globalThis, {
  setInterval: (fn: () => void, ms: number) => {
    intervals.set(nextTimer, { fn, ms });
    return nextTimer++;
  },
  clearInterval: (id: unknown) => intervals.delete(id),
});
const timerOf = (card: ChartGrammarCard): { fn: () => void; ms: number } | undefined => intervals.get(card._timer);
const tick = (card: ChartGrammarCard): void => {
  const timer = timerOf(card);
  assert.ok(timer, 'the card has a timer');
  timer.fn();
};

const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i++) await flush();
  assert.ok(condition(), `not reached: ${condition}`);
}
// Resolves when the card has served its latest data request.
const settled = (card: ChartGrammarCard): Promise<void> => card._loading ?? Promise.resolve();

type Message = Readonly<Record<string, unknown>>;
interface TestHass extends Hass {
  states: Record<string, HassEntity>;
  connected: boolean;
  requests: Message[];
  waiting: { release(): void; fail(e: unknown): void }[];
}

/**
 * Fake hass that counts websocket requests; `gated`: each answer waits for `hass.waiting[i].release()`.
 * Updates in a test copy it ({...hass, connected: false}), as Home Assistant replaces the object.
 */
function makeHass({ gated = false, states }: { gated?: boolean; states?: Record<string, HassEntity> } = {}): TestHass {
  const fake = createFakeHass();
  const hass: TestHass = { ...fake, connected: true, requests: [], waiting: [] };
  if (states) hass.states = states;
  hass.callWS = (msg) => {
    hass.requests.push(msg);
    if (!gated) return fake.callWS(msg);
    return new Promise((resolve, reject) => {
      hass.waiting.push({ release: () => { fake.callWS(msg).then(resolve, reject); }, fail: reject });
    });
  };
  return hass;
}
const waiting = (hass: TestHass, i: number): { release(): void } => hass.waiting[i] ?? assert.fail(`no request ${i} waiting`);

const cards: ChartGrammarCard[] = [];
function card(config: CardConfig, { hass, attach = true }: { hass?: Hass; attach?: boolean } = {}): ChartGrammarCard {
  const c = new Card();
  cards.push(c);
  c.setConfig(config);
  if (hass) c.hass = hass;
  if (attach) c.connectedCallback();
  return c;
}
// The card runs on the shim, so its shadow root is the shim's.
const $ = (c: ChartGrammarCard, selector: string): Element => {
  const node = (c.shadowRoot as unknown as ShadowRoot | null)?.querySelector(selector);
  assert.ok(node, `no ${selector}`);
  return node;
};
const header = (c: ChartGrammarCard): string[][] => $(c, '.states').children.map((item) => item.children.map((node) => node.textContent));

const A: CardConfig = { data: { a: { history: 'sensor.living_room_temperature' } }, marks: [{ lineY: { data: 'a', x: 't', y: 'v' } }] };
const B: CardConfig = { data: { b: { history: 'sensor.bedroom_temperature' } }, marks: [{ lineY: { data: 'b', x: 't', y: 'v' } }] };
const STATES: Record<string, HassEntity> = {
  'sensor.t': { state: '21.56', attributes: { unit_of_measurement: '°C', friendly_name: 'Living room' } },
  'climate.x': { state: 'heat', attributes: { current_temperature: 21.44, friendly_name: 'Heat pump' } },
};

beforeEach(() => {
  hosts.length = 0;
  mock.method(console, 'error', () => {});
});
afterEach(() => {
  for (const c of cards.splice(0)) c.disconnectedCallback();
  intervals.clear();
  mock.restoreAll();
  assert.equal(hosts.filter((h) => !h.destroyed).length, 0, 'every host destroyed on disconnect');
  assert.equal(hosts.reduce((n, h) => n + h.lateUpdates, 0), 0, 'no update after destroy');
});

describe('card: data requests', () => {
  it('a config change during a fetch drops the stale rows and fetches again for the new config', async () => {
    const hass = makeHass({ gated: true });
    const c = card(A, { hass });
    await until(() => hass.waiting.length === 1);
    c.setConfig(B); // the editor: dataset renamed while A is loading
    await flush();
    assert.equal(hass.waiting.length, 1, 'one fetch at a time');
    waiting(hass, 0).release();
    await until(() => hass.waiting.length === 2);
    assert.equal(hosts.length, 0, 'the rows of A were not drawn with config B');
    assert.doesNotMatch($(c, '.chart').textContent, /no dataset/);
    waiting(hass, 1).release();
    await settled(c);
    assert.deepEqual(Object.keys(c._data ?? {}), ['b']);
    assert.equal(hosts.length, 1);
    assert.equal($(c, '.chart').className, 'chart');
    assert.deepEqual(hass.requests.map((m) => m['entity_ids']), [['sensor.living_room_temperature'], ['sensor.bedroom_temperature']]);
  });

  it('a theme change right before setConfig does not draw the old rows with the new config', async () => {
    const hass = makeHass({ gated: true });
    const c = card(A, { hass });
    await until(() => hass.waiting.length === 1);
    waiting(hass, 0).release();
    await settled(c);
    assert.equal(hosts.length, 1);
    c.hass = { ...hass, themes: { theme: 'noc', darkMode: true } };
    c.setConfig(B);
    runFrames();
    assert.equal(hosts.length, 1, 'nothing mounted from the rows of A');
    assert.equal($(c, '.chart').className, 'chart', 'no "no dataset" error');
    await until(() => hass.waiting.length === 2);
    waiting(hass, 1).release();
    await settled(c);
    assert.equal(hosts.length, 2);
    assert.equal($(c, '.chart').className, 'chart');
  });

  it('a theme change redraws the chart in place with the theme variables', async () => {
    const c = card(A, { hass: makeHass() });
    await settled(c);
    c.style.setProperty(`${CSS_PREFIX}-palette`, '#123456, #abcdef');
    assert.ok(c._hass);
    c.hass = { ...c._hass, themes: { theme: 'noc', darkMode: true } };
    runFrames();
    assert.equal(hosts.length, 1);
    assert.equal(hosts[0]?.updates, 1);
  });

  it('refresh: default 5 min, at least 10 s, false = no timer', () => {
    const interval = (refresh: CardConfig['refresh']): number | null => timerOf(card({ ...A, refresh }, { hass: makeHass() }))?.ms ?? null;
    assert.equal(interval(undefined), 3e5);
    assert.equal(interval('30s'), 3e4);
    assert.equal(interval('0s'), 1e4);
    assert.equal(interval('1s'), 1e4);
    assert.equal(interval(false), null);
  });

  it('timer ticks skip while offline or fetching; the connection coming back refreshes', async () => {
    const hass = makeHass({ gated: true });
    const c = card(A, { hass });
    await until(() => hass.waiting.length === 1);
    tick(c);
    await flush();
    assert.equal(hass.requests.length, 1, 'a tick does not interrupt the running fetch');
    waiting(hass, 0).release();
    await settled(c);
    c.hass = { ...hass, connected: false };
    tick(c);
    await flush();
    assert.equal(hass.requests.length, 1, 'no fetch while offline');
    c.hass = { ...hass, connected: true };
    await until(() => hass.requests.length === 2);
    waiting(hass, 1).release();
    await settled(c);
    tick(c);
    await until(() => hass.requests.length === 3);
    waiting(hass, 2).release();
    await settled(c);
    assert.equal(hosts.length, 1);
    assert.equal(hosts[0]?.updates, 2);
  });
});

describe('card: chart host', () => {
  it('destroys the host on setConfig and on disconnect, and mounts again on reconnect', async () => {
    const hass = makeHass();
    const c = card(A, { hass });
    await settled(c);
    for (let i = 0; i < 5; i++) {
      c.setConfig({ ...A, name: `A${i}` });
      await settled(c);
    }
    assert.deepEqual(hosts.map((h) => h.destroyed), [true, true, true, true, true, false]);
    const requests = hass.requests.length;
    c.disconnectedCallback();
    assert.ok(hosts.every((h) => h.destroyed));
    assert.equal(c._timer, null);
    c.connectedCallback();
    assert.equal(hosts.length, 7, 'mounted again from the kept rows');
    assert.equal(hass.requests.length, requests, 'rows still fresh: no fetch');
    assert.ok(timerOf(c));
  });

  it('starts the timer and mounts the chart only while attached', async () => {
    const hass = makeHass();
    const c = card(A, { hass, attach: false });
    await settled(c);
    assert.equal(c._timer, null, 'no timer while detached');
    assert.equal(hosts.length, 0, 'rows kept, nothing mounted while detached');
    c.connectedCallback();
    assert.ok(timerOf(c));
    assert.equal(hosts.length, 1);
    assert.equal(hass.requests.length, 1);
  });

  it('refreshes on reattachment when the rows are older than the refresh interval', async () => {
    const hass = makeHass();
    const c = card({ ...A, refresh: '1min' }, { hass });
    await settled(c);
    c.disconnectedCallback();
    const now = Date.now();
    mock.method(Date, 'now', () => now + 61e3);
    c.connectedCallback();
    assert.equal(hosts.length, 2, 'the kept chart at once');
    await settled(c);
    assert.equal(hass.requests.length, 2);
    assert.equal(hosts[1]?.updates, 1, 'then updated with fresh rows');
  });

  it('a failed refresh keeps the chart and shows a badge; the next success clears it', async () => {
    const hass = makeHass();
    const c = card(A, { hass });
    await settled(c);
    const answer = hass.callWS;
    hass.callWS = () => Promise.reject({ code: 'home_assistant_error', message: 'Recorder not ready' });
    await c._refresh();
    assert.equal(hosts.length, 1);
    assert.equal(hosts[0]?.destroyed, false);
    assert.equal($(c, '.chart').className, 'chart');
    assert.equal($(c, '.badge').hidden, false);
    assert.match($(c, '.badge').textContent, /Recorder not ready/);
    hass.callWS = answer;
    await c._refresh();
    assert.equal($(c, '.badge').hidden, true);
    assert.equal(hosts[0]?.updates, 1);
  });

  it('without a chart, shows websocket errors as text (not [object Object])', async () => {
    const cases: [unknown, string][] = [
      [{ code: 3, message: 'Connection lost' }, 'Connection lost'],
      [3, '3'],
      [{ code: 'unknown_error' }, 'unknown_error'],
      [new Error('boom'), 'boom'],
    ];
    for (const [rejection, text] of cases) {
      const c = card(A, { hass: { ...makeHass(), callWS: () => Promise.reject(rejection) } });
      await settled(c);
      assert.equal($(c, '.chart').className, 'chart error');
      assert.equal($(c, '.chart').textContent, `${CARD_TAG}: ${text}`);
      assert.equal($(c, '.badge').hidden, true);
    }
    assert.equal(hosts.length, 0);
  });
});

describe('card: header', () => {
  it('unit from the entity state, none for an attribute (never "false"), explicit unit wins', () => {
    const c = card({
      ...A,
      header: [
        { entity: 'climate.x', attribute: 'current_temperature', name: 'inside' },
        { entity: 'climate.x', attribute: 'current_temperature', unit: '°C' },
        { entity: 'sensor.t' },
        { entity: 'sensor.missing' },
      ],
    }, { hass: makeHass({ states: STATES }) });
    assert.deepEqual(header(c), [
      ['21.4', '', 'inside'],
      ['21.4', '°C', 'Heat pump'],
      ['21.6', '°C', 'Living room'],
      ['–', '', 'sensor.missing'],
    ]);
  });

  it('a broken transform shows in its item and does not stop the first fetch', async () => {
    const hass = makeHass({ states: STATES });
    const c = card({
      ...A,
      header: [
        { entity: 'sensor.t', transform: 'v.toFixed(' }, // syntax error
        { entity: 'sensor.t', transform: 'v.no.such' }, // TypeError when run
        { entity: 'sensor.t', transform: 'v * 2', name: 'double' },
        { name: 'no entity' },
      ],
    }, { hass });
    await settled(c);
    assert.equal(hass.requests.length, 1);
    assert.equal(hosts.length, 1);
    const items = $(c, '.states').children;
    assert.deepEqual(items.map((item) => item.className), ['state failed', 'state failed', 'state', 'state failed']);
    assert.match(header(c)[0]?.[2] ?? '', /^Living room: transform "v\.toFixed\(": /);
    assert.match(header(c)[1]?.[2] ?? '', /^Living room: transform: /);
    assert.deepEqual(header(c)[2], ['43.1', '°C', 'double']);
    assert.match(header(c)[3]?.[2] ?? '', /^no entity: header item needs `entity:`/);
  });

  it('unchanged header states do not touch the DOM; a change updates the item in place', () => {
    const hass = makeHass({ states: STATES });
    const c = card({ ...A, header: [{ entity: 'sensor.t', transform: 'v * 2' }, { entity: 'climate.x' }] }, { hass });
    const value = $(c, '.states').children[0]?.children[0];
    assert.ok(value);
    value.textContent = 'sentinel';
    const created = stats.created;
    for (let i = 0; i < 1000; i++) {
      c.hass = { ...hass, states: { ...hass.states, 'sensor.other': { state: String(i), attributes: {} } } };
    }
    assert.equal(value.textContent, 'sentinel', 'not re-rendered');
    c.hass = { ...hass, states: { ...hass.states, 'sensor.t': { state: '30', attributes: { unit_of_measurement: '°C' } } } };
    assert.equal(value.textContent, '60');
    assert.equal(stats.created, created, 'no DOM nodes created by hass updates');
  });

  it('icon_color is cleared when removed from the config', () => {
    const c = card({ ...A, icon: 'mdi:fire', icon_color: '#fbbf24' });
    assert.equal(c.style.getPropertyValue(`${CSS_PREFIX}-icon-color`), '#fbbf24');
    c.setConfig({ ...A, icon: 'mdi:fire' });
    assert.equal(c.style.getPropertyValue(`${CSS_PREFIX}-icon-color`), '');
  });
});
