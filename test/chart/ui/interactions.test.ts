// The card's interactions (src/chart/ui/card.ts, src/chart/ui/interactions.ts) in the minimal DOM, over a recorded
// chart host that lays its definitions out as scenes: more-info on a click, a tap and Enter; zoom by wheel, brush,
// double click and the reset button, kept across refreshes; the legend hiding series; sync groups following the chart
// host.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { ChartPoint } from '@tanstack/charts';
import type { Hass } from '../../../src/core/adapters/home-assistant.ts';
import type { LegendControl } from '../../../src/chart/adapters/tanstack/legend.ts';
import type { CardConfig } from '../../../src/chart/domain/config.ts';
import type { ChartGrammarCard } from '../../../src/chart/ui/card.ts';
import { dispatched, type Element, runFrames, type ShadowRoot, type TestEvent, testDocument } from '../../fixtures/dom.ts';
import { createFakeHass } from '../../fixtures/fake-hass.js';
import { hosts, type RecordedHost, recorder } from '../../fixtures/tc-recorder.ts';

const RECORDER = new URL('../../fixtures/tc-recorder.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tanstack/charts' && context.parentURL?.endsWith('/src/chart/ui/card.ts')) return { url: RECORDER, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { CARD_TAG } = await import('../../../src/chart/names.ts');
await import('../../../src/chart/index.ts');
const { syncGroups } = await import('../../../src/chart/ui/sync.ts');
const Card = customElements.get(CARD_TAG) as typeof ChartGrammarCard;

const NOW = Date.parse('2026-12-06T13:45:00Z');
const H = 36e5;
const ROOM = 'sensor.living_room_temperature';
const A: CardConfig = { data: { a: { history: ROOM, resample: '1h' } }, marks: [{ lineY: { data: 'a', x: 't', y: 'v' } }] };

const cards: ChartGrammarCard[] = [];
async function card(config: CardConfig, hass: Hass = createFakeHass({ now: () => Date.now() }) as unknown as Hass): Promise<ChartGrammarCard> {
  const c = new Card();
  cards.push(c);
  c.setConfig(config);
  c.hass = hass;
  c.connectedCallback();
  await c._loading;
  return c;
}
const $ = (c: ChartGrammarCard, selector: string): Element => {
  const node = (c.shadowRoot as unknown as ShadowRoot).querySelector(selector);
  assert.ok(node, `no ${selector}`);
  return node;
};
const hostOf = (c: ChartGrammarCard): RecordedHost => {
  const host = hosts.find((h) => h === (c._host as unknown) && !h.destroyed);
  assert.ok(host, 'a mounted host');
  return host;
};
const box = (c: ChartGrammarCard): Element => $(c, '.chart');
const svg = (c: ChartGrammarCard): Element => {
  const s = box(c).children.find((n) => n.tagName === 'SVG');
  assert.ok(s, 'the chart');
  return s;
};
const points = (c: ChartGrammarCard): readonly ChartPoint[] => hostOf(c).getScene()?.points ?? [];
const pointNear = (c: ChartGrammarCard, hoursBack: number): ChartPoint => {
  const t = NOW - hoursBack * H;
  const p = [...points(c)].sort((a, b) => Math.abs(+(a.xValue as Date) - t) - Math.abs(+(b.xValue as Date) - t))[0];
  assert.ok(p, 'a point');
  return p;
};
/** A press at the point: pointerdown, pointerup and click on the chart area (target: the chart). */
function press(c: ChartGrammarCard, p: ChartPoint, pointerType = 'mouse', extra: Record<string, unknown> = {}): TestEvent {
  const at = { target: svg(c), clientX: p.x, clientY: p.y, pointerType, pointerId: pointerType === 'mouse' ? 1 : 7, button: 0, ...extra };
  box(c).dispatch('pointerdown', at);
  box(c).dispatch('pointerup', at);
  return box(c).dispatch('click', at);
}
const moreInfo = (): unknown[] => dispatched.filter((e) => e.type === 'hass-more-info').map((e) => e.detail);
const viewport = (c: ChartGrammarCard): [number, number] | null => {
  const v = hostOf(c).getScene()?.scales['x']?.viewport;
  return v ? [Number(v.domain[0]), Number(v.domain[1])] : null;
};

beforeEach(() => {
  hosts.length = 0;
  dispatched.length = 0;
  recorder.scenes = true;
  mock.method(Date, 'now', () => NOW);
  mock.method(console, 'error', () => {});
  mock.method(console, 'warn', () => {});
});
afterEach(() => {
  for (const c of cards.splice(0)) c.disconnectedCallback();
  recorder.scenes = false;
  mock.restoreAll();
  mock.timers.reset();
  assert.deepEqual(syncGroups(), [], 'no sync group left');
  assert.equal(hosts.filter((h) => !h.destroyed).length, 0);
});

describe('card: more-info', () => {
  it('a click on a point opens the more-info dialog of its entity, as Home Assistant cards fire it', async () => {
    const c = await card(A);
    const click = press(c, pointNear(c, 3));
    assert.deepEqual(moreInfo(), [{ entityId: ROOM }]);
    assert.deepEqual(dispatched.map((e) => [e.bubbles, e.composed]), [[true, true]]);
    assert.equal(click.stopped, true, 'TanStack does not pin it too');
    assert.equal(hostOf(c).controlled.at(-1)?.target, null, 'the tooltip goes');
  });

  it('leaves the click to TanStack (pinning) without an entity Home Assistant knows, or with tap: none', async () => {
    const none = await card({ ...A, interactions: { tap: 'none' } });
    assert.equal(press(none, pointNear(none, 3)).stopped, false);
    const hass = createFakeHass({ now: () => Date.now() }) as unknown as Hass & { states: Record<string, unknown> };
    delete hass.states[ROOM];
    const unknown = await card(A, hass);
    assert.equal(press(unknown, pointNear(unknown, 3)).stopped, false);
    assert.deepEqual(moreInfo(), []);
  });

  it('a first tap shows the moment, a second tap on it opens more-info; a tap outside the card hides it', async () => {
    const c = await card(A);
    const p = pointNear(c, 3);
    assert.equal(press(c, p, 'touch').stopped, true);
    assert.deepEqual(moreInfo(), []);
    assert.equal((hostOf(c).controlled.at(-1)?.target as { point?: unknown } | null)?.point, p, 'the tooltip of the tapped moment');
    press(c, pointNear(c, 5), 'touch');
    assert.deepEqual(moreInfo(), [], 'another moment: shown, not opened');
    press(c, pointNear(c, 5), 'touch');
    assert.deepEqual(moreInfo(), [{ entityId: ROOM }]);
    press(c, p, 'touch');
    testDocument.dispatch('pointerdown', [box(c)]);
    assert.notEqual(hostOf(c).controlled.at(-1)?.target, null, 'a press in the card keeps it');
    testDocument.dispatch('pointerdown', []);
    assert.equal(hostOf(c).controlled.at(-1)?.target, null);
  });

  it('Enter opens more-info of the focused point; without an entity it is TanStack’s (a pin)', async () => {
    const c = await card(A);
    const options = hostOf(c).options as { onFocusChange: (p: ChartPoint | null) => void };
    assert.equal(box(c).dispatch('keydown', { target: svg(c), key: 'Enter' }).stopped, false, 'nothing focused');
    options.onFocusChange(pointNear(c, 2));
    const enter = box(c).dispatch('keydown', { target: svg(c), key: 'Enter' });
    assert.equal(enter.stopped, true);
    assert.equal(enter.prevented, true);
    assert.deepEqual(moreInfo(), [{ entityId: ROOM }]);
    const none = await card({ ...A, interactions: { tap: 'none' } });
    (hostOf(none).options as typeof options).onFocusChange(pointNear(none, 2));
    assert.equal(box(none).dispatch('keydown', { target: svg(none), key: ' ' }).stopped, false);
  });

  it('ignores presses outside the chart (legend buttons, the tooltip)', async () => {
    const c = await card(A);
    const p = pointNear(c, 3);
    box(c).dispatch('pointerdown', { target: box(c), clientX: p.x, pointerType: 'mouse' });
    assert.equal(box(c).dispatch('click', { target: box(c), clientX: p.x }).stopped, false);
    assert.deepEqual(moreInfo(), []);
  });
});

describe('card: zoom', () => {
  const Z: CardConfig = { ...A, interactions: { zoom: 'x' } };
  const wheel = (c: ChartGrammarCard, x: number, deltaY: number, extra: Record<string, unknown> = {}): TestEvent =>
    box(c).dispatch('wheel', { target: svg(c), clientX: x, clientY: 50, deltaX: 0, deltaY, deltaMode: 0, ...extra });

  it('zooms with Ctrl + wheel on the next frame, and shows the reset button; a plain wheel scrolls the page', async () => {
    const c = await card({ ...Z, name: 'Salon' });
    assert.equal(viewport(c), null);
    assert.equal($(c, '.zoom-reset').hidden, true);
    assert.equal(wheel(c, 300, 120).prevented, false);
    const zoomed = wheel(c, 300, -480, { ctrlKey: true });
    assert.equal(zoomed.prevented, true);
    assert.equal(viewport(c), null, 'drawn on the next frame');
    runFrames();
    const w = viewport(c);
    assert.ok(w && w[1] - w[0] < 24 * H / 3, 'a quarter of the window or less');
    assert.equal($(c, '.zoom-reset').hidden, false);
    assert.equal($(c, '.zoom-reset').getAttribute('aria-label'), 'Reset zoom');
    assert.match(box(c).className, /\bzoomable\b.*\bzoomed\b/);
    assert.equal($(c, '.header').className, 'header with-actions two', 'room for both buttons');
    $(c, '.zoom-reset').dispatch('click');
    runFrames();
    assert.equal(viewport(c), null);
    assert.equal($(c, '.zoom-reset').hidden, true);
  });

  it('keeps the zoom across refreshes; a window at the end follows now, an earlier one stays', async () => {
    const c = await card(Z);
    c._setZoom([NOW - 6 * H, NOW]);
    runFrames();
    assert.deepEqual(viewport(c), [NOW - 6 * H, NOW]);
    mock.method(Date, 'now', () => NOW + H);
    await c._refresh();
    assert.deepEqual(viewport(c), [NOW - 5 * H, NOW + H], 'the latest data stays in view');
    c._setZoom([NOW - 12 * H, NOW - 10 * H]);
    runFrames();
    await c._refresh();
    assert.deepEqual(viewport(c), [NOW - 12 * H, NOW - 10 * H]);
    c.disconnectedCallback();
    c.connectedCallback();
    assert.deepEqual(viewport(c), [NOW - 12 * H, NOW - 10 * H], 'and reattachment');
    c.setConfig(Z);
    await c._loading;
    assert.equal(viewport(c), null, 'a new config starts unzoomed');
  });

  it('starts from a viewport written in YAML, and resets to the whole window', async () => {
    const start = new Date(NOW - 4 * H).toISOString();
    const end = new Date(NOW - 2 * H).toISOString();
    const c = await card({ ...Z, scales: { x: { viewport: { domain: [start, end] } } } });
    assert.deepEqual(c._zoom, [NOW - 4 * H, NOW - 2 * H]);
    assert.equal($(c, '.zoom-reset').hidden, false);
    box(c).dispatch('dblclick', { target: svg(c) });
    runFrames();
    assert.equal(viewport(c), null);
  });

  it('brushes a range with the mouse, then the click is the brush’s', async () => {
    const c = await card({ ...A, interactions: { brush: true } });
    const from = pointNear(c, 8);
    const to = pointNear(c, 4);
    const at = (p: ChartPoint) => ({ target: svg(c), clientX: p.x, clientY: 50, pointerType: 'mouse', pointerId: 1, button: 0 });
    box(c).dispatch('pointerdown', at(from));
    assert.equal(box(c).dispatch('pointermove', at(to)).stopped, true, 'no hover while brushing');
    const band = box(c).children.find((n) => n.className === 'brush');
    assert.ok(band && !band.hidden, 'the brush band over the plot');
    box(c).dispatch('pointerup', at(to));
    assert.equal(box(c).dispatch('click', at(to)).stopped, true);
    assert.deepEqual(moreInfo(), []);
    runFrames();
    const w = viewport(c);
    assert.ok(w, 'zoomed');
    assert.ok(Math.abs(w[0] - +(from.xValue as Date)) < H / 4 && Math.abs(w[1] - +(to.xValue as Date)) < H / 4, `${w.map((t) => new Date(t).toISOString())}`);
    assert.equal(band.hidden, true);
  });

  it('while zoomed a click waits for a second one: a double click resets and opens nothing', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const c = await card(Z);
    c._setZoom([NOW - 6 * H, NOW]);
    runFrames();
    const p = pointNear(c, 3);
    press(c, p);
    assert.deepEqual(moreInfo(), [], 'waiting');
    mock.timers.tick(250);
    assert.deepEqual(moreInfo(), [{ entityId: ROOM }]);
    press(c, p);
    press(c, p);
    box(c).dispatch('dblclick', { target: svg(c) });
    mock.timers.tick(1000);
    assert.deepEqual(moreInfo(), [{ entityId: ROOM }], 'no second dialog');
    runFrames();
    assert.equal(viewport(c), null);
  });

  it('adds the zoom keys to the description; + zooms at the focused point', async () => {
    const c = await card(Z);
    assert.match(String((hostOf(c).options as { ariaDescription?: string }).ariaDescription), /Plus and minus zoom in and out/);
    const focused = pointNear(c, 6);
    (hostOf(c).options as { onFocusChange: (p: ChartPoint | null) => void }).onFocusChange(focused);
    assert.equal(box(c).dispatch('keydown', { target: svg(c), key: '+' }).stopped, true);
    runFrames();
    const w = viewport(c);
    assert.ok(w && w[0] < +(focused.xValue as Date) && +(focused.xValue as Date) < w[1]);
  });
});

