// What the card's interactions add to a build (ChartBuilder's view): the zoom window as the x axis viewport, the sync
// cursor with its step-wise match and default crosshair, pinning, the legend that hides series (keeping their colors),
// and the entity of a point for its more-info dialog.

import * as tc from '@tanstack/charts';
import type { ChartPoint } from '@tanstack/charts';
import { createChartCursor } from '@tanstack/charts/cursor';
import { viewportInteractionPoints } from '@tanstack/charts/scene';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pointAtOrBefore, stepCursorHost, syncBinding } from '../../../../src/chart/adapters/tanstack/cursor.ts';
import { type LegendControl, legendHeight, legendLayout } from '../../../../src/chart/adapters/tanstack/legend.ts';
import type { CardConfig } from '../../../../src/chart/domain/config.ts';
import type { Datasets, Row } from '../../../../src/core/domain/rows.ts';
import type { ZoomWindow } from '../../../../src/chart/domain/zoom.ts';
import { at, builder, H, hass, RANGE, type Scene, series, START, ticksOf } from './helpers.ts';

const SIZE = { width: 600, height: 220 };
const sceneOf = (config: CardConfig, data: Datasets, view = {}): Scene => tc.createChartScene(builder(config, data, RANGE, { view }).build(), SIZE);
const line = (data: string, extra: Record<string, unknown> = {}) => ({ lineY: { data, x: 't', y: 'v', ...extra } });
const T: CardConfig = { data: { t: { history: 'sensor.t' } }, marks: [line('t')] };
const rowsOf = (entity: string, values: readonly number[], step = H, offset = 0): Row[] =>
  values.map((v, i) => ({ t: new Date(START + offset + i * step), v, entity, series: entity }));
const tData = { t: rowsOf('sensor.t', [20, 21, 22, 23, 24, 25, 26]) };

describe('zoom: the x viewport', () => {
  it('shows the zoom window with local ticks; points outside it are no focus targets', () => {
    const zoom: ZoomWindow = [START + H, START + 4 * H];
    const scene = sceneOf(T, tData, { zoom });
    assert.deepEqual(scene.scales['x']?.viewport?.domain.map(Number), [...zoom]);
    assert.deepEqual(scene.scales['x']?.viewport?.contentDomain.map(Number), [RANGE.start, RANGE.end], 'the axis still covers the window');
    assert.equal(ticksOf(scene, 'x')[0], '01:00');
    assert.deepEqual(viewportInteractionPoints(scene).map((p) => +(p.xValue as Date)), [1, 2, 3, 4].map((h) => START + h * H));
  });

  it('null is the whole window; without a view the viewport is as written', () => {
    const written: CardConfig = { ...T, scales: { x: { viewport: { domain: [at(2).toISOString(), at(5).toISOString()] } } } };
    assert.equal(sceneOf(T, tData, { zoom: null }).scales['x']?.viewport, undefined);
    assert.equal(sceneOf(written, tData, { zoom: null }).scales['x']?.viewport, undefined, 'the card zoomed out');
    const asWritten = sceneOf({ ...T, scales: { x: { viewport: { domain: [at(2), at(5)] } } } }, tData);
    assert.deepEqual(asWritten.scales['x']?.viewport?.domain.map(Number), [+at(2), +at(5)]);
  });

  it('zooms a numeric x axis by numbers and leaves a category axis alone', () => {
    const bins = { b: [{ x: 0, v: 1 }, { x: 10, v: 3 }, { x: 20, v: 2 }] };
    const numeric = sceneOf({ data: { b: { rows: [] } }, marks: [{ lineY: { data: 'b', x: 'x', y: 'v' } }] }, bins, { zoom: [5, 15] });
    assert.deepEqual(numeric.scales['x']?.viewport?.domain, [5, 15]);
    const bars = sceneOf({ data: { b: { rows: [] } }, marks: [{ barY: { data: 'b', x: 'x', y: 'v' } }] }, bins, { zoom: [5, 15] });
    assert.equal(bars.scales['x']?.viewport, undefined);
    assert.equal(bars.points.length, 3);
  });
});

