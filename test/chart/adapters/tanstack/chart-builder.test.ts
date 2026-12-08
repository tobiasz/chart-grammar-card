import * as tc from '@tanstack/charts';
import { renderChartSvg } from '@tanstack/charts/svg';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CustomMark } from '../../../../src/chart/adapters/tanstack/context.ts';
import { scaleLinearLocale } from '../../../../src/chart/adapters/tanstack/scales.ts';
import type { CardConfig } from '../../../../src/chart/domain/config.ts';
import type { Datasets } from '../../../../src/core/domain/rows.ts';
import type { ChartWindow } from '../../../../src/core/domain/time.ts';
import {
  at, build, builder, domainOf, H, hass, PL, RANGE, type Scene, sceneOf, series, START, ticksOf, tooltipAt, tooltipOf, yaml,
} from './helpers.ts';

describe('marks and scales', () => {
  it('draws a line on a time axis fixed to the window', () => {
    const data = { t: series([20, 21, 22]) };
    const { scene, svg } = build({ data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v', curve: 'smooth' } }] }, data);
    assert.match(svg, /<path/);
    assert.equal(scene.points.length, 3);
    assert.deepEqual(domainOf(scene, 'x').map(Number), [RANGE.start, RANGE.end]);
  });

  it('spans rect bands across the full height on a hidden scale', () => {
    const data = { t: series([20, 22]), on: [{ start: at(1), end: at(3) }] };
    const config: CardConfig = {
      data: { t: { history: 'sensor.t' }, on: { history: 'switch.x', as: 'intervals' } },
      marks: [{ rect: { data: 'on', x1: 'start', x2: 'end', y: 'full', fill: '#38bdf8', decorative: true } }, { lineY: { data: 't', x: 't', y: 'v' } }],
    };
    const { scene } = build(config, data);
    assert.ok(scene.scales['_full_y']);
  });

  it('builds a heatmap with every hour and every day of the window', () => {
    const range = { start: START - 2 * 24 * H, end: START + 24 * H, now: START + 24 * H };
    const data = { e: series([1, 2, 3]) };
    const { scene } = build({ data: { e: { statistics: 'sensor.t' } }, marks: [{ cell: { x: 'hour', y: 'day', color: 'v' } }] }, data, range);
    assert.equal(domainOf(scene, 'x').length, 24);
    assert.deepEqual(domainOf(scene, 'y'), ['3.12', '4.12', '5.12']);
  });

  it('orders weekdays from Monday', () => {
    const data = { e: [{ weekday: PL.weekday(at(0)), v: 1 }] };
    const { scene } = build({ data: { e: { statistics: 'sensor.t' } }, marks: [{ barY: { x: 'weekday', y: 'v' } }] }, data);
    assert.equal(domainOf(scene, 'x')[0], PL.weekday(new Date(2024, 0, 1, 12)));
    assert.equal(domainOf(scene, 'x').length, 7);
  });

  it('keeps the category axis of bars when another mark on that field comes first', () => {
    const data = { p: [0, 1, 2].map((hour) => ({ hour, low: 1, high: 3, mean: 2 })) };
    const marks = [
      { rect: { data: 'p', x: 'hour', y1: 'low', y2: 'high', decorative: true } },
      { barY: { data: 'p', x: 'hour', y: 'mean' } },
    ];
    const { scene } = build({ data: { p: { rows: [] } }, marks }, data);
    assert.deepEqual(domainOf(scene, 'x'), [0, 1, 2]);
  });

  it('resolves null and expression domain ends from the data, including thresholds', () => {
    const data = { t: series([40, 43, 41]) };
    const config: CardConfig = {
      data: { t: { history: 'sensor.t' } },
      marks: [{ lineY: { x: 't', y: 'v' } }, { ruleY: { values: "= [Number(hass.states['input_number.goal'].state)]" } }],
      scales: { y: { domain: ['= min - 5', null], nice: false } },
    };
    const { scene } = build(config, data);
    assert.deepEqual(domainOf(scene, 'y'), [35, 45]);
  });

  it('resolves the domain of a named scale like y, over the marks bound to it', () => {
    const data = { t: series([20, 22, 21]), p: series([1.2, 3.4, 2.5]) };
    const config = (power: object, y: object = {}): CardConfig => ({
      data: { t: { history: 'sensor.t' }, p: { history: 'sensor.p' } },
      marks: [
        { lineY: { data: 't', x: 't', y: 'v' } },
        { lineY: { data: 'p', x: 't', y: '= d.v * 1000', yScale: 'power' } },
        { ruleY: { values: [4500], yScale: 'power' } },
      ],
      scales: { y: { domain: ['= min - 1', '= max + 1'], nice: false, ...y }, power: { channel: 'y', side: 'right', ...power } },
    });
    // y: only the temperature marks (the power line and its rule are on `power`).
    const scene = sceneOf(builder(config({ domain: [0, null], nice: false }), data));
    assert.deepEqual(domainOf(scene, 'y'), [19, 23]);
    assert.deepEqual(domainOf(scene, 'power'), [0, 4500], 'null ends from the expression channel and the rule on the scale');
    const expressions = sceneOf(builder(config({ domain: ['= min - 200', '= max + 200'], nice: false }), data));
    assert.deepEqual(domainOf(expressions, 'power'), [1000, 4700]);
    // nice, ticks, format and grid as on y; a named scale has no grid unless it asks for one.
    const shaped = builder(config({ domain: [null, null], ticks: 3, format: { unit: 'W', precision: 0 }, grid: true }), data).spec();
    assert.equal(shaped.scales['power']?.grid, true);
    assert.equal(shaped.scales['power']?.side, 'right');
    assert.equal(shaped.scales['power']?.channel, 'y');
    assert.equal(builder(config({}), data).spec().scales['power']?.grid, undefined);
    const shapedScene = tc.createChartScene(tc.defineChart(shaped), { width: 600, height: 220 });
    assert.deepEqual(domainOf(shapedScene, 'power'), [1000, 5000], 'niced with 3 ticks');
    assert.deepEqual(ticksOf(shapedScene, 'power'), ['1000 W', '2000 W', '3000 W', '4000 W', '5000 W']);
  });

  it('puts labeled marks without paint into the color scale', () => {
    const data = { t: series([1, 2]) };
    const config: CardConfig = {
      data: { t: { history: 'sensor.t' } },
      marks: [{ lineY: { x: 't', y: 'v', label: 'flow' } }, { lineY: { x: 't', y: '= d.v + 1', label: 'return' } }],
      color: { domain: ['flow', 'return'], range: ['#fb923c', '#60a5fa'], legend: true },
    };
    const { svg } = build(config, data);
    assert.match(svg, /#fb923c/i);
    assert.match(svg, /#60a5fa/i);
  });

  it('supports grouped bars through layout: group', () => {
    const data = { k: [{ day: '5.12', v: 3, series: 'a' }, { day: '5.12', v: 1, series: 'b' }] };
    const { scene } = build({ data: { k: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v', z: 'series', layout: 'group' } }] }, data);
    const [a, b] = scene.points;
    assert.notEqual(a?.x, b?.x);
  });

  it('runs custom marks from the registry', () => {
    const data = { t: series([1, 2]) };
    const customMarks: Record<string, CustomMark> = { threshold: (_rows, opts, ctx) => ctx.tc.ruleY([opts['value']], { stroke: '#f87171' }) };
    const { svg } = build({ data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }, { threshold: { value: 2 } }] }, data, RANGE, customMarks);
    assert.match(svg, /#f87171/i);
  });

  it('accepts a JS definition', () => {
    const data = { t: series([1, 2]) };
    const config = { data: { t: { history: 'sensor.t' } }, definition: "return {marks: [tc.lineY(data.t, {x: 't', y: 'v'})], scales: {x: {scale: helpers.scaleUtc}, y: {scale: helpers.scaleLinear}}};" };
    const { scene } = build(config, data);
    assert.equal(scene.points.length, 2);
  });

  it('builds small multiples with shared axes', () => {
    const data = { rooms: [...series([20, 21], { series: 'A' }), ...series([22, 23], { series: 'B' })] };
    const { scene } = build({ data: { rooms: { history: ['a', 'b'] } }, facet: { by: 'series', columns: 2 }, marks: [{ lineY: { x: 't', y: 'v', unit: '°C' } }] }, data);
    assert.equal(scene.points.length, 4);
  });

  it('colors every facet cell from the whole dataset, with one legend around the cells', () => {
    const data = { rooms: [...series([20, 21], { series: 'A' }), ...series([22, 23], { series: 'B' })] };
    const config: CardConfig = {
      data: { rooms: { history: ['a', 'b'] } }, facet: { by: 'series', columns: 2 },
      marks: [{ lineY: { x: 't', y: 'v' } }], color: { range: ['#ff0000', '#0000ff'], legend: true },
    };
    const strokes = (svg: string): string[] => [...svg.matchAll(/<path[^>]*stroke="([^"]+)"/g)].map((m) => m[1] ?? '');
    // A cell's own domain would be its one series: both lines red. With a legend in the cells TanStack refuses to
    // share their outer axes.
    const { svg, scene: drawn } = build(config, data);
    assert.deepEqual(strokes(svg), ['#ff0000', '#0000ff']);
    assert.equal(svg.match(/class="ts-chart__legend"/g)?.length, 1);
    // The cells start below the legend (or end above it), not under it.
    assert.ok(drawn.margin.top > 0 && drawn.margin.bottom === 0);
    const below = build({ ...config, color: { ...config.color, legend: { placement: 'bottom' } as never } }, data).scene;
    assert.ok(below.margin.bottom > 0 && below.margin.top === 0);
    // The legend toggles series in every cell; a hidden series keeps its color.
    const hidden = builder(config, data, RANGE, { view: { hidden: new Set(['A']) } });
    const scene = sceneOf(hidden);
    assert.ok(scene.controls?.some((c) => (c as { kind?: string }).kind === 'card-legend'));
    assert.deepEqual(strokes(renderChartSvg(scene, { ariaLabel: 'test' })), ['#0000ff']);
  });

  it('shares a linear x domain between facet cells (a facet by day with x: hour)', () => {
    // A 48 h window from noon: the first and the last cell hold half a day each. With a domain of their own the
    // cells' outer axes differ, and TanStack refuses to share them.
    const range = { start: START + 12 * H, end: START + 60 * H, now: START + 60 * H };
    const rows = Array.from({ length: 48 }, (_, i) => {
      const t = new Date(range.start + i * H);
      return { t, v: 20 + (i % 5), hour: t.getHours(), day: PL.day(t), series: 'Kitchen' };
    });
    const config: CardConfig = { data: { r: { history: 'a' } }, facet: { by: 'day' }, scales: { x: { type: 'linear' } }, marks: [{ lineY: { x: 'hour', y: 'v' } }] };
    const { scene } = build(config, { r: rows }, range);
    assert.equal(scene.points.length, 48);
    // An hour sits at the same place in every cell: 12:00 → 18:00 spans as much on the first day as on the second.
    const xOf = (day: number, hour: number): number => {
      const p = scene.points.find((q) => {
        const d = q.datum as { t: Date; hour: number };
        return d.t.getTime() === START + day * 24 * H + hour * H;
      });
      assert.ok(p, `day ${day} ${hour}:00`);
      return p.x;
    };
    assert.ok(Math.abs((xOf(0, 18) - xOf(0, 12)) - (xOf(1, 18) - xOf(1, 12))) < 1e-6);
  });

  it('spans the whole day on a linear hour axis of fetched rows, without nice', () => {
    // Today until 14:00: the line ends at 14:00 of a 0–23 axis, as a time axis spans the window.
    const today = Array.from({ length: 15 }, (_, i) => ({ t: new Date(START + i * H), v: 20 + i / 10, hour: i, series: 'Kitchen' }));
    const line = (scales: CardConfig['scales'] = {}): CardConfig => ({ data: { r: { history: 'a' } }, scales, marks: [{ lineY: { x: 'hour', y: 'v' } }] });
    assert.deepEqual(domainOf(build(line(), { r: today }).scene, 'x'), [0, 23]);
    // A narrow facet cell (2 ticks) rounded 0–23 to 0–40 with nice.
    const days = Array.from({ length: 72 }, (_, i) => {
      const t = new Date(START - 2 * 24 * H + i * H);
      return { t, v: 20 + (i % 5), hour: t.getHours(), day: PL.day(t), series: 'Kitchen' };
    });
    const range = { start: START - 2 * 24 * H, end: START + 24 * H, now: START + 24 * H };
    const faceted: CardConfig = { ...line({ x: { type: 'linear' } }), facet: { by: 'day', columns: 3 } };
    type Node = { key?: unknown; kind?: string; children?: readonly Node[] };
    const xTicks = (nodes: readonly Node[] | undefined, out: number[] = []): number[] => {
      for (const n of nodes ?? []) {
        const m = n.kind === 'label' ? /^x-tick-label:number:(.+)$/.exec(String(n.key)) : null;
        if (m) out.push(Number(m[1]));
        xTicks(n.children, out);
      }
      return out;
    };
    const ticks = xTicks(build(faceted, { r: days }, range).scene.nodes as readonly Node[]);
    assert.ok(ticks.length >= 3, 'tick labels under each cell');
    assert.deepEqual([Math.min(...ticks), Math.max(...ticks)], [0, 20]);
    // A domain or nice as written wins; the user's own rows keep their extent.
    assert.deepEqual(domainOf(build(line({ x: { domain: [6, 18] } }), { r: today }).scene, 'x'), [6, 18]);
    assert.deepEqual(domainOf(build(line({ x: { nice: true } }), { r: today }).scene, 'x'), [0, 25]);
    const own: CardConfig = { data: { r: { rows: [] } }, marks: [{ lineY: { x: 'hour', y: 'v' } }] };
    assert.deepEqual(domainOf(build(own, { r: today.slice(2) }).scene, 'x'), [2, 14]);
  });

  it('reports unknown marks and datasets', () => {
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineZ: { x: 't' } }] }, { t: [] }), /unknown mark "lineZ"/);
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineY: { data: 'nope' } }] }, { t: [] }), /no dataset "nope"/);
  });
});