describe('card: legend and sync', () => {
  const L: CardConfig = {
    data: { a: { history: [ROOM, 'sensor.bedroom_temperature'], resample: '1h' } },
    marks: [{ lineY: { data: 'a', x: 't', y: 'v' } }],
    color: { legend: true },
  };
  const legend = (c: ChartGrammarCard): LegendControl => {
    const control = hostOf(c).getScene()?.controls?.find((k) => (k as { kind?: string }).kind === 'card-legend');
    assert.ok(control, 'the legend');
    return control as LegendControl;
  };

  it('a legend button hides its series at once; it stays hidden across refreshes, not a new config', async () => {
    const c = await card(L);
    const [first] = legend(c).items;
    assert.ok(first);
    const lines = (): number => new Set(points(c).map((p) => p.group)).size;
    assert.equal(lines(), 2);
    legend(c).toggle(first.value);
    assert.equal(lines(), 1);
    assert.equal(legend(c).items[0]?.visible, false);
    await c._refresh();
    assert.equal(lines(), 1);
    legend(c).toggle(first.value);
    assert.equal(lines(), 2);
    legend(c).toggle(first.value);
    c.setConfig(L);
    await c._loading;
    assert.equal(lines(), 2);
  });

  it('cards of a group share one cursor while their charts are mounted', async () => {
    const S: CardConfig = { ...A, interactions: { sync: 'living-room' } };
    const a = await card(S);
    const b = await card({ ...S, data: { b: { history: 'sensor.bedroom_temperature' } }, marks: [{ lineY: { data: 'b', x: 't', y: 'v' } }] });
    const cursorOf = (c: ChartGrammarCard) => (hostOf(c).options as { definition: { cursor?: { controller: unknown } } }).definition.cursor;
    assert.ok(cursorOf(a));
    assert.equal(cursorOf(a)?.controller, cursorOf(b)?.controller);
    assert.deepEqual(syncGroups(), ['living-room']);
    a.disconnectedCallback();
    assert.deepEqual(syncGroups(), ['living-room'], 'b is still there');
    b.disconnectedCallback();
    assert.deepEqual(syncGroups(), []);
    a.connectedCallback();
    assert.deepEqual(syncGroups(), ['living-room'], 'back with the chart');
    a.setConfig(A);
    assert.deepEqual(syncGroups(), [], 'a config without sync leaves');
  });
});