describe('sync: the shared cursor', () => {
  const AB = (marks: CardConfig['marks'] = [line('a')]): CardConfig => ({ data: { a: { history: 'sensor.a' } }, marks, interactions: { sync: 'room' } });

  it('adds an x crosshair to a synced card that has none, and the cursor binding of the view', () => {
    const controller = createChartCursor();
    const binding = syncBinding(stepCursorHost(() => null), controller, true);
    const spec = builder(AB(), { a: rowsOf('sensor.a', [1, 2]) }, RANGE, { view: { cursor: binding } }).spec();
    assert.equal(spec.marks.length, 2, 'the line and a crosshair');
    assert.equal(spec.cursor, binding);
    assert.deepEqual({ mode: binding.mode, match: binding.mode === 'focus' ? binding.match : null, pin: binding.pin }, { mode: 'focus', match: 'x', pin: true });
    const own = builder(AB([{ crosshair: { x: true, y: true } }, line('a')]), { a: rowsOf('sensor.a', [1, 2]) }).spec();
    assert.equal(own.marks.length, 2, 'its own crosshair only');
    assert.equal(builder(T, tData).spec().marks.length, 1, 'no crosshair without sync');
  });

  it('binds small multiples and definitions to the cursor too', () => {
    const binding = syncBinding(stepCursorHost(() => null), createChartCursor(), true);
    const facet = builder({ ...AB(), facet: { by: 'series' } }, { a: rowsOf('sensor.a', [1, 2]) }, RANGE, { view: { cursor: binding } }).build();
    assert.equal((facet as { cursor?: unknown }).cursor, binding);
    const definition = builder({ data: AB().data, definition: "return {marks: [tc.dot(data.a, {x: 't', y: 'v'})]}" }, { a: rowsOf('sensor.a', [1]) }, RANGE, { view: { cursor: binding } }).build();
    assert.equal((definition as { cursor?: unknown }).cursor, binding);
  });

  it('resolves a shared x to the point at or before it, preferring the series it came from', () => {
    const points = [
      { xValue: at(0), group: 'a' }, { xValue: at(1), group: 'a' }, { xValue: at(1), group: 'b' }, { xValue: at(2), group: 'a' },
    ];
    assert.equal(pointAtOrBefore(points, new Date(+at(1) + 6e5)), points[1]);
    assert.equal(pointAtOrBefore(points, new Date(+at(1) + 6e5), 'b'), points[2]);
    assert.equal(pointAtOrBefore(points, at(5)), points[3], 'after the last point: the last value holds');
    assert.equal(pointAtOrBefore(points, new Date(+at(0) - 1)), undefined, 'before the first');
    assert.equal(pointAtOrBefore([{ xValue: 'Mon', group: null }], 'Mon'), undefined, 'categories match exactly, by TanStack');
  });

  it('focuses the step-wise point of another card, nothing outside the zoom window', () => {
    let zoom: ZoomWindow | null = null;
    const host = stepCursorHost(() => zoom);
    const controller = createChartCursor<Date, number>();
    const session = host.create(controller);
    const binding = { use: host, controller, mode: 'focus' as const, match: 'x' as const };
    // 15-minute rows two minutes after another card's 5-minute grid.
    const scene = sceneOf(T, { t: rowsOf('sensor.t', [1, 2, 3, 4, 5], 15 * 6e4, 2 * 6e4) });
    const shared = (x: number) => ({ anchor: 'value' as const, value: { x: new Date(x) }, source: 'pointer' as const, pinned: false });
    const at35 = session.resolveFocus(scene.points as ChartPoint<unknown, Date, number>[], binding, shared(START + 35 * 6e4));
    assert.deepEqual(at35.map((p) => +p.xValue - START), [32 * 6e4], 'the 00:32 row holds at 00:35');
    const exact = session.resolveFocus(scene.points as ChartPoint<unknown, Date, number>[], binding, shared(START + 17 * 6e4));
    assert.deepEqual(exact.map((p) => +p.xValue - START), [17 * 6e4], 'an exact match as TanStack finds it');
    zoom = [START + 40 * 6e4, START + 2 * H];
    assert.deepEqual(session.resolveFocus(scene.points as ChartPoint<unknown, Date, number>[], binding, shared(START + 35 * 6e4)), []);
    assert.deepEqual(session.resolveFocus(scene.points as ChartPoint<unknown, Date, number>[], binding, null), []);
  });
});

