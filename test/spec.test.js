import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as tc from '@tanstack/charts';
import { renderChartSvg } from '@tanstack/charts/svg';
import { createFormatter } from '../src/format.js';
import { ChartBuilder, localTimeTicks } from '../src/spec.js';

// Local time (npm test sets TZ=Europe/Warsaw). Window: 2026-12-05 00:00 → 2026-12-06 00:00.
const START = new Date(2026, 11, 5).getTime();
const H = 36e5;
const RANGE = { start: START, end: START + 24 * H, now: START + 24 * H };
const PL = createFormatter({ language: 'pl' });
const hass = {
  locale: { language: 'pl' },
  states: {
    'sensor.t': { state: '21', attributes: { unit_of_measurement: '°C', friendly_name: 'Living room' } },
    'input_number.goal': { state: '45', attributes: {} },
  },
};

const at = (h) => new Date(START + h * H);
const series = (values, extra = {}) => values.map((v, h) => ({ t: at(h), v, hour: h, day: PL.day(at(h)), ...extra }));

function build(config, data, range = RANGE, customMarks) {
  const builder = new ChartBuilder({ config, data, range, hass, customMarks });
  const definition = builder.build();
  const scene = tc.createChartScene(definition, { width: 600, height: 220 });
  return { builder, definition, scene, svg: renderChartSvg(scene, { ariaLabel: 'test' }) };
}

// Grouped tooltip text for the points of one mark at a given x (what the user sees on hover).
function tooltipAt(builder, data, x) {
  const spec = builder._spec(data);
  const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
  const points = scene.points.filter((p) => +p.xValue === +x);
  return spec.tooltip.formatGroup(points);
}

describe('marks and scales', () => {
  it('draws a line on a time axis fixed to the window', () => {
    const data = { t: series([20, 21, 22]) };
    const { scene, svg } = build({ data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v', curve: 'smooth' } }] }, data);
    assert.match(svg, /<path/);
    assert.equal(scene.points.length, 3);
    const x = scene.scales.x;
    assert.deepEqual(x.domain.map(Number), [RANGE.start, RANGE.end]);
  });

  it('spans rect bands across the full height on a hidden scale', () => {
    const data = { t: series([20, 22]), on: [{ start: at(1), end: at(3) }] };
    const config = {
      data: { t: { history: 'sensor.t' }, on: { history: 'switch.x', as: 'intervals' } },
      marks: [{ rect: { data: 'on', x1: 'start', x2: 'end', y: 'full', fill: '#38bdf8', decorative: true } }, { lineY: { data: 't', x: 't', y: 'v' } }],
    };
    const { scene } = build(config, data);
    assert.ok(scene.scales._full_y);
  });

  it('builds a heatmap with every hour and every day of the window', () => {
    const range = { start: START - 2 * 24 * H, end: START + 24 * H, now: START + 24 * H };
    const data = { e: series([1, 2, 3]) };
    const { scene } = build({ data: { e: { statistics: 'sensor.t' } }, marks: [{ cell: { x: 'hour', y: 'day', color: 'v' } }] }, data, range);
    assert.equal(scene.scales.x.domain.length, 24);
    assert.deepEqual(scene.scales.y.domain, ['3.12', '4.12', '5.12']);
  });

  it('orders weekdays from Monday', () => {
    const data = { e: [{ weekday: PL.weekday(at(0)), v: 1 }] };
    const { scene } = build({ data: { e: { statistics: 'sensor.t' } }, marks: [{ barY: { x: 'weekday', y: 'v' } }] }, data);
    assert.equal(scene.scales.x.domain[0], PL.weekday(new Date(2024, 0, 1, 12)));
    assert.equal(scene.scales.x.domain.length, 7);
  });

  it('resolves null and expression domain ends from the data, including thresholds', () => {
    const data = { t: series([40, 43, 41]) };
    const config = {
      data: { t: { history: 'sensor.t' } },
      marks: [{ lineY: { x: 't', y: 'v' } }, { ruleY: { values: "= [Number(hass.states['input_number.goal'].state)]" } }],
      scales: { y: { domain: ['= min - 5', null], nice: false } },
    };
    const { scene } = build(config, data);
    assert.deepEqual(scene.scales.y.domain, [35, 45]);
  });

  it('puts labeled marks without paint into the color scale', () => {
    const data = { t: series([1, 2]) };
    const config = {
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
    assert.notEqual(a.x, b.x);
  });

  it('runs custom marks from the registry', () => {
    const data = { t: series([1, 2]) };
    const customMarks = { threshold: (rows, opts, ctx) => ctx.tc.ruleY([opts.value], { stroke: '#f87171' }) };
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

  it('reports unknown marks and datasets', () => {
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineZ: { x: 't' } }] }, { t: [] }), /unknown mark "lineZ"/);
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineY: { data: 'nope' } }] }, { t: [] }), /no dataset "nope"/);
  });
});

