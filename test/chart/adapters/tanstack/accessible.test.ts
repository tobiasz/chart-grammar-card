// The chart's text alternatives (data-series.ts, accessible.ts through ChartBuilder): the series as the tooltip names
// and writes them, the description, the table view's model; legend swatches of dashed lines.
import * as tc from '@tanstack/charts';
import { renderChartSvg } from '@tanstack/charts/svg';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChartBuilder } from '../../../../src/chart/adapters/tanstack/chart-builder.ts';
import type { CardConfig } from '../../../../src/chart/domain/config.ts';
import type { Datasets } from '../../../../src/core/domain/rows.ts';
import type { ChartWindow } from '../../../../src/core/domain/time.ts';
import type { TestHass } from '../../../fixtures/pipeline.ts';
import { at, builder, H, hass, PL, RANGE, series, START, tooltipAt } from './helpers.ts';

const EN: TestHass = { ...hass, locale: { language: 'en' } };

function built(config: CardConfig, data: Datasets, range: ChartWindow = RANGE, h: TestHass = hass): ChartBuilder {
  const b = builder(config, data, range, { hass: h });
  b.build();
  return b;
}
const table = (b: ChartBuilder): string[][] => b.table().rows.map((r) => [r.header, ...r.cells]);
const temperature = (marks: CardConfig['marks'], extra: Partial<CardConfig> = {}): CardConfig => ({ data: { t: { history: 'sensor.t' } }, marks, ...extra });

describe('description', () => {
  it('says the window, each series with its extent and unit, and its value now', () => {
    const config = temperature([{ lineY: { x: 't', y: 'v', label: 'temperatura' } }]);
    const data = { t: series([20, 21.5, 22]) };
    assert.equal(built(config, data).description(), 'Ostatnie 24 godziny. temperatura: od 20 do 22 °C, teraz 22 °C.');
    assert.equal(built(config, data, RANGE, EN).description(), 'Last 24 hours. temperatura: 20 to 22 °C, now 22 °C.');
    const today = { ...config, span: { length: '24h', start: 'day' as const } };
    assert.equal(built(today, data).description(), 'Dzisiaj. temperatura: od 20 do 22 °C, teraz 22 °C.');
  });

  it('has a value now only over time, with now in the window and without an offset', () => {
    const data = { t: series([20, 22]), y: series([10, 12]) };
    const config: CardConfig = {
      data: { t: { history: 'sensor.t' }, y: { history: 'sensor.t', offset: '-1d' } },
      marks: [{ lineY: { data: 't', x: 't', y: 'v', label: 'dziś' } }, { lineY: { data: 'y', x: 't', y: 'v', label: 'wczoraj' } }],
    };
    assert.equal(built(config, data).description(), 'Ostatnie 24 godziny. dziś: od 20 do 22 °C, teraz 22 °C. wczoraj: od 10 do 12 °C.');
    const past: ChartWindow = { ...RANGE, now: RANGE.end + 48 * H };
    assert.doesNotMatch(built(config, data, past).description(), /teraz/);
    const bars = temperature([{ barY: { x: 'day', y: 'v', label: 'dzień' } }]);
    assert.equal(built(bars, { t: series([3, 5]) }).description(), 'Ostatnie 24 godziny. dzień: od 3 do 5 °C.', 'categories');
  });

  it('writes one value once, no numbers as no data, and the series after five as a count', () => {
    assert.equal(built(temperature([{ dot: { x: 't', y: 'v', label: 'a' } }]), { t: series([4, 4]) }).description(), 'Ostatnie 24 godziny. a: 4 °C, teraz 4 °C.');
    const gaps = { t: [{ t: at(1), v: null }] };
    assert.equal(built(temperature([{ lineY: { x: 't', y: 'v', label: 'a' } }]), gaps).description(), 'Ostatnie 24 godziny. a: brak danych.');
    assert.equal(built(temperature([{ lineY: { x: 't', y: 'v' } }]), { t: [] }).description(), 'Ostatnie 24 godziny.');
    const rooms = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const many = rooms.flatMap((series, i) => [{ t: at(0), v: i, series }]);
    const description = built({ data: { r: { history: rooms } }, marks: [{ lineY: { x: 't', y: 'v' } }] }, { r: many }).description();
    assert.match(description, /^Ostatnie 24 godziny\. a: 0, teraz 0\. .* e: 4, teraz 4\. i jeszcze 2\.$/);
  });

  it('a definition is described by its window', () => {
    const config: CardConfig = { data: { t: { history: 'sensor.t' } }, definition: 'return {marks: [tc.dot(data.t, {x: "t", y: "v"})]}' };
    assert.equal(built(config, { t: series([1]) }).description(), 'Ostatnie 24 godziny.');
  });
});