describe('pin', () => {
  it('pins by default; pin: false makes every tooltip of the card not sticky', () => {
    const tooltip = (config: CardConfig) => builder(config, tData).spec().tooltip;
    assert.equal(tooltip(T)?.sticky, undefined, "TanStack's default: sticky");
    assert.equal(tooltip({ ...T, interactions: { pin: false } })?.sticky, false);
    const facet = builder({ ...T, facet: { by: 'series' }, interactions: { pin: false } }, tData).build() as { tooltip?: { sticky?: boolean } };
    assert.equal(facet.tooltip?.sticky, false);
  });
});

describe('legend toggle', () => {
  const today = rowsOf('sensor.o', [10, 12, 14]).map((r) => ({ ...r, series: 'Outdoor' }));
  const yesterday = rowsOf('sensor.o', [2, 3, 4]).map((r) => ({ ...r, series: 'Outdoor' }));
  const data = { today, yesterday };
  const config = (extra: Partial<CardConfig> = {}): CardConfig => ({
    data: { today: { history: 'sensor.o' }, yesterday: { history: 'sensor.o', offset: '-1d' } },
    marks: [line('yesterday', { label: 'yesterday', strokeDasharray: '4 4' }), line('today', { label: 'today' })],
    color: { legend: true },
    ...extra,
  });
  const legendOf = (scene: Scene): LegendControl => {
    const control = scene.controls?.find((c) => (c as { kind?: string }).kind === 'card-legend');
    assert.ok(control, 'the legend control');
    return control as LegendControl;
  };
  const strokes = (scene: Scene): Record<string, string> => {
    const out: Record<string, string> = {};
    const visit = (n: tc.SceneNode): void => {
      // Keys are "m0:<series as TanStack keys it>:segment:0".
      if (n.kind === 'polyline') out[n.key.split(':').slice(1, -2).join(':')] = String(n.style?.stroke);
      if (n.kind === 'group') n.children.forEach(visit);
    };
    scene.nodes.forEach(visit);
    return out;
  };

  it('draws the legend as buttons by default, with each line dashed as drawn; toggle: false is the static legend', () => {
    const scene = sceneOf(config(), data);
    const legend = legendOf(scene);
    assert.deepEqual(legend.items.map((i) => [i.label, i.visible, i.stroke?.dash ?? null]), [['yesterday', true, '4 4'], ['today', true, null]]);
    assert.equal(legend.texts.legend, 'Pokaż lub ukryj serie', 'in the language of the profile');
    assert.equal(sceneOf(config({ legend: { toggle: false } }), data).controls?.length ?? 0, 0);
    const gradient = sceneOf({ data: { e: { statistics: 'sensor.e' } }, marks: [{ cell: { data: 'e', x: 'hour', y: 'day', color: 'v' } }], color: { type: 'continuous', legend: true } }, { e: series([1, 2]) });
    assert.equal(gradient.controls?.length ?? 0, 0, 'a gradient legend toggles nothing');
  });

  it('a hidden series leaves the chart, its tooltip line and its table column; the others keep their colors', () => {
    const shown = sceneOf(config(), data);
    const hidden = new Set(['yesterday']);
    const b = builder(config(), data, RANGE, { view: { hidden } });
    const scene = tc.createChartScene(b.build(), SIZE);
    assert.equal(Object.keys(strokes(scene)).length, 1);
    const [key = '', color] = Object.entries(strokes(scene))[0] ?? [];
    assert.match(key, /today$/);
    assert.equal(color, strokes(shown)[key], 'the same color slot');
    assert.deepEqual(scene.colors.domain, ['yesterday', 'today'], 'the domain keeps the hidden series');
    assert.deepEqual(legendOf(scene).items.map((i) => [i.label, i.visible]), [['yesterday', false], ['today', true]]);
    assert.deepEqual(b.series().map((s) => s.label), ['today']);
    assert.deepEqual(scene.scales['y']?.domain, [10, 14], 'the y axis over the shown series');
    assert.deepEqual(shown.scales['y']?.domain, [2, 14]);
  });

  it('keeps the color order TanStack infers: by mark, then by row', () => {
    const cases: [CardConfig, Datasets][] = [
      [config(), data],
      [{ data: { r: { history: ['sensor.b', 'sensor.a'] } }, marks: [line('r')], color: { legend: true } }, { r: [...rowsOf('zeta', [1, 2]), ...rowsOf('alpha', [3, 4])] }],
      [{ data: { g: { statistics: ['sensor.i', 'sensor.e'] } }, marks: [{ barY: { data: 'g', x: 'day', y: 'v', z: 'series', layout: 'group' } }], color: { legend: true } },
        { g: [...series([1, 2], { series: 'sold' }), ...series([3, 4], { series: 'bought' })] }],
    ];
    for (const [c, d] of cases) {
      const unpinned = sceneOf(c, d);
      const pinned = sceneOf(c, d, { hidden: new Set(['nothing shown is called this']) });
      assert.deepEqual(pinned.colors.domain, unpinned.colors.domain, JSON.stringify(c.marks));
      assert.deepEqual(strokes(pinned), strokes(unpinned));
    }
  });

  it('toggles through the view, and hovers its series when the chart highlights', () => {
    const calls: unknown[] = [];
    const scene = sceneOf(config(), data, { hidden: new Set(['today']), onLegendToggle: (value: unknown, visible: boolean) => calls.push([value, visible]) });
    const legend = legendOf(scene);
    legend.toggle('today');
    legend.toggle('yesterday');
    assert.deepEqual(calls, [['today', true], ['yesterday', false]]);
    assert.equal(legend.hover, false, 'one series shown: nothing to highlight');
    assert.equal(legendOf(sceneOf(config(), data)).hover, true, 'two series highlight');
    assert.equal(legendOf(sceneOf(config({ highlight: 'none' }), data)).hover, false);
  });

  it('lays out compact rows: as many equal columns as the longest name allows', () => {
    assert.deepEqual(legendLayout(['today', 'yesterday'], 558), { columns: 2, rows: 1 });
    assert.deepEqual(legendLayout(['a'.repeat(40), 'b', 'c'], 558), { columns: 1, rows: 3 });
    assert.equal(legendHeight(1, false), 36);
    assert.equal(legendHeight(2, true), 88);
    const scene = sceneOf(config({ color: { legend: { label: 'Days' } } }), data);
    assert.equal(legendOf(scene).label, 'Days');
    assert.equal(legendOf(scene).bounds.height, legendHeight(1, true));
  });
});