describe('tooltip', () => {
  it('lists every series at the hovered time with units and Polish numbers', () => {
    const data = { a: series([20.25, 21]), b: series([30, 31]) };
    const config = {
      data: { a: { history: 'sensor.t' }, b: { history: 'sensor.t' } },
      marks: [{ lineY: { data: 'a', x: 't', y: 'v', label: 'inside', precision: 2 } }, { lineY: { data: 'b', x: 't', y: 'v', label: 'outside' } }],
    };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    assert.equal(tooltipAt(builder, data, at(0)), '00:00\ninside: 20,25 °C\noutside: 30 °C');
  });

  it('shows both boundaries of a difference', () => {
    const data = { m: [{ t: at(0), pv: 2, house: 1.5 }, { t: at(1), pv: 0, house: 1 }] };
    const config = {
      data: { m: { history: { pv: 'sensor.pv', house: 'sensor.house' }, names: { pv: 'panels', house: 'house' }, units: { pv: 'kW', house: 'kW' } } },
      marks: [{ differenceY: { x: 't', y1: 'house', y2: 'pv' } }],
    };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    assert.equal(tooltipAt(builder, data, at(0)), '00:00\npanels: 2 kW\nhouse: 1,5 kW');
  });

  it('uses per-series precision and custom lines', () => {
    const data = { k: [{ day: '5.12', v: 3.456, series: 'bought' }, { day: '5.12', v: 0.123, series: 'sold' }] };
    const config = { data: { k: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v', z: 'series', layout: 'group', unit: 'zł', precision: { bought: 0, sold: 2 } } }] };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    const spec = builder._spec(data);
    const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
    assert.deepEqual(scene.points.map((p) => spec.tooltip.formatGroup([p])), ['5.12\nbought: 3 zł', '5.12\nsold: 0,12 zł']);
    const custom = new ChartBuilder({ config: { ...config, marks: [{ barY: { ...config.marks[0].barY, tooltip: "= d.series + '!'" } }] }, data, range: RANGE, hass });
    const s2 = custom._spec(data);
    const sc2 = tc.createChartScene(tc.defineChart(s2), { width: 600, height: 220 });
    assert.equal(s2.tooltip.formatGroup([sc2.points[0]]), '5.12\nbought!');
  });

  it('builds a title from at() over datasets and intervals', () => {
    const data = { hz: series([0, 50, 60]), defrost: [{ start: at(2), end: at(2.5) }] };
    const config = {
      data: { hz: { history: 'sensor.hz' }, defrost: { history: 'binary_sensor.d', as: 'intervals' } },
      marks: [{ lineY: { id: 'hz', data: 'hz', x: 't', y: 'v', tooltip: false } }],
      tooltip: { title: "= at('defrost') ? 'defrost' : at('hz') > 0 ? 'heating ' + at('hz') : 'idle'" },
    };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    assert.equal(tooltipAt(builder, data, at(0)), 'idle');
    assert.equal(tooltipAt(builder, data, at(1)), 'heating 50');
    assert.equal(tooltipAt(builder, data, at(2)), 'defrost');
  });

  it('labels facet points with their series', () => {
    const data = { rooms: [...series([20, 21], { series: 'A' }), ...series([22, 23], { series: 'B' })] };
    const config = { data: { rooms: { history: ['a', 'b'] } }, facet: { by: 'series' }, marks: [{ lineY: { x: 't', y: 'v', unit: '°C' } }] };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    const definition = builder.build();
    const scene = tc.createChartScene(definition, { width: 600, height: 220 });
    const p = scene.points.find((q) => q.datum.series === 'B');
    assert.equal(builder._tooltip().formatGroup([p]), '00:00\nB: 22 °C');
  });
});

// A rolling window that does not start at midnight: Saturday 2026-12-05 14:37 → Sunday 14:37 (Warsaw).
const NOW = new Date(2026, 11, 6, 14, 37).getTime();
const ROLLING = { start: NOW - 24 * H, end: NOW, now: NOW };
const ticksOf = (scene, axis) => scene.scales[axis].ticks.map((t) => t.label);
const sceneOf = (builder, size = { width: 600, height: 220 }) => tc.createChartScene(builder.build(), size);

describe('local time axis', () => {
  it('puts time ticks on local hours, including local midnight', () => {
    const data = { t: [0, 12, 24].map((h) => ({ t: new Date(ROLLING.start + h * H), v: h })) };
    const builder = new ChartBuilder({ config: { data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, data, range: ROLLING, hass });
    const scene = sceneOf(builder);
    const values = scene.scales.x.ticks.map((t) => t.value);
    assert.ok(values.length >= 3);
    const step = values[1] - values[0];
    assert.ok([3, 6].includes(step / H), `step ${step / H} h`);
    // Aligned to local midnight: every tick is a whole local hour divisible by the step.
    for (const v of values) assert.equal((v.getHours() * H) % step, 0, v.toString());
    assert.ok(ticksOf(scene, 'x').includes('00:00'), ticksOf(scene, 'x').join(' '));
  });

  it('labels long windows by day at midnight and by time in between', () => {
    const range = { start: NOW - 3 * 864e5, end: NOW, now: NOW };
    const data = { t: [0, 3].map((d) => ({ t: new Date(range.start + d * 864e5), v: d })) };
    const builder = new ChartBuilder({ config: { data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, data, range, hass });
    // 12 h ticks: before, every label was its day ("4.12 4.12 5.12 5.12 …").
    assert.deepEqual(ticksOf(sceneOf(builder, { width: 600, height: 180 }), 'x'), ['4.12', '12:00', '5.12', '12:00', '6.12', '12:00']);
  });

  it('keeps type: utc on the UTC calendar', () => {
    const data = { t: [0, 24].map((h) => ({ t: new Date(ROLLING.start + h * H), v: h })) };
    const config = { data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }], scales: { x: { type: 'utc' } } };
    const scene = sceneOf(new ChartBuilder({ config, data, range: ROLLING, hass }));
    const values = scene.scales.x.ticks.map((t) => t.value);
    const step = values[1] - values[0];
    for (const v of values) assert.equal((v.getUTCHours() * H) % step, 0);
    assert.ok(values.every((v) => v.getHours() !== 0), 'Warsaw midnight is 23:00 UTC: no tick there');
  });

  it('generates local ticks across DST changes and weeks from Monday', () => {
    // DST days of the current time zone (TZ varies in npm test): local midnights of a 25 h and a 23 h day.
    const dstDay = (hours) => {
      for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) {
        const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
        if (Math.round((next - d) / H) === hours) return d.getTime();
      }
      return null;
    };
    const fall = dstDay(25);
    const spring = dstDay(23);
    if (fall !== null) {
      assert.deepEqual(localTimeTicks(fall, fall + 25 * H, 6).map((d) => d.getHours()), [0, 3, 6, 9, 12, 15, 18, 21, 0]);
      // Hourly ticks are every absolute hour, so the repeated local hour appears twice.
      const hourly = localTimeTicks(fall + H, fall + 5 * H, 5).map((d) => d.getHours());
      assert.deepEqual(hourly, [1, 2, 3, 4, 5].map((k) => new Date(fall + k * H).getHours()));
      assert.equal(new Set(hourly).size, hourly.length - 1, 'the repeated hour appears twice');
    }
    if (spring !== null) {
      assert.deepEqual(localTimeTicks(spring, spring + 23 * H, 6).map((d) => d.getHours()), [0, 3, 6, 9, 12, 15, 18, 21, 0]);
      const days = localTimeTicks(spring - 2 * 864e5, spring + 2 * 864e5, 4);
      assert.ok(days.every((d) => d.getHours() === 0 && d.getMinutes() === 0));
    }
    const weeks = localTimeTicks(NOW - 30 * 864e5, NOW, 5);
    assert.ok(weeks.length >= 3 && weeks.every((d) => d.getDay() === 1 && d.getHours() === 0), weeks.join('\n'));
  });

  it('offers the local scale to definitions and custom marks, with nice on local boundaries', () => {
    const builder = new ChartBuilder({ config: { definition: 'return null;' }, data: {}, range: ROLLING, hass });
    const s = builder.helpers.scaleTime().domain([new Date(ROLLING.start + 7 * 6e4), new Date(ROLLING.end)]);
    const niced = s.copy().nice(5).domain();
    assert.deepEqual(niced.map((d) => [d.getHours(), d.getMinutes()]), [[12, 0], [18, 0]]);
    assert.equal(s.tickFormat()(new Date(2026, 11, 6, 13)), '13:00');
  });
});

describe('automatic series (z)', () => {
  const two = (a, b) => ({
    today: [0, 1, 2].map((h) => ({ t: at(h), v: a + h, series: 'Outdoor' })),
    yesterday: [0, 1, 2].map((h) => ({ t: at(h), v: b + h, series: 'Outdoor' })),
  });

  it('keeps two datasets of the same entity apart (offset: -1d without labels)', () => {
    const data = two(20, 10);
    const config = {
      data: { today: { history: 'sensor.t' }, yesterday: { history: 'sensor.t', offset: '-1d' } },
      marks: [{ lineY: { data: 'today', x: 't', y: 'v' } }, { lineY: { data: 'yesterday', x: 't', y: 'v', strokeDasharray: '4 4' } }],
    };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    assert.equal(tooltipAt(builder, data, at(1)), '01:00\nOutdoor · today: 21 °C\nOutdoor · yesterday: 11 °C');
    const { scene } = build(config, data);
    assert.deepEqual(scene.colors.domain, ['Outdoor · today', 'Outdoor · yesterday']);
  });

  it('shares one series between marks of one dataset (area under a line)', () => {
    const data = { t: series([20, 21]).map((r) => ({ ...r, series: 'Living room' })) };
    const config = { data: { t: { history: 'sensor.t' } }, marks: [{ areaY: { x: 't', y: 'v', fillOpacity: 0.2 } }, { lineY: { x: 't', y: 'v' } }] };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    assert.equal(tooltipAt(builder, data, at(0)), '00:00\nLiving room: 20 °C');
    assert.deepEqual(build(config, data).scene.colors.domain, ['Living room']);
  });

  it('names the entities of a labelled multi-entity mark', () => {
    const data = { r: [...series([20, 21], { series: 'Living room' }), ...series([30, 31], { series: 'Kitchen' })] };
    const config = { data: { r: { history: ['sensor.a', 'sensor.b'] } }, marks: [{ lineY: { x: 't', y: 'v', label: 'temperature', unit: '°C' } }] };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    assert.equal(tooltipAt(builder, data, at(0)), '00:00\ntemperature · Living room: 20 °C\ntemperature · Kitchen: 30 °C');
  });

  it('names the entities of a labelled mark with an explicit z', () => {
    const data = { k: [{ day: '5.12', v: 3, series: 'bought' }, { day: '5.12', v: 1, series: 'sold' }] };
    const config = { data: { k: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v', z: 'series', layout: 'group', label: 'grid', unit: 'kWh' } }] };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    const spec = builder._spec(data);
    const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
    assert.equal(spec.tooltip.formatGroup(scene.points), '5.12\ngrid · bought: 3 kWh\ngrid · sold: 1 kWh');
  });

  it('keeps z = label for a single labelled mark (legend by labels)', () => {
    const data = { t: series([1, 2]) };
    const config = {
      data: { t: { history: 'sensor.t' } },
      marks: [{ lineY: { x: 't', y: 'v', label: 'flow' } }, { lineY: { x: 't', y: '= d.v + 1', label: 'return' } }],
      color: { domain: ['flow', 'return'], legend: true },
    };
    assert.deepEqual(build(config, data).scene.colors.domain, ['flow', 'return']);
  });

  it('names the columns of wide rows', () => {
    const data = { m: [{ t: at(0), pv: 2, house: 1.5 }, { t: at(1), pv: 0, house: 1 }] };
    const config = {
      data: { m: { history: { pv: 'sensor.pv', house: 'sensor.house' }, names: { pv: 'panels' }, units: { pv: 'kW', house: 'kW' } } },
      marks: [{ lineY: { x: 't', y: 'pv' } }, { lineY: { x: 't', y: 'house' } }],
    };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass });
    assert.equal(tooltipAt(builder, data, at(0)), '00:00\npanels: 2 kW\nhouse: 1,5 kW');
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
    assert.ok(ticksOf(big.scene, 'y').includes('10 000'.replace(' ', ' ')), ticksOf(big.scene, 'y').join(' '));
  });

  it('rounds the default y domain tightly on the default card height', () => {
    const data = { a: series([-1.7, 6.1]), b: series([0, 3]) };
    const config = {
      data: { a: { history: 'sensor.t' }, b: { history: 'sensor.t' } },
      marks: [{ lineY: { data: 'a', x: 't', y: 'v', label: 'today' } }, { lineY: { data: 'b', x: 't', y: 'v', label: 'yesterday' } }],
      color: { domain: ['today', 'yesterday'], legend: true },
    };
    const domainAt = (height, extra = {}) => {
      const builder = new ChartBuilder({ config: { ...config, height, ...extra }, data, range: RANGE, hass });
      return sceneOf(builder, { width: 600, height }).scales.y.domain;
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

describe('derived categories', () => {
  it('leaves day / hour / weekday fields of literal rows alone', () => {
    const data = { r: [{ day: 'Mon', v: 3 }, { day: 'Tue', v: 4 }] };
    const { scene } = build({ data: { r: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v' } }] }, data);
    assert.deepEqual(scene.scales.x.domain, ['Mon', 'Tue']);
    assert.ok(scene.points.every((p) => Number.isFinite(p.x)));
    const hours = build({ data: { r: { rows: [] } }, marks: [{ barY: { x: 'hour', y: 'v' } }] }, { r: [{ hour: '08:00', v: 3 }] });
    assert.deepEqual(hours.scene.scales.x.domain, ['08:00']);
  });

  it('gives fetched rows a slot for every local day the window touches', () => {
    const rolling = { start: NOW - 7 * 864e5, end: NOW, now: NOW };
    const data = { e: [{ day: PL.day(new Date(NOW)), v: 1 }] };
    const config = { data: { e: { statistics: 'sensor.t', period: 'day' } }, marks: [{ barY: { x: 'day', y: 'v' } }] };
    const domain = (range) => sceneOf(new ChartBuilder({ config, data, range, hass })).scales.x.domain;
    assert.equal(domain(rolling).length, 8, 'a rolling 7 d window starts and ends inside a day');
    const today = new Date(NOW);
    today.setHours(0, 0, 0, 0);
    const aligned = { start: today.getTime() - 6 * 864e5, end: today.getTime() + 864e5, now: NOW };
    assert.deepEqual(domain(aligned), [...Array(7).keys()].map((i) => PL.day(new Date(aligned.start + i * 864e5 + 12 * H))));
  });
});

describe('grouped tooltip with raw history', () => {
  const MIN = 6e4;
  // Two entities changing at different times: no two rows share a time.
  const data = {
    r: [
      { t: at(0), v: 20, series: 'Living room' }, { t: at(1) - 0 + 7 * MIN, v: 21, series: 'Living room' },
      { t: at(0.1), v: 30, series: 'Kitchen' }, { t: new Date(START + H + 23 * MIN), v: 31, series: 'Kitchen' },
    ].map((r) => ({ ...r, t: new Date(r.t) })),
  };
  const config = { data: { r: { history: ['sensor.a', 'sensor.b'] } }, marks: [{ lineY: { x: 't', y: 'v', curve: 'step', unit: '°C' } }] };
  const range = { start: START, end: START + 4 * H, now: START + 2 * H };

  it('lists every series at the hovered time, step-wise, in mark and series order', () => {
    const builder = new ChartBuilder({ config, data, range, hass });
    assert.equal(tooltipAt(builder, data, new Date(START + H + 7 * MIN)), '01:07\nLiving room: 21 °C\nKitchen: 30 °C');
    assert.equal(tooltipAt(builder, data, new Date(START + H + 23 * MIN)), '01:23\nLiving room: 21 °C\nKitchen: 31 °C');
    // Before a series' first row it has no value.
    assert.equal(tooltipAt(builder, data, at(0)), '00:00\nLiving room: 20 °C');
  });

  it('fills series of other marks too, but not past now or with nearest focus', () => {
    const marks = [{ lineY: { data: 'a', x: 't', y: 'v', label: 'a' } }, { lineY: { data: 'b', x: 't', y: 'v', label: 'b' } }];
    const d2 = { a: [{ t: at(0), v: 1 }, { t: at(2), v: 2 }], b: [{ t: at(1), v: 5 }] };
    const c2 = { data: { a: { history: 'sensor.t' }, b: { history: 'sensor.t' } }, marks };
    const builder = new ChartBuilder({ config: c2, data: d2, range, hass });
    assert.equal(tooltipAt(builder, d2, at(1)), '01:00\na: 1 °C\nb: 5 °C');
    const later = { a: [...d2.a, { t: at(3), v: 3 }], b: d2.b };
    assert.equal(tooltipAt(new ChartBuilder({ config: c2, data: later, range, hass }), later, at(3)), '03:00\na: 3 °C', 'b has no data after now');
    const nearest = new ChartBuilder({ config: { ...c2, focus: 'nearest' }, data: d2, range, hass });
    assert.equal(tooltipAt(nearest, d2, at(1)), '01:00\nb: 5 °C');
  });
});

describe('prototype keys and curves', () => {
  it('treats Object.prototype names as ordinary names', () => {
    const states = { 'sensor.t': { state: '1', attributes: { friendly_name: 'constructor', unit_of_measurement: '°C' } } };
    const h = { ...hass, states };
    const data = { k: [{ day: '5.12', v: 3.456, series: 'constructor' }] };
    const config = { data: { k: { rows: [] } }, marks: [{ barY: { x: 'day', y: 'v', z: 'series', precision: { bought: 0 } } }] };
    const builder = new ChartBuilder({ config, data, range: RANGE, hass: h });
    const spec = builder._spec(data);
    const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
    assert.equal(spec.tooltip.formatGroup([scene.points[0]]), '5.12\nconstructor: 3,5');
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineY: { data: 'constructor' } }] }, { t: [] }), /no dataset "constructor"/);
    assert.throws(() => build({ data: { t: {} }, marks: [{ toString: {} }] }, { t: [] }), /unknown mark "toString"/);
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineY: { x: 't', y: 'v', curve: 'constructor' } }] }, { t: [] }), /unknown curve "constructor"/);
    assert.throws(() => build({ data: { t: {} }, marks: [{ lineY: { x: 't', y: 'v' } }], scales: { y: { type: 'constructor' } } }, { t: [] }), /unknown scale type "constructor"/);
    assert.equal(builder._at(at(0))('toString'), null);
  });

  it('rejects curve on marks without a curve option and adapts it for areaX', () => {
    const data = { m: [{ t: at(0), pv: 2, house: 1.5 }, { t: at(1), pv: 0, house: 1 }] };
    const config = { data: { m: { rows: [] } }, marks: [{ differenceY: { x: 't', y1: 'house', y2: 'pv', curve: 'smooth' } }] };
    assert.throws(() => build(config, data), /mark "differenceY" has no curve option; curve works on lineY, lineX, areaY, .*areaX/);
    const rows = { r: [{ y: 0, v: 1 }, { y: 1, v: 3 }, { y: 2, v: 2 }] };
    const area = (curve) => build({ data: { r: { rows: [] } }, marks: [{ areaX: { x: 'v', y: 'y', ...(curve ? { curve } : {}) } }] }, rows).svg;
    assert.notEqual(area('monotone-y'), area(null), 'the curve changes the path');
  });
});