describe('table view', () => {
  it('a row per time, a column per series with its unit, values as the tooltip writes them', () => {
    const config = temperature([{ lineY: { x: 't', y: 'v', label: 'temperatura', precision: 2 } }, { ruleY: { values: [21] } }]);
    const b = built(config, { t: series([20, 21.256, 22]) });
    const model = b.table();
    assert.deepEqual(model.columns, ['Czas', 'temperatura (°C)']);
    assert.deepEqual(table(b), [['00:00', '20'], ['01:00', '21,26'], ['02:00', '22']]);
    assert.equal(model.caption, 'Ostatnie 24 godziny');
    assert.equal(built({ ...config, name: 'Salon' }, { t: series([20]) }).table().caption, 'Salon · Ostatnie 24 godziny');
    assert.equal(tooltipAt(b, { t: series([20, 21.256, 22]) }, at(1)), '01:00\ntemperatura: 21,26 °C');
  });

  it('dates rows over several days, days at midnights, months at month starts', () => {
    const days = (n: number, step: number) => Array.from({ length: n }, (_, i) => ({ t: new Date(START + i * step), v: i }));
    const config = temperature([{ lineY: { x: 't', y: 'v', label: 'a' } }]);
    assert.deepEqual(table(built(config, { t: days(2, 30 * H) }))[1]?.[0], PL.dateTime(new Date(START + 30 * H)));
    assert.deepEqual(table(built(config, { t: days(2, 18 * H) }))[1]?.[0], PL.time(new Date(START + 18 * H)), 'one day: times');
    assert.deepEqual(table(built(config, { t: days(2, 24 * H) })).map((r) => r[0]), [PL.day(new Date(START)), PL.day(new Date(START + 24 * H))]);
    const months = [new Date(2026, 9, 1), new Date(2026, 10, 1)].map((t, v) => ({ t, v }));
    assert.deepEqual(table(built(config, { t: months })).map((r) => r[0]), ['paź 2026', 'lis 2026']);
    assert.equal(built(config, { t: days(2, 24 * H) }).table().columns[0], 'Data');
  });

  it('keys bars on a time axis by their row\'s t, as their tooltip heading', () => {
    const rows = [0, 1].map((h) => ({ t: at(h), end: at(h + 1), v: h / 10 }));
    const config: CardConfig = { data: { p: { rows: [] } }, marks: [{ barY: { x: '= new Date((+d.t + +d.end) / 2)', y: 'v', label: 'cena', unit: 'zł', precision: 2 } }] };
    const b = built(config, { p: rows });
    assert.deepEqual(b.table().columns, ['Czas', 'cena (zł)']);
    assert.deepEqual(table(b), [['00:00', '0'], ['01:00', '0,1']]);
  });

  it('pivots heatmap cells: a row per y category, a column per x (hours as times of day)', () => {
    const rows = [0, 1, 25].map((h) => ({ t: at(h), v: h, hour: at(h).getHours(), day: PL.day(at(h)) }));
    const config: CardConfig = { data: { e: { statistics: 'sensor.t' } }, marks: [{ cell: { x: 'hour', y: 'day', color: 'v', precision: 0 } }] };
    const b = built(config, { e: rows }, { ...RANGE, end: RANGE.end + 24 * H });
    const model = b.table();
    assert.deepEqual(model.columns, ['Dzień', '00:00', '01:00']);
    assert.equal(model.caption, 'Ostatnie 24 godziny · e (°C)', 'the series (here the dataset) and its unit');
    assert.deepEqual(table(b), [[PL.day(at(0)), '0', '1'], [PL.day(at(25)), '', '25']]);
  });

  it('a range per bin; the header from the axis label, else what the rows are', () => {
    const bins = [{ x1: 20, x2: 20.5, count: 3 }, { x1: 20.5, x2: 21, count: 5 }];
    const config: CardConfig = {
      data: { b: { rows: [] } },
      marks: [{ rect: { x1: 'x1', x2: 'x2', y1: '= 0', y2: 'count', label: 'czas', unit: 'h', precision: 0 } }],
      scales: { x: { format: { unit: '°C', precision: 1 } } },
    };
    const b = built(config, { b: bins });
    assert.deepEqual(b.table().columns, ['Przedział', 'czas (h)']);
    assert.deepEqual(table(b), [['20 °C – 20,5 °C', '3'], ['20,5 °C – 21 °C', '5']]);
    const labelled = built({ ...config, scales: { x: { label: 'temperatura' } } }, { b: bins });
    assert.equal(labelled.table().columns[0], 'temperatura');
    const hours = built({ data: { p: { rows: [] } }, marks: [{ barY: { x: 'hour', y: 'v', label: 'moc' } }] }, { p: [{ hour: 13, v: 1 }] });
    assert.deepEqual([hours.table().columns[0], table(hours)[0]?.[0]], ['Godzina', '13:00']);
  });

  it('both ends of a difference; no decorative, annotation or full-width marks; one column per name', () => {
    const wide = [0, 1].map((h) => ({ t: at(h), pv: h + 1, house: 2 }));
    const config: CardConfig = {
      data: { p: { history: { pv: 'sensor.pv', house: 'sensor.house' }, names: { pv: 'słońce', house: 'dom' }, units: { pv: 'kW', house: 'kW' } } },
      marks: [
        { rect: { x: 'full', y1: '= 0', y2: '= 1', fill: '#fff' } },
        { areaY: { x: 't', y: 'pv', decorative: true } },
        { differenceY: { x: 't', y1: 'house', y2: 'pv' } },
        { dot: { x: 't', y: 'pv', label: 'słońce', tooltip: false } },
        { ruleX: { values: [at(1)] } },
        { text: { x: 't', y: 'pv', text: 'pv' } },
      ],
    };
    const b = built(config, { p: wide });
    assert.deepEqual(b.table().columns, ['Czas', 'słońce (kW)', 'dom (kW)']);
    assert.deepEqual(table(b), [['00:00', '1', '2'], ['01:00', '2', '2']]);
  });

  it('fills raw states step-wise with grouped focus, as the tooltip; not with nearest focus', () => {
    const rows = [
      { t: at(0), v: 1, series: 'A' }, { t: at(1), v: 5, series: 'B' }, { t: at(2), v: 2, series: 'A' },
    ];
    const config: CardConfig = { data: { r: { history: ['sensor.a', 'sensor.b'] } }, marks: [{ lineY: { x: 't', y: 'v' } }] };
    assert.deepEqual(table(built(config, { r: rows })), [['00:00', '1', ''], ['01:00', '1', '5'], ['02:00', '2', '5']]);
    assert.deepEqual(table(built({ ...config, focus: 'nearest' }, { r: rows })), [['00:00', '1', ''], ['01:00', '', '5'], ['02:00', '2', '']]);
  });

  it('names the series of a facet by its cell unless the name has it', () => {
    const rows = [{ t: at(0), v: 1, series: 'Salon' }, { t: at(13), v: 2, series: 'Salon' }];
    const rooms: CardConfig = { data: { r: { history: ['sensor.a'] } }, facet: { by: 'series' }, marks: [{ lineY: { x: 't', y: 'v' } }] };
    assert.deepEqual(built(rooms, { r: rows }).table().columns, ['Czas', 'Salon']);
    const halves: CardConfig = { ...rooms, facet: { by: "= d.t.getHours() < 12 ? 'am' : 'pm'" }, marks: [{ lineY: { x: 't', y: 'v', label: 'temp' } }] };
    assert.deepEqual(built(halves, { r: rows }).table().columns, ['Czas', 'am · temp', 'pm · temp']);
  });

  it('writes a value without a unit or precision in its axis format', () => {
    const rows = [{ day: '1.12', share: 0.25, series: 'a' }, { day: '1.12', share: 0.75, series: 'b' }];
    const config: CardConfig = {
      data: { s: { statistics: ['sensor.a', 'sensor.b'] } },
      marks: [{ barY: { x: 'day', y: 'share', z: 'series' } }],
      scales: { y: { format: '= fmt(v * 100, 0) + "%"' } },
    };
    const b = built(config, { s: rows });
    assert.deepEqual(b.table().columns, ['Dzień', 'a', 'b']);
    assert.deepEqual(table(b), [['1.12', '25%', '75%']]);
    assert.equal(b.description(), 'Ostatnie 24 godziny. a: 25%. b: 75%.');
  });

  it('shows the latest 500 rows, and says so in the caption', () => {
    const rows = Array.from({ length: 600 }, (_, i) => ({ t: new Date(START + i * 6e4), v: i }));
    const model = built(temperature([{ lineY: { x: 't', y: 'v', label: 'a' } }]), { t: rows }).table();
    assert.equal(model.rows.length, 500);
    assert.equal(model.total, 600);
    assert.equal(model.rows.at(-1)?.cells[0], '599');
    assert.equal(model.caption, 'Ostatnie 24 godziny · ostatnie 500 z 600 wierszy');
  });

  it('a definition: its points by group, keyed by x, named by the fields holding x and y', () => {
    const config: CardConfig = { data: { d: { rows: [] } }, definition: "return {marks: [tc.barY(data.d, {x: 'day', y: 'hours'})], scales: {x: {scale: helpers.scaleBand}, y: {scale: helpers.scaleLinear}}}" };
    const data = { d: [{ day: '1.12', hours: 5.25 }, { day: '2.12', hours: 3 }] };
    const b = builder(config, data, RANGE);
    const scene = tc.createChartScene(b.build(), { width: 400, height: 200 });
    const model = b.table(scene.points);
    assert.deepEqual(model.columns, ['Dzień', 'hours']);
    assert.deepEqual(model.rows.map((r) => [r.header, ...r.cells]), [['1.12', '5,3'], ['2.12', '3']]);
  });
});

