// The card element's lifecycle (src/ui/card.ts) in a minimal DOM (fixtures/dom.ts), with mountChart replaced by a
// recorder (fixtures/tc-recorder.ts) and a fake Home Assistant whose websocket answers can be held back, so the
// races between setConfig, hass updates, the timer and fetches are played in a fixed order.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { Hass, HassConnection, HassEntity } from '../../src/adapters/home-assistant.ts';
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
// Timeouts of a second or more are held for the test to fire (the card's list rebuild); shorter ones run.
const realSetTimeout = globalThis.setTimeout;
const timeouts: { fn: () => void; ms: number }[] = [];
Object.assign(globalThis, {
  setTimeout: (fn: () => void, ms = 0) => {
    if (ms < 1000) return realSetTimeout(fn, ms);
    timeouts.push({ fn, ms });
    return { held: timeouts.length };
  },
});
const fireTimeouts = (): void => {
  for (const t of timeouts.splice(0)) t.fn();
};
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
  connection: HassConnection;
}

/** A forecast subscription of the fake connection. */
interface Subscription {
  message: Message;
  /** Sends an event, also after the card unsubscribed (a late event). */
  send(forecast: unknown): void;
  unsubscribed: number;
}

/** A connection that accepts weather/subscribe_forecast at once (or rejects it with `reject`) and records it. */
function forecastConnection(reject?: (message: Message) => unknown): HassConnection & { subscriptions: Subscription[]; active(): Subscription[] } {
  const subscriptions: Subscription[] = [];
  return {
    subscriptions,
    active: () => subscriptions.filter((s) => !s.unsubscribed),
    subscribeMessage(callback, message) {
      const error = reject?.(message);
      if (error) return Promise.reject(error);
      const s: Subscription = { message, send: (forecast) => callback({ type: message['forecast_type'], forecast }), unsubscribed: 0 };
      subscriptions.push(s);
      return Promise.resolve(() => {
        s.unsubscribed += 1;
      });
    },
  };
}

/**
 * Fake hass that counts websocket requests; `gated`: each answer waits for `hass.waiting[i].release()`.
 * Updates in a test copy it ({...hass, connected: false}), as Home Assistant replaces the object.
 */