describe('more-info: the entity of a point', () => {
  const pointsOf = (config: CardConfig, data: Datasets) => {
    const b = builder(config, data);
    const scene = tc.createChartScene(b.build(), SIZE);
    return { b, points: scene.points };
  };
  const entities = (b: ReturnType<typeof builder>, points: readonly ChartPoint[]) => [...new Set(points.map((p) => b.entityOf(p)))];

  it("is the row's entity for long rows and intervals", () => {
    const { b, points } = pointsOf({ data: { r: { history: ['sensor.a', 'sensor.b'] } }, marks: [line('r')] }, { r: [...rowsOf('sensor.a', [1, 2]), ...rowsOf('sensor.b', [3, 4])] });
    assert.deepEqual(entities(b, points), ['sensor.a', 'sensor.b']);
    const intervals = pointsOf(
      { data: { on: { history: 'switch.h', as: 'intervals' } }, marks: [{ rect: { data: 'on', x1: 'start', x2: 'end', y: 'full' } }] },
      { on: [{ start: at(1), end: at(2), state: 'on', entity: 'switch.h', series: 'Humidifier' }] },
    );
    assert.deepEqual(entities(intervals.b, intervals.points), ['switch.h']);
  });

  it("is the column's entity of wide rows, both lines of a difference", () => {
    const wide = { w: [0, 1, 2].map((h) => ({ t: at(h), pv: h, house: 3 - h })) };
    const config: CardConfig = { data: { w: { history: { pv: 'sensor.pv', house: 'sensor.house' } } }, marks: [{ differenceY: { data: 'w', x: 't', y1: 'pv', y2: 'house' } }] };
    const { b, points } = pointsOf(config, wide);
    assert.deepEqual(entities(b, points).sort(), ['sensor.house', 'sensor.pv']);
    const lineOf = pointsOf({ ...config, marks: [line('w', { y: 'house' })] }, wide);
    assert.deepEqual(entities(lineOf.b, lineOf.points), ['sensor.house']);
  });

  it('is none for literal rows and groups of a pipeline', () => {
    const { b, points } = pointsOf({ data: { r: { rows: [] } }, marks: [{ dot: { data: 'r', x: 'x', y: 'v' } }] }, { r: [{ x: 1, v: 2 }] });
    assert.deepEqual(entities(b, points), [null]);
    assert.equal(b.entityOf({ markId: 'nope', datum: null }), null);
    void hass;
  });
});
