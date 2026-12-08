// The card element's lifecycle (src/chart/ui/card.ts) in a minimal DOM (fixtures/dom.ts), with mountChart replaced by a
// recorder (fixtures/tc-recorder.ts) and a fake Home Assistant whose websocket answers can be held back, so the
// races between setConfig, hass updates, the timer and fetches are played in a fixed order.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { Hass, HassConnection, HassEntity } from '../../../src/core/adapters/home-assistant.ts';
import type { CardConfig } from '../../../src/chart/domain/config.ts';
import { durationKey, NO_DURATION } from '../../../src/core/domain/time.ts';
import type { ChartGrammarCard } from '../../../src/chart/ui/card.ts';
import { type Element, focus, runFrames, type ShadowRoot, stats } from '../../fixtures/dom.ts';
import { createFakeHass } from '../../fixtures/fake-hass.js';
import { hosts } from '../../fixtures/tc-recorder.ts';

// src/chart/ui/card.ts gets the recorder for '@tanstack/charts'; everything else (the chart builder too) the real one.
const RECORDER = new URL('../../fixtures/tc-recorder.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tanstack/charts' && context.parentURL?.endsWith('/src/chart/ui/card.ts')) {
      return { url: RECORDER, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { CARD_TAG, CSS_PREFIX } = await import('../../../src/chart/names.ts');
await import('../../../src/chart/index.ts');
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
// Timeouts of a second or more are held for the test to fire (the card's rebuilds); shorter ones run.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const timeouts: { fn: () => void; ms: number }[] = [];
Object.assign(globalThis, {
  setTimeout: (fn: () => void, ms = 0) => {
    if (ms < 1000) return realSetTimeout(fn, ms);
    const held = { fn, ms };
    timeouts.push(held);
    return held;
  },
  clearTimeout: (id: unknown) => {
    const i = timeouts.findIndex((t) => t === id);
    if (i >= 0) timeouts.splice(i, 1);
    else realClearTimeout(id as Parameters<typeof clearTimeout>[0]);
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
      // home-assistant-js-websocket: the commands in flight when the connection drops, and the queued ones.
      [{ type: 'result', success: false, error: { code: 3, message: 'Connection lost' } }, 'Connection lost'],
      [3, 'Connection lost'],
      [{ type: 'result', success: false, error: { code: 'not_found' } }, 'not_found'],
      [{ code: 'unknown_error' }, 'unknown_error'],
      [{ reason: 'odd' }, '{"reason":"odd"}'],
      [{}, 'Unknown error'],
      [7, '7'],
      ['plain text', 'plain text'],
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
    // Other entities changing (a header entity) do not rebuild.
    c.hass = { ...hass, states: { ...latest, 'sensor.bedroom_humidity': { state: '30' } } };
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

  it('rebuilds when an entity an expression reads changes, without a query', async () => {
    const hass = makeHass();
    const limit = (state: string): HassEntity => ({ state, attributes: {} });
    const states = { ...hass.states, 'sensor.price': priceEntity([1, 2, 3]), 'input_number.limit': limit('2') };
    const p = { list: 'sensor.price', attribute: 'raw_today', fields: { t: 'start', v: 'value' }, filter: "d.v <= Number(hass.states['input_number.limit'].state)" };
    const c = card({ ...L, data: { p } }, { hass: { ...hass, states } });
    await settled(c);
    assert.deepEqual(values(c), [1, 2]);
    c.hass = { ...hass, states: { ...states, 'input_number.limit': limit('3') } };
    await flush();
    fireTimeouts();
    assert.deepEqual(values(c), [1, 2, 3]);
    assert.equal(hass.requests.length, 0, 'no history query');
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

describe('card: live history', () => {
  const T = 'sensor.living_room_temperature';
  const LIVE: CardConfig = {
    data: {
      a: { history: T },
      q: { history: T, resample: { every: '1h', func: 'last' } },
      yesterday: { history: T, offset: '-1d' },
      energy: { statistics: 'sensor.house_energy', period: 'hour', stat: 'change' },
    },
    marks: [{ lineY: { data: 'a', x: 't', y: 'v' } }],
  };
  const iso = (t: number): string => new Date(t).toISOString();
  const entity = (state: string, at: number, attributes: Record<string, unknown> = { unit_of_measurement: '°C' }): HassEntity => ({
    state, attributes, last_changed: iso(at), last_updated: iso(at),
  });
  // A card whose hass changes like Home Assistant's: a new states object with the changed entity replaced.
  async function liveCard(config: CardConfig = LIVE) {
    const hass = makeHass();
    let states = { ...hass.states };
    const c = card(config, { hass: { ...hass, states } });
    await settled(c);
    const set = (id: string, st: HassEntity): void => {
      states = { ...states, [id]: st };
      c.hass = { ...hass, states };
    };
    return { c, hass, set };
  }
  const rows = (c: ChartGrammarCard, key: string): Record<string, unknown>[] => (c._data?.[key] ?? []) as Record<string, unknown>[];
  const tail = (c: ChartGrammarCard, key: string, n: number): [number, unknown][] => rows(c, key).slice(-n).map((r) => [Number(r['t']), r['v']]);
  const kept = (c: ChartGrammarCard, id: string): readonly { time: number }[] => c._recorded?.histories.get(durationKey(NO_DURATION))?.[id] ?? [];

  it('appends new states of a history entity and redraws without a query, at most once per 10 s', async () => {
    const { c, hass, set } = await liveCard();
    const now = Date.now();
    set(T, entity('30.5', now + 1000));
    set(T, entity('31', now + 2000));
    await flush();
    assert.equal(timeouts.length, 1, 'one pending rebuild for both changes');
    assert.ok(Math.abs((timeouts[0]?.ms ?? 0) - 10e3) < 1000);
    mock.method(Date, 'now', () => now + 11e3);
    fireTimeouts();
    assert.deepEqual(tail(c, 'a', 3), [[now + 1000, 30.5], [now + 2000, 31], [now + 11e3, 31]], 'both states, the last held until now');
    assert.equal(c._range?.now, now + 11e3, 'the window moved on to now');
    assert.equal(rows(c, 'q').at(-1)?.['v'], 31, 'resampled from the new states too');
    assert.ok(rows(c, 'yesterday').length > 0 && !rows(c, 'yesterday').some((r) => r['v'] === 30.5 || r['v'] === 31), 'an offset dataset keeps its answer');
    assert.equal(hass.requests.length, 3, 'history twice (two offsets) and statistics once, at the fetch only');
    assert.equal(hosts[0]?.updates, 1);
    // 10 s after the rebuild: the next change is drawn at once.
    mock.method(Date, 'now', () => now + 22e3);
    set(T, entity('32', now + 21e3));
    await flush();
    assert.deepEqual(tail(c, 'a', 2), [[now + 21e3, 32], [now + 22e3, 32]]);
  });

  it('adds no duplicate points: states already recorded or with nothing a dataset reads changed', async () => {
    const { c, set } = await liveCard();
    const now = Date.now();
    const last = kept(c, T).at(-1) as { time: number; state: unknown };
    set(T, entity(String(last.state), last.time)); // the state the fetch already has
    set(T, entity('25', last.time - 1)); // older than the last recorded state
    set(T, entity(String(last.state), now + 1000, { unit_of_measurement: '°C', battery: 80 })); // an attribute only
    mock.method(Date, 'now', () => now + 11e3);
    fireTimeouts();
    assert.equal(kept(c, T).at(-1), last, 'nothing appended');
    assert.equal(c._range?.now, now + 11e3, 'the rebuild ran');
  });

  it('appends attribute changes to datasets reading that attribute', async () => {
    const config: CardConfig = { data: { target: { history: 'humidifier.bedroom', attribute: 'humidity' } }, marks: [{ lineY: { x: 't', y: 'v' } }] };
    const { c, set } = await liveCard(config);
    const now = Date.now();
    const attributes = { ...c._hass?.states?.['humidifier.bedroom']?.attributes, humidity: 62 };
    set('humidifier.bedroom', { ...entity(String(c._hass?.states?.['humidifier.bedroom']?.state), now + 1000, attributes) });
    mock.method(Date, 'now', () => now + 11e3);
    fireTimeouts();
    assert.deepEqual(tail(c, 'target', 2), [[now + 1000, 62], [now + 11e3, 62]]);
  });

  it('keeps only the history of the window as it moves on, so memory does not grow', async () => {
    const { c, set } = await liveCard({ data: { a: { history: T } }, marks: [{ lineY: { x: 't', y: 'v' } }], refresh: false });
    const start = Date.now();
    const lengths: number[] = [];
    // Two days of a new state every 10 minutes, a rebuild after each.
    for (let k = 1; k <= 288; k += 1) {
      const t = start + k * 6e5;
      mock.method(Date, 'now', () => t + 11e3);
      set(T, entity(String(20 + (k % 7) / 10), t));
      await flush(); // the rebuild is due at once: 10 s after the last one have passed
      lengths.push(kept(c, T).length);
    }
    const history = kept(c, T);
    const windowStart = c._range?.start ?? 0;
    assert.equal(windowStart, start + 288 * 6e5 + 11e3 - 864e5, 'the window moved on with the rebuilds');
    assert.ok(Number(history[0]?.time) <= windowStart && Number(history[1]?.time) > windowStart, 'the state at the window start, then the window');
    assert.ok(Math.max(...lengths) > 144, 'the states of the first fetch and the new ones');
    assert.deepEqual([...new Set(lengths.slice(150))], [145], 'then a day of states, every 10 minutes, and the one at the start');
    assert.equal(Number(rows(c, 'a')[0]?.['t']), windowStart);
  });

  it('brings a list rebuild forward for a history change; live: false redraws on no entity change', async () => {
    const H = 36e5;
    const prices = { state: '1', attributes: { raw_today: [{ start: new Date(Math.floor(Date.now() / H) * H).toISOString(), value: 1 }] } };
    const config: CardConfig = { ...LIVE, data: { ...LIVE.data, p: { list: 'sensor.price', attribute: 'raw_today', fields: { t: 'start', v: 'value' } } } };
    const { c, set } = await liveCard(config);
    set('sensor.price', { ...prices, attributes: { raw_today: [] } });
    await flush();
    assert.ok(Math.abs((timeouts[0]?.ms ?? 0) - 30e3) < 1000);
    set(T, entity('30', Date.now()));
    await flush();
    assert.equal(timeouts.length, 1);
    assert.ok(Math.abs((timeouts[0]?.ms ?? 0) - 10e3) < 1000, 'the pending rebuild comes 10 s after the last build');
    fireTimeouts();
    assert.deepEqual(rows(c, 'p'), [], 'the list change is built by it too');
    const off = await liveCard({ ...config, live: false });
    off.set(T, entity('30', Date.now() + 1000));
    off.set('sensor.price', prices);
    await flush();
    assert.equal(timeouts.length, 0);
    assert.equal(off.c._liveStates.length, 0);
  });

  it('appends the states seen during a fetch that its answer lacks, when it settles', async () => {
    const hass = makeHass({ gated: true });
    let states = { ...hass.states };
    const c = card({ data: { a: { history: T } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, { hass: { ...hass, states } });
    await until(() => hass.waiting.length === 1);
    const now = Date.now();
    states = { ...states, [T]: entity('33', now + 1000) };
    c.hass = { ...hass, states };
    mock.method(Date, 'now', () => now + 5000);
    waiting(hass, 0).release();
    await settled(c);
    assert.deepEqual(tail(c, 'a', 2), [[now + 1000, 33], [now + 5000, 33]]);
    assert.equal(c._range?.now, now + 5000);
    await flush();
    assert.equal(timeouts.length, 0, 'nothing left for a rebuild');
    assert.equal(hosts[0]?.updates, 0, 'drawn once');
  });

  it('moves the window to a state newer than the browser clock, and drops pending states when a first fetch fails', async () => {
    const { c, set } = await liveCard({ data: { a: { history: T } }, marks: [{ lineY: { x: 't', y: 'v' } }] });
    const now = Date.now();
    mock.method(Date, 'now', () => now + 11e3);
    set(T, entity('34', now + 15e3)); // Home Assistant's clock 4 s ahead
    await flush();
    assert.equal(c._range?.now, now + 15e3);
    assert.deepEqual(tail(c, 'a', 1), [[now + 15e3, 34]]);
    const failing = makeHass({ gated: true });
    const f = card({ data: { a: { history: T } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, { hass: failing });
    await until(() => failing.waiting.length === 1);
    f.hass = { ...failing, states: { ...failing.states, [T]: entity('35', now + 1000) } };
    assert.equal(f._liveStates.length, 1);
    failing.waiting[0]?.fail(new Error('Recorder not ready'));
    await settled(f);
    assert.equal(f._liveStates.length, 0, 'the next fetch has them');
  });
});


describe('card: accessibility', () => {
  /** The options of the chart host (the card's latest mount or update). */
  const options = (): { ariaLabel?: string; ariaDescription?: string } => (hosts.at(-1)?.options ?? {}) as { ariaLabel?: string; ariaDescription?: string };
  const table = (c: ChartGrammarCard): { caption: string; head: string[]; rows: string[][] } => {
    const nodes = $(c, '.table').descendants();
    const texts = (tag: string, under: Element[]): string[] => under.filter((n) => n.tagName === tag).map((n) => n.textContent);
    const body = nodes.find((n) => n.tagName === 'TBODY');
    return {
      caption: texts('CAPTION', nodes)[0] ?? '',
      head: texts('TH', nodes.find((n) => n.tagName === 'THEAD')?.descendants() ?? []),
      rows: (body?.children ?? []).map((tr) => tr.children.map((cell) => cell.textContent)),
    };
  };
  const press = (c: ChartGrammarCard): void => {
    $(c, '.table-toggle').dispatch('click');
  };

  it('names and describes the chart on every draw, in the language of the profile', async () => {
    const hass = makeHass();
    const c = card(A, { hass });
    await settled(c);
    assert.equal(options().ariaLabel, 'Chart');
    assert.match(options().ariaDescription ?? '', /^Last 24 hours\. Living room temperature: [\d.]+ to [\d.]+ °C, now [\d.]+ °C\.$/);
    const updates = hosts[0]?.updates;
    c.hass = { ...hass };
    assert.equal(hosts[0]?.updates, updates, 'no redraw, no new description, without new data');
    c.setConfig({ ...A, name: 'Salon' });
    c.hass = { ...hass, locale: { language: 'pl' } };
    await settled(c);
    assert.equal(options().ariaLabel, 'Salon');
    assert.match(options().ariaDescription ?? '', /^Ostatnie 24 godziny\. Living room temperature: od [\d,]+ do [\d,]+ °C, teraz [\d,]+ °C\.$/);
  });

  it('takes a fixed description, or none', async () => {
    const fixed = card({ ...A, accessibility: { description: 'Salon: temperatura' } }, { hass: makeHass() });
    await settled(fixed);
    assert.equal(options().ariaDescription, 'Salon: temperatura');
    const none = card({ ...A, accessibility: { description: false } }, { hass: makeHass() });
    await settled(none);
    assert.equal('ariaDescription' in options(), false);
  });

  it('a button over a drawn chart switches to its table in place, and back', async () => {
    const c = card({ ...A, name: 'Salon' }, { hass: makeHass({ gated: true }) });
    assert.equal($(c, '.table-toggle').hidden, true, 'no button before a chart');
    press(c);
    assert.equal($(c, '.table').hidden, true, 'nothing to show yet');
    await until(() => (c._hass as TestHass).waiting.length === 1);
    waiting(c._hass as TestHass, 0).release();
    await settled(c);
    const toggle = $(c, '.table-toggle');
    assert.equal(toggle.hidden, false);
    assert.equal(toggle.getAttribute('aria-label'), 'Data table');
    assert.equal(toggle.title, 'Data table');
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    press(c);
    assert.equal(toggle.getAttribute('aria-pressed'), 'true');
    assert.equal($(c, '.chart').hidden, true);
    assert.equal($(c, '.table').hidden, false);
    assert.equal($(c, '.table').style.height, '180px', 'as high as the chart');
    assert.equal($(c, '.table').getAttribute('aria-labelledby'), 'table-caption');
    const { caption, head, rows } = table(c);
    assert.equal(caption, 'Salon · Last 24 hours');
    assert.deepEqual(head, ['Time', 'Living room temperature (°C)']);
    assert.ok(rows.length > 5, `${rows.length} rows`);
    assert.match(rows.at(-1)?.[0] ?? '', /\d/);
    assert.equal(hosts.length, 1, 'the chart host stays');
    press(c);
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    assert.equal($(c, '.chart').hidden, false);
    assert.equal($(c, '.table').hidden, true);
    assert.equal($(c, '.table').children.length, 0);
  });

  it('Escape in the table brings the chart back and focuses the button', async () => {
    const c = card(A, { hass: makeHass() });
    await settled(c);
    const ignored = $(c, '.table').dispatch('keydown', { key: 'Escape' });
    assert.equal(ignored.stopped, false, 'nothing to close');
    press(c);
    assert.equal($(c, '.table').dispatch('keydown', { key: 'Enter' }).stopped, false);
    assert.equal($(c, '.table').hidden, false);
    const escape = $(c, '.table').dispatch('keydown', { key: 'Escape' });
    assert.equal(escape.stopped, true);
    assert.equal($(c, '.table').hidden, true);
    assert.equal($(c, '.table-toggle').getAttribute('aria-pressed'), 'false');
    assert.equal(focus.element, $(c, '.table-toggle'));
    press(c);
    $(c, '.table-toggle').dispatch('keydown', { key: 'Escape' });
    assert.equal($(c, '.table').hidden, true, 'Escape on the pressed button too');
  });

  it('a draw while the table is open redraws it where it was scrolled; setConfig shows the chart', async () => {
    const hass = makeHass();
    const c = card(A, { hass });
    await settled(c);
    press(c);
    const before = $(c, '.table').children[0];
    $(c, '.table').scrollTop = 120;
    await c._refresh();
    assert.notEqual($(c, '.table').children[0], before, 'redrawn from the new build');
    assert.equal($(c, '.table').scrollTop, 120);
    c.setConfig(B);
    await settled(c);
    assert.equal($(c, '.table').hidden, true);
    assert.equal($(c, '.chart').hidden, false);
    assert.equal($(c, '.table-toggle').getAttribute('aria-pressed'), 'false');
  });

  it('table: false has no button; a low chart gets a table of 150 px; a definition its points', async () => {
    const off = card({ ...A, accessibility: { table: false } }, { hass: makeHass() });
    await settled(off);
    assert.equal($(off, '.table-toggle').hidden, true);
    assert.equal($(off, '.header').className, 'header');
    const low = card({ ...A, name: 'x', height: 72 }, { hass: makeHass() });
    await settled(low);
    assert.equal($(low, '.header').className, 'header with-actions');
    press(low);
    assert.equal($(low, '.table').style.height, '150px');
    const definition = card({ data: A.data, definition: "return {marks: [tc.dot(data.a, {x: 't', y: 'v'})]}" }, { hass: makeHass() });
    await settled(definition);
    press(definition);
    assert.deepEqual(table(definition).rows, [['No data']], 'the recorder host has no scene');
  });

  it('puts the corner in the header row, or over the chart without a header', async () => {
    const headless = card(A, { hass: makeHass() });
    assert.equal($(headless, '.actions').className, 'actions overlay');
    assert.equal($(headless, '.table').className, 'table overlay');
    const titled = card({ ...A, icon: 'mdi:thermometer' }, { hass: makeHass() });
    assert.equal($(titled, '.actions').className, 'actions');
    assert.equal($(titled, '.table').className, 'table');
  });
});