describe('legend swatches', () => {
  const legend = (marks: CardConfig['marks']): string[] => {
    const config: CardConfig = { data: { t: { history: 'sensor.t' } }, marks, color: { legend: true } };
    const data = { t: series([1, 2]) };
    const svg = renderChartSvg(tc.createChartScene(builder(config, data).build(), { width: 600, height: 200 }), { ariaLabel: 'x' });
    return [...svg.matchAll(/<(\w+) data-ts-key="legend-(line|dot):[^"]*"[^>]*>/g)].map((m) => m[0]);
  };

  it('draws every line of the legend as a short line in its own dash when one is dashed', () => {
    const swatches = legend([
      { lineY: { x: 't', y: 'v', label: 'dziś', strokeWidth: 2.5 } },
      { lineY: { x: 't', y: 'v', label: 'wczoraj', strokeDasharray: '4 4' } },
      { barY: { x: 't', y: 'v', label: 'słupki' } },
    ]);
    assert.equal(swatches.length, 3);
    assert.match(swatches[0] ?? '', /^<line data-ts-key="legend-line:dziś"[^>]*stroke-width="2.5"/);
    assert.doesNotMatch(swatches[0] ?? '', /dasharray/);
    assert.match(swatches[1] ?? '', /^<line data-ts-key="legend-line:wczoraj"[^>]*stroke-dasharray="4 4"/);
    assert.match(swatches[2] ?? '', /^<circle data-ts-key="legend-dot:słupki"/);
  });

  it('keeps the legend as it is without a dashed line', () => {
    const swatches = legend([{ lineY: { x: 't', y: 'v', label: 'a' } }, { lineY: { x: 't', y: 'v', label: 'b', strokeWidth: 3 } }]);
    assert.equal(swatches.length, 2);
    assert.ok(swatches.every((s) => s.startsWith('<circle data-ts-key="legend-dot:string:')), 'TanStack\'s own dots');
  });
});