describe('areas fill to the bottom of the axis', () => {
  type Node = { kind?: string; key?: string; points?: readonly (readonly [number, number])[]; children?: readonly Node[]; style?: { fill?: string } };
  // The area nodes of a scene: one per series and segment.
  const areas = (scene: Scene): Node[] => {
    const out: Node[] = [];
    const walk = (nodes: readonly Node[] | undefined): void => {
      for (const n of nodes ?? []) {
        if (n.kind === 'area') out.push(n);
        walk(n.children);
      }
    };
    walk(scene.nodes as readonly Node[]);
    return out;
  };
  // Where an area's baseline lies: its points are the top edge, then the baseline backwards (y for areaY, x for
  // areaX); one pixel when the baseline is flat.
  const baselineOf = (n: Node | undefined, i: 0 | 1): number => {
    const points = n?.points ?? [];
    const lower = new Set(points.slice(points.length / 2).map((p) => p[i]));
    assert.equal(lower.size, 1, `a flat baseline: ${[...lower].join(' ')}`);
    return [...lower][0] ?? Number.NaN;
  };
  const bottom = (n: Node | undefined): number => baselineOf(n, 1);
  const left = (n: Node | undefined): number => baselineOf(n, 0);
  const plotBottom = (scene: Scene): number => scene.chart.y + scene.chart.height;
  const at0 = (scene: Scene): number => scene.scales['y']?.map(0) ?? Number.NaN;
  const AREA: CardConfig = { data: { t: { history: 'sensor.t' } }, marks: [{ areaY: { x: 't', y: 'v', gradient: [0.5, 0] } }, { lineY: { x: 't', y: 'v' } }] };
  const temperature = { t: series([18.4, 25.2, 21]) };

  it('does not pull the axis down to 0 and fills to its bottom, with the gradient over the visible area', () => {
    const scene = sceneOf(builder(AREA, temperature));
    const [lo, hi] = domainOf(scene, 'y').map(Number);
    assert.ok(Number(lo) >= 18 && Number(lo) <= 18.4 && Number(hi) >= 25.2, `y domain ${lo}–${hi}`);
    const [area] = areas(scene);
    assert.ok(Math.abs(bottom(area) - plotBottom(scene)) < 1e-6, 'the bottom edge is the bottom of the plot');
    assert.match(String(area?.style?.fill), /^url\(#/);
    assert.ok(scene.gradients.some((g) => g.id === 'g_m0'));
  });

  it('fills to the bottom of a configured or expression domain, after nice', () => {
    for (const domain of [[15, 30], ['= min - 1', '= max + 1'], ['= min - 0.3', null]] as const) {
      const scene = sceneOf(builder({ ...AREA, scales: { y: { domain } } }, temperature));
      assert.ok(Math.abs(bottom(areas(scene)[0]) - plotBottom(scene)) < 1e-6, `domain ${domain.join(', ')}: ${domainOf(scene, 'y').join('–')}`);
    }
    const niced = sceneOf(builder({ ...AREA, scales: { y: { domain: ['= min - 0.3', null] } } }, temperature));
    assert.ok(Number(domainOf(niced, 'y')[0]) < 18.1, 'nice moved the bottom below min - 0.3');
    // Negative values: the bottom of the domain too.
    const frost = sceneOf(builder(AREA, { t: series([-20, -5, -12]) }));
    assert.ok(Math.abs(bottom(areas(frost)[0]) - plotBottom(frost)) < 1e-6);
  });

  it('fills from 0 when the domain holds 0, and keeps an explicit y1 and stacked series', () => {
    const crossing = sceneOf(builder(AREA, { t: series([-5, 8, 3]) }));
    assert.ok(Math.abs(bottom(areas(crossing)[0]) - at0(crossing)) < 1e-6, 'from 0, not from the bottom');
    const fromZero = sceneOf(builder({ ...AREA, scales: { y: { domain: [0, null] } } }, temperature));
    assert.deepEqual(domainOf(fromZero, 'y')[0], 0);
    assert.ok(Math.abs(bottom(areas(fromZero)[0]) - plotBottom(fromZero)) < 1e-6);
    // y1 keeps its meaning: from 20.
    const band = sceneOf(builder({ data: AREA.data, marks: [{ areaY: { x: 't', y1: '= 20', y2: 'v' } }], scales: { y: { domain: [15, 30], nice: false } } }, temperature));
    assert.ok(Math.abs(bottom(areas(band)[0]) - (band.scales['y']?.map(20) ?? 0)) < 1e-6);
    // Two series stack: the second sits on the first, and the axis starts at 0 as before.
    const two = { r: [...series([1, 2, 3], { series: 'A' }), ...series([4, 5, 6], { series: 'B' })] };
    const stacked = sceneOf(builder({ data: { r: { history: ['sensor.a', 'sensor.b'] } }, marks: [{ areaY: { x: 't', y: 'v' } }] }, two));
    assert.deepEqual(domainOf(stacked, 'y'), [0, 10]);
    const [a, b] = areas(stacked);
    assert.ok(Math.abs(bottom(a) - at0(stacked)) < 1e-6);
    const bPoints = b?.points ?? [];
    assert.deepEqual(bPoints.slice(bPoints.length / 2).map((p) => p[1]).reverse(), (a?.points ?? []).slice(0, 3).map((p) => p[1]), 'B starts at the top of A');
  });

  it('fills an areaX to the left of the x domain, and an area on a named scale to the bottom of that scale', () => {
    const rows = { r: [{ y: 0, v: 12 }, { y: 1, v: 15 }, { y: 2, v: 13 }] };
    const scene = sceneOf(builder({ data: { r: { rows: [] } }, marks: [{ areaX: { x: 'v', y: 'y' } }] }, rows));
    assert.ok(Number(domainOf(scene, 'x')[0]) >= 10);
    assert.ok(Math.abs(left(areas(scene)[0]) - scene.chart.x) < 1e-6);
    const named = sceneOf(builder({
      data: AREA.data, marks: [{ lineY: { x: 't', y: '= d.v * 10' } }, { areaY: { x: 't', y: 'v', yScale: 'temp' } }],
      scales: { temp: { channel: 'y', side: 'right', domain: [10, 30] } },
    }, temperature));
    assert.ok(Math.abs(bottom(areas(named)[0]) - plotBottom(named)) < 1e-6);
  });
});

describe('tooltip', () => {
  it('lists every series at the hovered time with units and Polish numbers', () => {
    const data = { a: series([20.25, 21]), b: series([30, 31]) };
    const config: CardConfig = {
      data: { a: { history: 'sensor.t' }, b: { history: 'sensor.t' } },
      marks: [{ lineY: { data: 'a', x: 't', y: 'v', label: 'inside', precision: 2 } }, { lineY: { data: 'b', x: 't', y: 'v', label: 'outside' } }],
    };
    assert.equal(tooltipAt(builder(config, data), data, at(0)), '00:00\ninside: 20,25 °C\noutside: 30 °C');
  });

  it('writes ° and % without a space in lines, axis ticks and legends, other units with one', () => {
    const data = { a: series([45, 50]), b: series([270, 280]) };
    const config: CardConfig = {
      data: { a: { history: 'sensor.rh', unit: '%' }, b: { history: 'sensor.wind', unit: '°' } },
      marks: [{ lineY: { data: 'a', x: 't', y: 'v', label: 'humidity' } }, { lineY: { data: 'b', x: 't', y: 'v', label: 'wind', yScale: 'deg' } }],
      scales: { y: { format: { unit: '%', precision: 0 } }, deg: { channel: 'y', side: 'right', format: { unit: '°', precision: 0 } } },
    };
    assert.equal(tooltipAt(builder(config, data), data, at(0)), '00:00\nhumidity: 45%\nwind: 270°');
    const scene = sceneOf(builder(config, data));
    assert.ok(ticksOf(scene, 'y').every((l) => /^\d+%$/.test(l)), ticksOf(scene, 'y').join(' '));
    assert.ok(ticksOf(scene, 'deg').every((l) => /^\d+°$/.test(l)), ticksOf(scene, 'deg').join(' '));
    const german = builder(config, data, RANGE, { hass: { ...hass, locale: { language: 'de' } } });
    assert.equal(tooltipAt(german, data, at(0)), '00:00\nhumidity: 45 %\nwind: 270°');
  });

  it('shows both boundaries of a difference', () => {
    const data = { m: [{ t: at(0), pv: 2, house: 1.5 }, { t: at(1), pv: 0, house: 1 }] };
    const config: CardConfig = {
      data: { m: { history: { pv: 'sensor.pv', house: 'sensor.house' }, names: { pv: 'panels', house: 'house' }, units: { pv: 'kW', house: 'kW' } } },
      marks: [{ differenceY: { x: 't', y1: 'house', y2: 'pv' } }],
    };
    assert.equal(tooltipAt(builder(config, data), data, at(0)), '00:00\npanels: 2 kW\nhouse: 1,5 kW');
  });

  it('uses per-series precision and custom lines', () => {
    const data = { k: [{ day: '5.12', v: 3.456, series: 'bought' }, { day: '5.12', v: 0.123, series: 'sold' }] };
    const bar = { x: 'day', y: 'v', z: 'series', layout: 'group', unit: 'zł', precision: { bought: 0, sold: 2 } } as const;
    const config: CardConfig = { data: { k: { rows: [] } }, marks: [{ barY: bar }] };
    const spec = builder(config, data).spec(data);
    const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
    assert.deepEqual(scene.points.map((p) => tooltipOf(spec)([p])), ['5.12\nbought: 3 zł', '5.12\nsold: 0,12 zł']);
    const custom = builder({ ...config, marks: [{ barY: { ...bar, tooltip: "= d.series + '!'" } }] }, data);
    const s2 = custom.spec(data);
    const sc2 = tc.createChartScene(tc.defineChart(s2), { width: 600, height: 220 });
    assert.equal(tooltipOf(s2)(sc2.points.slice(0, 1)), '5.12\nbought!');
  });

  it('builds a title from at() over datasets and intervals', () => {
    const data = { hz: series([0, 50, 60]), defrost: [{ start: at(2), end: at(2.5) }] };
    const config: CardConfig = {
      data: { hz: { history: 'sensor.hz' }, defrost: { history: 'binary_sensor.d', as: 'intervals' } },
      marks: [{ lineY: { id: 'hz', data: 'hz', x: 't', y: 'v', tooltip: false } }],
      tooltip: { title: "= at('defrost') ? 'defrost' : at('hz') > 0 ? 'heating ' + at('hz') : 'idle'" },
    };
    const b = builder(config, data);
    assert.equal(tooltipAt(b, data, at(0)), 'idle');
    assert.equal(tooltipAt(b, data, at(1)), 'heating 50');
    assert.equal(tooltipAt(b, data, at(2)), 'defrost');
  });

  it('gives titles, tooltip lines and values fmt with date helpers', () => {
    const data = { e: [0, 1].map((m) => ({ t: new Date(2026, 10 + m, 1), month: PL.month(new Date(2026, 10 + m, 1)), v: 10 + m })) };
    const config: CardConfig = {
      data: { e: { statistics: 'sensor.e', period: 'month' } },
      marks: [
        { barY: { x: 'month', y: 'v', tooltip: "= fmt.date(d.t, 'MMMM yyyy') + ': ' + fmt(d.v, 0) + ' kWh'" } },
        { ruleY: { values: "= [fmt.date(range.now, 'yyyy') === '2026' ? 50 : 0]" } },
      ],
      tooltip: { title: "= 'od ' + fmt.date(points[0].datum.t, 'd MMMM') + ', ' + fmt.month(points[0].datum.t) + ', ' + fmt.day(points[0].datum.t) + ' ' + fmt.time(points[0].datum.t)" },
    };
    const range = { start: new Date(2026, 10, 1).getTime(), end: new Date(2027, 0, 1).getTime(), now: NOW };
    const spec = builder(config, data, range).spec();
    const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
    const bar = scene.points.find((p) => p.markId === 'm0');
    assert.ok(bar);
    assert.equal(tooltipOf(spec)([bar]), 'od 1 listopada, lis 2026, 1.11 00:00\nlistopad 2026: 10 kWh');
    assert.equal(domainOf(scene, 'y').at(-1), 50, 'values: fmt.date over range.now');
  });

  it('labels facet points with their series', () => {
    const data = { rooms: [...series([20, 21], { series: 'A' }), ...series([22, 23], { series: 'B' })] };
    const config: CardConfig = { data: { rooms: { history: ['a', 'b'] } }, facet: { by: 'series' }, marks: [{ lineY: { x: 't', y: 'v', unit: '°C' } }] };
    const b = builder(config, data);
    const definition = b.build();
    const scene = tc.createChartScene(definition, { width: 600, height: 220 });
    const p = scene.points.find((q) => (q.datum as { series?: string }).series === 'B');
    assert.ok(p);
    assert.equal(b.tooltip().formatGroup([p]), '00:00\nB: 22 °C');
  });
});

describe('automatic series (z)', () => {
  const two = (a: number, b: number): Datasets => ({
    today: [0, 1, 2].map((h) => ({ t: at(h), v: a + h, series: 'Outdoor' })),
    yesterday: [0, 1, 2].map((h) => ({ t: at(h), v: b + h, series: 'Outdoor' })),
  });

  it('keeps two datasets of the same entity apart (offset: -1d without labels)', () => {
    const data = two(20, 10);
    const config: CardConfig = {
      data: { today: { history: 'sensor.t' }, yesterday: { history: 'sensor.t', offset: '-1d' } },
      marks: [{ lineY: { data: 'today', x: 't', y: 'v' } }, { lineY: { data: 'yesterday', x: 't', y: 'v', strokeDasharray: '4 4' } }],
    };
    assert.equal(tooltipAt(builder(config, data), data, at(1)), '01:00\nOutdoor · today: 21 °C\nOutdoor · yesterday: 11 °C');
    const { scene } = build(config, data);
    assert.deepEqual(scene.colors.domain, ['Outdoor · today', 'Outdoor · yesterday']);
  });

  it('shares one series between marks of one dataset (area under a line)', () => {
    const data = { t: series([20, 21]).map((r) => ({ ...r, series: 'Living room' })) };
    const config: CardConfig = { data: { t: { history: 'sensor.t' } }, marks: [{ areaY: { x: 't', y: 'v', fillOpacity: 0.2 } }, { lineY: { x: 't', y: 'v' } }] };
    assert.equal(tooltipAt(builder(config, data), data, at(0)), '00:00\nLiving room: 20 °C');
    assert.deepEqual(build(config, data).scene.colors.domain, ['Living room']);
  });

  it('names the entities of a labelled multi-entity mark', () => {
    const data = { r: [...series([20, 21], { series: 'Living room' }), ...series([30, 31], { series: 'Kitchen' })] };
    const config: CardConfig = { data: { r: { history: ['sensor.a', 'sensor.b'] } }, marks: [{ lineY: { x: 't', y: 'v', label: 'temperature', unit: '°C' } }] };
    assert.equal(tooltipAt(builder(config, data), data, at(0)), '00:00\ntemperature · Living room: 20 °C\ntemperature · Kitchen: 30 °C');
  });

  it('names the entities of a labelled mark with an explicit z', () => {
    const data = { k: [{ day: '5.12', v: 3, series: 'bought' }, { day: '5.12', v: 1, series: 'sold' }] };
    const config: CardConfig = { data: { k: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v', z: 'series', layout: 'group', label: 'grid', unit: 'kWh' } }] };
    const spec = builder(config, data).spec(data);
    const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
    assert.equal(tooltipOf(spec)(scene.points), '5.12\ngrid · bought: 3 kWh\ngrid · sold: 1 kWh');
  });

  it('keeps z = label for a single labelled mark (legend by labels)', () => {
    const data = { t: series([1, 2]) };
    const config: CardConfig = {
      data: { t: { history: 'sensor.t' } },
      marks: [{ lineY: { x: 't', y: 'v', label: 'flow' } }, { lineY: { x: 't', y: '= d.v + 1', label: 'return' } }],
      color: { domain: ['flow', 'return'], legend: true },
    };
    assert.deepEqual(build(config, data).scene.colors.domain, ['flow', 'return']);
  });

  it('names the columns of wide rows', () => {
    const data = { m: [{ t: at(0), pv: 2, house: 1.5 }, { t: at(1), pv: 0, house: 1 }] };
    const config: CardConfig = {
      data: { m: { history: { pv: 'sensor.pv', house: 'sensor.house' }, names: { pv: 'panels' }, units: { pv: 'kW', house: 'kW' } } },
      marks: [{ lineY: { x: 't', y: 'pv' } }, { lineY: { x: 't', y: 'house' } }],
    };
    assert.equal(tooltipAt(builder(config, data), data, at(0)), '00:00\npanels: 2 kW\nhouse: 1,5 kW');
    assert.deepEqual(build(config, data).scene.colors.domain, ['panels', 'house']);
  });
});

describe('numeric axis', () => {
  it('formats default y ticks with the Home Assistant number format and the decimals of the step', () => {
    const data = { t: series([0.2, 1.7]) };
    const { scene } = build({ data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, data);
    const labels = ticksOf(scene, 'y');
    // TanStack's own labels: "0.2 0.4 … 1.0".
    assert.ok(labels.includes('0,4') && labels.includes('1,0'), labels.join(' '));
    assert.ok(labels.every((l) => /^-?\d+,\d$/.test(l)), labels.join(' '));
    const big = build({ data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, { t: series([0, 30000]) });
    // A no-break space, as Intl groups Polish thousands.
    assert.ok(ticksOf(big.scene, 'y').includes('10 000'.replace(' ', '\u00a0')), ticksOf(big.scene, 'y').join(' '));
  });

  it('never repeats a tick label: ticks step by at least the precision of the format', () => {
    const data = { t: series([22.6, 25.4]) };
    const scene = (y: NonNullable<CardConfig['scales']>['y'], height = 180): Scene => {
      const config: CardConfig = { data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }], scales: { y }, height };
      return sceneOf(builder(config, data), { width: 600, height });
    };
    // A 22.5–25.5 domain: TanStack's ticks step by 0.5 from 200 px on ("23 23 24 24 25 25 26" with precision 0),
    // by 1 at the default 180 px (or with a legend); whole numbers at every height.
    for (const height of [180, 200, 240, 300]) {
      const fixed = scene({ domain: [22.5, 25.5], nice: false, format: { unit: '°C', precision: 0 } }, height);
      assert.deepEqual(ticksOf(fixed, 'y'), ['23 °C', '24 °C', '25 °C'], `${height} px`);
      // With nice the domain ends on such a step too.
      const niced = scene({ domain: [22.5, 25.5], format: { precision: 0 } }, height);
      assert.deepEqual(domainOf(niced, 'y'), [22, 26], `${height} px`);
      assert.deepEqual(ticksOf(niced, 'y'), ['22', '23', '24', '25', '26'], `${height} px`);
    }
    // {unit} alone writes one decimal at most: no step below 0.1.
    const tenths = sceneOf(builder({ data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }], scales: { y: { domain: [0.2, 0.45], nice: false, format: { unit: 'kW' } } } }, { t: series([0.2, 0.45]) }), { width: 600, height: 300 });
    assert.deepEqual(ticksOf(tenths, 'y'), ['0,2 kW', '0,3 kW', '0,4 kW']);
    // The default format takes its decimals from the step: "22,5 23,0 …".
    assert.deepEqual(ticksOf(scene({ domain: [22.5, 25.5] }, 240), 'y'), ['22,5', '23,0', '23,5', '24,0', '24,5', '25,0', '25,5']);
  });

  it('writes distinct default tick labels for any domain and tick count', () => {
    const scale = scaleLinearLocale(PL)();
    for (let i = 0; i < 400; i += 1) {
      const lo = Math.round(((i * 7919) % 2000) - 1000) / 10 ** (i % 5);
      const width = (((i * 104729) % 997) + 1) / 10 ** (i % 4);
      const domain = [lo, lo + width];
      for (const count of [2, 3, 4, 5, 7, 10]) {
        const s = scale.copy().domain(domain);
        const labels = s.ticks(count).map(s.tickFormat(count));
        assert.equal(new Set(labels).size, labels.length, `${domain} × ${count}: ${labels.join(' ')}`);
      }
    }
  });

  it('rounds the default y domain tightly on the default card height', () => {
    const data = { a: series([-1.7, 6.1]), b: series([0, 3]) };
    const config: CardConfig = {
      data: { a: { history: 'sensor.t' }, b: { history: 'sensor.t' } },
      marks: [{ lineY: { data: 'a', x: 't', y: 'v', label: 'today' } }, { lineY: { data: 'b', x: 't', y: 'v', label: 'yesterday' } }],
      color: { domain: ['today', 'yesterday'], legend: true },
    };
    const domainAt = (height: number, extra: CardConfig = {}): readonly unknown[] => {
      const b = builder({ ...config, height, ...extra }, data);
      return domainOf(sceneOf(b, { width: 600, height }), 'y');
    };
    // TanStack's default (2 ticks on the 120 px plot) gave [-10, 10].
    assert.deepEqual(domainAt(180), [-2, 8]);
    assert.deepEqual(domainAt(120), [-2, 8]);
    assert.deepEqual(domainAt(300), [-2, 7]);
    // Authored ticks keep TanStack's rounding with that count; a sparkline rounds with a fixed count.
    assert.deepEqual(domainAt(180, { scales: { y: { ticks: 2 } } }), [-10, 10]);
    assert.deepEqual(domainAt(80, { guides: false }), [-2, 8]);
  });
});

// A rolling window that does not start at midnight: Saturday 2026-12-05 14:37 → Sunday 14:37 (Warsaw).
const NOW = new Date(2026, 11, 6, 14, 37).getTime();

describe('derived categories', () => {
  it('leaves day / hour / weekday fields of literal rows alone', () => {
    const data = { r: [{ day: 'Mon', v: 3 }, { day: 'Tue', v: 4 }] };
    const { scene } = build({ data: { r: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v' } }] }, data);
    assert.deepEqual(domainOf(scene, 'x'), ['Mon', 'Tue']);
    assert.ok(scene.points.every((p) => Number.isFinite(p.x)));
    const hours = build({ data: { r: { rows: [] } }, marks: [{ barY: { x: 'hour', y: 'v' } }] }, { r: [{ hour: '08:00', v: 3 }] });
    assert.deepEqual(domainOf(hours.scene, 'x'), ['08:00']);
  });

  it('gives fetched rows a slot for every local day the window touches', () => {
    const rolling = { start: NOW - 7 * 864e5, end: NOW, now: NOW };
    const data = { e: [{ day: PL.day(new Date(NOW)), v: 1 }] };
    const config: CardConfig = { data: { e: { statistics: 'sensor.t', period: 'day' } }, marks: [{ barY: { x: 'day', y: 'v' } }] };
    const domain = (range: ChartWindow): readonly unknown[] => domainOf(sceneOf(builder(config, data, range)), 'x');
    assert.equal(domain(rolling).length, 8, 'a rolling 7 d window starts and ends inside a day');
    const today = new Date(NOW);
    today.setHours(0, 0, 0, 0);
    const aligned = { start: today.getTime() - 6 * 864e5, end: today.getTime() + 864e5, now: NOW };
    assert.deepEqual(domain(aligned), [...Array(7).keys()].map((i) => PL.day(new Date(aligned.start + i * 864e5 + 12 * H))));
  });
});

describe('months and years', () => {
  const YEAR = { start: new Date(2026, 0, 1).getTime(), end: new Date(2027, 0, 1).getTime(), now: NOW };

  it('gives a category axis on month or year a slot for every month or year the window touches', () => {
    const config = (x: string): CardConfig => ({ data: { e: { statistics: 'sensor.t', period: 'month' } }, marks: [{ barY: { x, y: 'v' } }] });
    const data = { e: [{ month: PL.month(new Date(2026, 10, 1)), year: 2026, v: 1 }] };
    const months = domainOf(sceneOf(builder(config('month'), data, YEAR)), 'x');
    assert.equal(months.length, 12);
    assert.deepEqual([months[0], months[11]], ['sty 2026', 'gru 2026']);
    // A rolling 12 months that does not start on the 1st touches 13 months.
    const rolling = { start: new Date(2025, 11, 6, 14, 37).getTime(), end: NOW, now: NOW };
    assert.equal(domainOf(sceneOf(builder(config('month'), data, rolling)), 'x').length, 13);
    const years = { start: new Date(2024, 6, 1).getTime(), end: NOW, now: NOW };
    assert.deepEqual(domainOf(sceneOf(builder(config('year'), data, years)), 'x'), [2024, 2025, 2026]);
  });

  it('formats day, month and year slots by a time pattern', () => {
    const bars = (x: string, format: string, range: ChartWindow): string[] => ticksOf(sceneOf(builder(
      { data: { e: { statistics: 'sensor.t', period: 'day' } }, marks: [{ barY: { x, y: 'v' } }], scales: { x: { format } } },
      { e: [{ month: PL.month(new Date(2026, 0, 1)), day: PL.day(new Date(2026, 11, 1)), year: 2026, v: 1 }] },
      range,
    )), 'x');
    assert.deepEqual(bars('month', 'MMM', YEAR).slice(0, 3), ['sty', 'lut', 'mar']);
    const week = { start: new Date(2026, 10, 30).getTime(), end: new Date(2026, 11, 7).getTime(), now: NOW };
    assert.deepEqual(bars('day', 'ddd d', week).slice(0, 2), ['pon. 30', 'wt. 1']);
    assert.deepEqual(bars('year', "'yy", { start: new Date(2025, 0, 1).getTime(), end: NOW, now: NOW }), ["'25", "'26"]);
  });

  it('labels the ticks of a time axis that steps by months with the month', () => {
    const data = { t: [0, 6, 11].map((m) => ({ t: new Date(2026, m, 1), v: m })) };
    const labels = ticksOf(sceneOf(builder({ data: { t: { statistics: 'sensor.t', period: 'month' } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, data, YEAR)), 'x');
    assert.deepEqual(labels, ['sty 2026', 'kwi 2026', 'lip 2026', 'paź 2026', 'sty 2027']);
  });
});

describe('grouped tooltip with raw history', () => {
  const MIN = 6e4;
  // Two entities changing at different times: no two rows share a time.
  const data = {
    r: [
      { t: +at(0), v: 20, series: 'Living room' }, { t: +at(1) + 7 * MIN, v: 21, series: 'Living room' },
      { t: +at(0.1), v: 30, series: 'Kitchen' }, { t: START + H + 23 * MIN, v: 31, series: 'Kitchen' },
    ].map((r) => ({ ...r, t: new Date(r.t) })),
  };
  const config: CardConfig = { data: { r: { history: ['sensor.a', 'sensor.b'] } }, marks: [{ lineY: { x: 't', y: 'v', curve: 'step', unit: '°C' } }] };
  const range = { start: START, end: START + 4 * H, now: START + 2 * H };

  it('lists every series at the hovered time, step-wise, in mark and series order', () => {
    const b = builder(config, data, range);
    assert.equal(tooltipAt(b, data, new Date(START + H + 7 * MIN)), '01:07\nLiving room: 21 °C\nKitchen: 30 °C');
    assert.equal(tooltipAt(b, data, new Date(START + H + 23 * MIN)), '01:23\nLiving room: 21 °C\nKitchen: 31 °C');
    // Before a series' first row it has no value.
    assert.equal(tooltipAt(b, data, at(0)), '00:00\nLiving room: 20 °C');
  });

  it('fills series of other marks too, but not past now or with nearest focus', () => {
    const marks = [{ lineY: { data: 'a', x: 't', y: 'v', label: 'a' } }, { lineY: { data: 'b', x: 't', y: 'v', label: 'b' } }];
    const d2 = { a: [{ t: at(0), v: 1 }, { t: at(2), v: 2 }], b: [{ t: at(1), v: 5 }] };
    const c2: CardConfig = { data: { a: { history: 'sensor.t' }, b: { history: 'sensor.t' } }, marks };
    assert.equal(tooltipAt(builder(c2, d2, range), d2, at(1)), '01:00\na: 1 °C\nb: 5 °C');
    const later = { a: [...d2.a, { t: at(3), v: 3 }], b: d2.b };
    assert.equal(tooltipAt(builder(c2, later, range), later, at(3)), '03:00\na: 3 °C', 'b has no data after now');
    const nearest = builder({ ...c2, focus: 'nearest' }, d2, range);
    assert.equal(tooltipAt(nearest, d2, at(1)), '01:00\nb: 5 °C');
  });
});

describe('prototype keys and curves', () => {
  it('treats Object.prototype names as ordinary names', () => {
    const states = { 'sensor.t': { state: '1', attributes: { friendly_name: 'constructor', unit_of_measurement: '°C' } } };
    const h = { ...hass, states };
    const data = { k: [{ day: '5.12', v: 3.456, series: 'constructor' }] };
    const config: CardConfig = { data: { k: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v', z: 'series', precision: { bought: 0 } } }] };
    const b = builder(config, data, RANGE, { hass: h });
    const spec = b.spec(data);
    const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
    assert.equal(tooltipOf(spec)(scene.points.slice(0, 1)), '5.12\nconstructor: 3,5');
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineY: { data: 'constructor' } }] }, { t: [] }), /no dataset "constructor"/);
    assert.throws(() => build({ data: { t: {} }, marks: [{ toString: {} }] }, { t: [] }), /unknown mark "toString"/);
    assert.throws(() => build(yaml({ data: { t: {} }, marks: [{ lineY: { x: 't', y: 'v', curve: 'constructor' } }] }), { t: [] }), /unknown curve "constructor"/);
    assert.throws(() => build(yaml({ data: { t: {} }, marks: [{ lineY: { x: 't', y: 'v' } }], scales: { y: { type: 'constructor' } } }), { t: [] }), /unknown scale type "constructor"/);
    assert.equal(b.at(at(0))('toString'), null);
  });

  it('rejects curve on marks without a curve option and adapts it for areaX', () => {
    const data = { m: [{ t: at(0), pv: 2, house: 1.5 }, { t: at(1), pv: 0, house: 1 }] };
    const config: CardConfig = { data: { m: { rows: [] } }, marks: [{ differenceY: { x: 't', y1: 'house', y2: 'pv', curve: 'smooth' } }] };
    assert.throws(() => build(config, data), /mark "differenceY" has no curve option; curve works on lineY, lineX, areaY, .*areaX/);
    const rows = { r: [{ y: 0, v: 1 }, { y: 1, v: 3 }, { y: 2, v: 2 }] };
    const area = (curve: 'monotone-y' | null): string => build({ data: { r: { rows: [] } }, marks: [{ areaX: { x: 'v', y: 'y', ...(curve ? { curve } : {}) } }] }, rows).svg;
    assert.notEqual(area('monotone-y'), area(null), 'the curve changes the path');
  });
});

describe('definition escape hatch', () => {
  const data = { t: series([1, 2.25]) };
  const definition = "return {marks: [tc.lineY(data.t, {x: 't', y: 'v'})], scales: {x: {scale: helpers.scaleTime}, y: {scale: helpers.scaleLinear}}};";

  it('gets the card tooltip when it returns none', () => {
    const b = builder({ data: { t: { history: 'sensor.t' } }, definition }, data);
    const definitionOut = b.build();
    const scene = tc.createChartScene(definitionOut, { width: 600, height: 220 });
    const tooltip = definitionOut.tooltip;
    assert.ok(tooltip && 'formatGroup' in tooltip && tooltip.formatGroup);
    assert.equal(tooltip.formatGroup(scene.points.slice(1, 2), { pinned: false, xLabel: '', yLabel: '', formatX: String, formatY: String }), '01:00\n2,3');
    assert.ok(ticksOf(scene, 'x').includes('00:00'), 'helpers.scaleTime: local ticks');
  });

  it('keeps its own tooltip, or none with tooltip: false', () => {
    const own = "return {marks: [tc.lineY(data.t, {x: 't', y: 'v'})], scales: {x: {scale: helpers.scaleTime}, y: {scale: helpers.scaleLinear}}, tooltip: false};";
    const b = builder({ data: { t: { history: 'sensor.t' } }, definition: own }, data);
    assert.doesNotThrow(() => tc.createChartScene(b.build(), { width: 600, height: 220 }));
    const fmt = builder({ data: {}, definition: 'return fmt(1.25, 1);' }, data).build();
    assert.equal(fmt, '1,3', 'fmt is the number formatter');
  });
});

describe('lists, forecasts and derived datasets on the chart', () => {
  it('takes the axis type from an "= …" channel when no mark names a field on it', () => {
    const data = { p: series([0.2, 0.3]).map((r) => ({ ...r, end: new Date(+(r['t'] as Date) + H) })) };
    const config: CardConfig = {
      data: { p: { list: 'sensor.price', attribute: 'raw_today' } },
      marks: [
        { barY: { data: 'p', x: '= new Date((+d.t + +d.end) / 2)', y: 'v', fill: "= d.v > 0.25 ? '#f87171' : '#34d399'" } },
        { ruleX: { values: '= [new Date(range.now)]', decorative: true } },
      ],
    };
    const { scene, svg } = build(config, data);
    assert.deepEqual(domainOf(scene, 'x').map(Number), [RANGE.start, RANGE.end], 'a time axis over the window');
    assert.deepEqual(scene.points.filter((p) => p.markId === 'm0').map((p) => +p.xValue), [START + H / 2, START + 1.5 * H]);
    assert.match(svg, /#f87171/i);
    assert.match(svg, /#34d399/i);
    // The tooltip of a bar is headed by the start of its period, not by its middle.
    const spec = builder(config, data).spec();
    const bar = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 }).points.find((p) => p.markId === 'm0');
    assert.ok(bar);
    assert.equal(tooltipOf(spec)([bar]), '00:00\n0,2');
  });

  it('keeps a time axis over the window while a forecast has not arrived yet (a rule at now is all there is)', () => {
    const config: CardConfig = {
      data: { f: { forecast: 'weather.home' } },
      marks: [{ lineY: { data: 'f', x: 't', y: 'temperature' } }, { ruleX: { values: '= [new Date(range.now)]' } }],
    };
    const { scene } = build(config, { f: [] });
    assert.deepEqual(domainOf(scene, 'x').map(Number), [RANGE.start, RANGE.end]);
  });

  it('labels and units of lists, forecasts and derived datasets come from their names, units and unit', () => {
    const lines = (config: CardConfig, data: Datasets): (string | undefined)[] => {
      const spec = builder(config, data).spec();
      const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
      return scene.points.map((p) => tooltipOf(spec)([p]).split('\n').at(-1));
    };
    const histogram: CardConfig = {
      data: { base: { history: 'sensor.t' }, hist: { from: 'base', names: { count: 'hours' }, units: { count: 'h' } } },
      marks: [{ rect: { data: 'hist', x1: 'x1', x2: 'x2', y1: '= 0', y2: 'count' } }],
    };
    assert.deepEqual(lines(histogram, { hist: [{ x1: 18, x2: 19, count: 5 }] }), ['hours: 5 h']);
    const forecast: CardConfig = { data: { f: { forecast: 'weather.home', unit: '°C' } }, marks: [{ dot: { data: 'f', x: 't', y: 'temperature', label: 'forecast' } }] };
    assert.deepEqual(lines(forecast, { f: series([3]).map((r) => ({ ...r, temperature: 3 })) }), ['forecast: 3 °C']);
  });

  it('covers every hour of the window on a category axis over a list dataset', () => {
    const data = { p: series([1, 2, 3]) };
    const { scene } = build({ data: { p: { list: 'sensor.price', attribute: 'raw_today' } }, marks: [{ barY: { data: 'p', x: 'hour', y: 'v' } }] }, data);
    assert.equal(domainOf(scene, 'x').length, 24);
  });
});

describe('tooltip units', () => {
  const lines = (config: CardConfig, data: Datasets): string => tooltipAt(builder(config, data), data, at(0));
  const temperature = (marks: CardConfig['marks']): CardConfig => ({ data: { t: { history: 'sensor.t' } }, marks });

  it('the entity unit is the unit of `v` only; fields a pipeline adds show the mark or dataset unit', () => {
    const data = { t: series([20], { share: 0.5, avg: 19 }) };
    assert.equal(lines(temperature([{ lineY: { x: 't', y: 'v', label: 'v' } }]), data), '00:00\nv: 20 °C');
    assert.equal(lines(temperature([{ lineY: { x: 't', y: 'share', label: 'udział' } }]), data), '00:00\nudział: 0,5');
    assert.equal(lines(temperature([{ lineY: { x: 't', y: 'avg', label: 'średnia', unit: '°C' } }]), data), '00:00\nśrednia: 19 °C');
    const withUnits: CardConfig = { data: { t: { history: 'sensor.t', units: { avg: 'K' } } }, marks: [{ lineY: { x: 't', y: 'avg', label: 'średnia' } }] };
    assert.equal(lines(withUnits, data), '00:00\nśrednia: 19 K');
    const datasetUnit: CardConfig = { data: { t: { history: 'sensor.t', unit: 'kW' } }, marks: [{ lineY: { x: 't', y: 'share', label: 'udział' } }] };
    assert.equal(lines(datasetUnit, data), '00:00\nudział: 0,5 kW');
    const expression = temperature([{ lineY: { x: 't', y: '= d.v * 2', label: 'x' } }]);
    assert.equal(lines(expression, data), '00:00\nx: 40');
  });
});