describe('definition escape hatch', () => {
  const data = { t: series([1, 2.25]) };
  const definition = "return {marks: [tc.lineY(data.t, {x: 't', y: 'v'})], scales: {x: {scale: helpers.scaleTime}, y: {scale: helpers.scaleLinear}}};";

  it('gets the card tooltip when it returns none', () => {
    const builder = new ChartBuilder({ config: { data: { t: { history: 'sensor.t' } }, definition }, data, range: RANGE, hass });
    const definitionOut = builder.build();
    const scene = tc.createChartScene(definitionOut, { width: 600, height: 220 });
    assert.equal(definitionOut.tooltip.formatGroup([scene.points[1]]), '01:00\n2,3');
    assert.ok(ticksOf(scene, 'x').includes('00:00'), 'helpers.scaleTime: local ticks');
  });

  it('keeps its own tooltip, or none with tooltip: false', () => {
    const own = "return {marks: [tc.lineY(data.t, {x: 't', y: 'v'})], scales: {x: {scale: helpers.scaleTime}, y: {scale: helpers.scaleLinear}}, tooltip: false};";
    const builder = new ChartBuilder({ config: { data: { t: { history: 'sensor.t' } }, definition: own }, data, range: RANGE, hass });
    assert.doesNotThrow(() => tc.createChartScene(builder.build(), { width: 600, height: 220 }));
    const fmt = new ChartBuilder({ config: { data: {}, definition: 'return fmt(1.25, 1);' }, data, range: RANGE, hass }).build();
    assert.equal(fmt, '1,3', 'fmt is the number formatter');
  });
});