function makeHass({ gated = false, states, connection = forecastConnection() }: {
  gated?: boolean;
  states?: Record<string, HassEntity>;
  connection?: HassConnection;
} = {}): TestHass {
  const fake = createFakeHass();
  const hass: TestHass = { ...fake, connected: true, requests: [], waiting: [], connection };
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
  timeouts.length = 0;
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

  it('puts no gap before ° and %, as Home Assistant writes them, and keeps it for other units', () => {
    const states: Record<string, HassEntity> = {
      ...STATES,
      'sensor.rh': { state: '45', attributes: { unit_of_measurement: '%' } },
      'sensor.wind_bearing': { state: '270', attributes: { unit_of_measurement: '°' } },
    };
    const config: CardConfig = { ...A, header: [{ entity: 'sensor.rh' }, { entity: 'sensor.wind_bearing' }, { entity: 'sensor.t' }] };
    const units = (c: ChartGrammarCard): string[] => $(c, '.states').children.map((item) => item.children[1]?.className ?? '?');
    assert.deepEqual(units(card(config, { hass: makeHass({ states }) })), ['tight', 'tight', '']);
    const german = { ...makeHass({ states }), locale: { language: 'de' } };
    assert.deepEqual(units(card(config, { hass: german })), ['', 'tight', '']);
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

describe('card: forecasts', () => {
  const HOURLY = [0, 1, 2].map((h) => ({ datetime: new Date(Date.now() + h * 36e5).toISOString(), temperature: 4 - h, condition: 'rainy' }));
  const DAILY = [0, 1].map((d) => ({ datetime: new Date(Date.now() + d * 864e5).toISOString(), temperature: 6, templow: 1 }));
  const F: CardConfig = {
    span: { length: '48h', start: 'day' },
    data: {
      sky: { forecast: 'weather.home' },
      temp: { forecast: 'weather.home', type: 'hourly', fields: { v: 'temperature' } },
      days: { forecast: 'weather.home', type: 'daily' },
    },
    marks: [{ lineY: { data: 'temp', x: 't', y: 'v' } }],
  };
  const types = (subscriptions: readonly Subscription[]): unknown[] => subscriptions.map((s) => s.message['forecast_type']);

  it('keeps one subscription per entity and type while attached, and draws every forecast without a query', async () => {
    const hass = makeHass();
    const c = card(F, { hass });
    await settled(c);
    const connection = hass.connection as ReturnType<typeof forecastConnection>;
    assert.deepEqual(connection.subscriptions.map((s) => s.message), [
      { type: 'weather/subscribe_forecast', entity_id: 'weather.home', forecast_type: 'hourly' },
      { type: 'weather/subscribe_forecast', entity_id: 'weather.home', forecast_type: 'daily' },
    ]);
    assert.equal(hass.requests.length, 0, 'forecasts need no history query');
    assert.deepEqual(c._data?.['temp'], [], 'nothing before the first forecast');
    connection.subscriptions[0]?.send(HOURLY);
    assert.deepEqual(c._data?.['temp']?.map((r) => r['v']), [4, 3, 2]);
    assert.deepEqual(c._data?.['sky']?.map((r) => r['condition']), ['rainy', 'rainy', 'rainy']);
    connection.subscriptions[1]?.send(DAILY);
    assert.equal(c._data?.['days']?.length, 2);
    assert.equal(hosts.length, 1);
    assert.equal(hosts[0]?.updates, 2, 'drawn again on every forecast');
    assert.equal(hass.requests.length, 0);
  });

  it('ends the subscriptions on detach, ignores their late events, and subscribes again on reattach', async () => {
    const hass = makeHass();
    const c = card(F, { hass });
    await settled(c);
    const connection = hass.connection as ReturnType<typeof forecastConnection>;
    connection.subscriptions[0]?.send(HOURLY);
    const data = c._data;
    c.disconnectedCallback();
    assert.deepEqual(connection.subscriptions.map((s) => s.unsubscribed), [1, 1]);
    connection.subscriptions[0]?.send(HOURLY.slice(0, 1));
    connection.subscriptions[1]?.send(DAILY);
    assert.equal(c._data, data, 'no rebuild after unsubscribing');
    c.connectedCallback();
    assert.deepEqual(types(connection.active()), ['hourly', 'daily']);
    assert.equal(connection.subscriptions.length, 4);
    connection.subscriptions[2]?.send(HOURLY.slice(0, 1));
    assert.deepEqual(c._data?.['temp']?.map((r) => r['v']), [4]);
  });

  it('subscribes again when the connection comes back, without leaking the old subscriptions', async () => {
    const hass = makeHass();
    const c = card(F, { hass });
    await settled(c);
    const connection = hass.connection as ReturnType<typeof forecastConnection>;
    c.hass = { ...hass, connected: false };
    assert.equal(connection.active().length, 2, 'nothing to do while the connection is down');
    c.hass = { ...hass, connected: true };
    assert.deepEqual(connection.subscriptions.map((s) => s.unsubscribed), [1, 1, 0, 0]);
    assert.deepEqual(types(connection.active()), ['hourly', 'daily']);
    c.hass = { ...hass, connected: true };
    assert.equal(connection.subscriptions.length, 4, 'a hass update alone does not resubscribe');
    await settled(c);
  });

  it('follows setConfig: ends subscriptions no longer needed, keeps the others', async () => {
    const hass = makeHass();
    const c = card(F, { hass });
    await settled(c);
    const connection = hass.connection as ReturnType<typeof forecastConnection>;
    connection.subscriptions[1]?.send(DAILY);
    c.setConfig({ ...F, data: { days: { forecast: 'weather.home', type: 'daily' } }, marks: [{ dot: { data: 'days', x: 't', y: 'temperature' } }] });
    await settled(c);
    assert.deepEqual(connection.subscriptions.map((s) => s.unsubscribed), [1, 0]);
    assert.equal(connection.subscriptions.length, 2, 'the daily subscription is kept');
    assert.equal(c._data?.['days']?.length, 2, 'with its latest forecast');
    c.setConfig(A);
    assert.equal(connection.active().length, 0);
  });

  it('shows a failed subscription in the chart area, and as a badge once a chart is drawn', async () => {
    const reject = (m: Message): unknown => (m['forecast_type'] === 'daily' ? { code: 'not_supported', message: 'daily forecasts are not supported' } : null);
    const hass = makeHass({ connection: forecastConnection(reject) });
    const c = card(F, { hass });
    await settled(c);
    await flush();
    assert.equal(hosts.length, 1, 'the rows without the daily forecast are drawn');
    assert.equal($(c, '.badge').hidden, false);
    assert.equal($(c, '.badge').textContent, '⚠ weather.home, daily forecast: daily forecasts are not supported');
    const lone = card({ ...F, data: { days: { forecast: 'weather.home', type: 'daily' } }, marks: [{ dot: { data: 'days', x: 't', y: 'temperature' } }] }, { hass: makeHass({ connection: forecastConnection(reject) }), attach: false });
    await settled(lone);
    lone.connectedCallback();
    await flush();
    assert.match($(lone, '.badge').textContent, /daily forecasts are not supported/);
  });
});

describe('card: list datasets', () => {
  const H = 36e5;
  const hourStart = (k: number): number => Math.floor(Date.now() / H) * H + k * H;
  const prices = (values: readonly number[]): { start: string; value: number }[] => values.map((value, k) => ({ start: new Date(hourStart(k)).toISOString(), value }));
  const priceEntity = (values: readonly number[]): HassEntity => ({ state: String(values[0]), attributes: { friendly_name: 'Price', raw_today: prices(values) } });
  const L: CardConfig = {
    span: { length: '48h', start: 'day' },
    data: {
      p: { list: 'sensor.price', attribute: 'raw_today', fields: { t: 'start', v: 'value' } },
      h: { history: 'sensor.living_room_temperature' },
    },
    marks: [{ lineY: { data: 'p', x: 't', y: 'v' } }],
  };
  const values = (c: ChartGrammarCard): unknown[] => (c._data?.['p'] ?? []).map((r) => r['v']);

  it('rebuilds from the kept answers when a list entity changes: no query, at most once per 30 s', async () => {
    const hass = makeHass();
    const states = { ...hass.states, 'sensor.price': priceEntity([1, 2]) };
    const c = card(L, { hass: { ...hass, states } });
    await settled(c);
    assert.deepEqual(values(c), [1, 2]);
    assert.equal(hass.requests.length, 1);
    // Right after a build: the rebuild waits until 30 s after it, and takes every change until then.
    c.hass = { ...hass, states: { ...states, 'sensor.price': priceEntity([1, 2, 3]) } };
    c.hass = { ...hass, states: { ...states, 'sensor.price': priceEntity([1, 2, 3, 4]) } };
    c.hass = { ...hass, states: { ...states, 'sensor.price': priceEntity([1, 2, 3, 4]), 'sensor.other': { state: '1' } } };
    await flush();
    assert.deepEqual(values(c), [1, 2]);
    assert.equal(timeouts.length, 1, 'one pending rebuild');
    assert.ok(Math.abs((timeouts[0]?.ms ?? 0) - 30e3) < 1000);
    fireTimeouts();
    assert.deepEqual(values(c), [1, 2, 3, 4]);
    assert.equal(hosts[0]?.updates, 1);
    // 30 s after the last build: at once.
    const now = Date.now();
    mock.method(Date, 'now', () => now + 31e3);
    const latest = { ...states, 'sensor.price': priceEntity([5]) };
    c.hass = { ...hass, states: latest };
    await flush();
    assert.deepEqual(values(c), [5]);
    assert.equal(hosts[0]?.updates, 2);
    // Other entities changing (the header, history datasets) do not rebuild.
    c.hass = { ...hass, states: { ...latest, 'sensor.living_room_temperature': { state: '30' } } };
    await flush();
    assert.equal(timeouts.length, 0);
    assert.equal(hosts[0]?.updates, 2);
    assert.equal(hass.requests.length, 1, 'no history query for list changes');
  });

  it('rebuilds state: datasets when their entity changes, without a query', async () => {
    const hass = makeHass();
    const states = { ...hass.states, 'sensor.forecast': { state: '410', attributes: { friendly_name: 'Forecast' } } };
    const c = card({ data: { s: { state: 'sensor.forecast' } }, marks: [{ dot: { data: 's', x: 't', y: 'v' } }] }, { hass: { ...hass, states } });
    await settled(c);
    assert.deepEqual(c._data?.['s']?.map((r) => r['v']), [410]);
    c.hass = { ...hass, states: { ...states, 'sensor.forecast': { state: '425', attributes: { friendly_name: 'Forecast' } } } };
    await flush();
    fireTimeouts();
    assert.deepEqual(c._data?.['s']?.map((r) => r['v']), [425]);
    assert.equal(hass.requests.length, 0, 'current states need no query');
  });

  it('a list change during a fetch is built by that fetch', async () => {
    const hass = makeHass({ gated: true });
    const states = { ...hass.states, 'sensor.price': priceEntity([1]) };
    const c = card(L, { hass: { ...hass, states } });
    await until(() => hass.waiting.length === 1);
    c.hass = { ...hass, states: { ...states, 'sensor.price': priceEntity([7, 8]) } };
    await flush();
    assert.equal(c._data, null, 'no rebuild without answers');
    waiting(hass, 0).release();
    await settled(c);
    assert.deepEqual(values(c), [7, 8]);
  });
});
