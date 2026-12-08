// The checks setConfig makes on `data:` (checkDatasets) and the readers over it: sources, derived datasets (`from:`)
// and their order, row steps, list and state entities, forecast subscriptions and fetched datasets.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkDatasets, datasetOrder, type DatasetsConfig, forecastKeys, isFetchedDataset, listEntities, rowStep, sourceOf,
  stateEntities,
} from '../../../src/core/domain/datasets.ts';

const H = 36e5;
const check = (d: unknown): void => checkDatasets(d as DatasetsConfig);
const data = (d: unknown): DatasetsConfig => d as DatasetsConfig;

describe('dataset checks', () => {
  it('accepts every kind of source and derived datasets', () => {
    assert.doesNotThrow(() => check({
      h: { history: 'sensor.a', resample: '1h', pipeline: [{ rollingWindow: { size: '24h', outputs: { a: { value: 'v', reduce: 'mean' } } } }] },
      s: { statistics: ['sensor.a', 'sensor.b'], period: 'day' },
      l: { list: 'sensor.price', attribute: ['raw_today', 'raw_tomorrow'], fields: { t: 'start', v: '= d.value' } },
      f: { forecast: 'weather.home', type: 'daily' },
      st: { state: ['sensor.a', 'sensor.b'], fields: { v: '= d.forecast' } },
      r: { rows: [{ y: 1 }] },
      hist: { from: 'h', filter: 'v > 0', pipeline: [{ binX: { value: 'v' } }], names: { count: 'hours' }, unit: 'h', units: {} },
      both: { from: ['h', 'l', 'hist'], filter: "d.dataset !== 'l'" },
    }));
  });

  it('rejects a source or row options together with from:', () => {
    for (const option of ['history', 'statistics', 'list', 'forecast', 'state', 'rows']) {
      assert.throws(() => check({ a: { history: 'sensor.a' }, b: { from: 'a', [option]: 'sensor.x' } }),
        new RegExp(`^Error: dataset "b": ${option}: cannot be combined with from: \\(a derived dataset takes filter, pipeline, names, unit, units\\)$`));
    }
    assert.throws(() => check({ a: { history: 'sensor.a' }, b: { from: 'a', resample: '1h', transform: 'v' } }),
      /dataset "b": resample:, transform: cannot be combined with from:/);
    for (const from of [[], [1], 7, null]) {
      assert.throws(() => check({ a: { history: 'sensor.a' }, b: { from } }), /dataset "b": from: names a dataset, or a list of datasets/);
    }
    assert.throws(() => check({ a: { history: 'sensor.a' }, b: { from: ['a', 'a'] } }), /dataset "b": from: names "a" twice/);
  });

  it('rejects from: naming no dataset, and datasets deriving from each other', () => {
    assert.throws(() => check({ a: { from: 'missing' } }), /dataset "a": from: no dataset "missing" in data:/);
    assert.throws(() => check({ a: { from: 'a' } }), /datasets derive from each other: a → a/);
    assert.throws(() => check({ x: { history: 'sensor.x' }, a: { from: 'c' }, b: { from: 'a' }, c: { from: 'b' } }),
      /datasets derive from each other: a → c → b → a/);
    assert.throws(() => check({ a: { from: 'constructor' } }), /from: no dataset "constructor"/);
    assert.throws(() => check({ a: { rows: [] }, b: { from: ['a', 'missing'] } }), /dataset "b": from: no dataset "missing" in data:/);
    assert.throws(() => check({ a: { rows: [] }, b: { from: ['a', 'c'] }, c: { from: 'b' } }), /datasets derive from each other: b → c → b/);
  });

  it('keeps list and forecast alone, and checks their options', () => {
    assert.throws(() => check({ a: { list: 'sensor.a', attribute: 'x', history: 'sensor.a' } }), /dataset "a": one source per dataset, not history: and list:/);
    assert.throws(() => check({ a: { forecast: 'weather.home', rows: [] } }), /one source per dataset, not rows: and forecast:/);
    assert.throws(() => check({ a: { state: 'sensor.a', history: 'sensor.a' } }), /one source per dataset, not history: and state:/);
    assert.throws(() => check({ a: { state: { x: 'sensor.a' } } }), /dataset "a": state: takes an entity or a list of entities/);
    assert.throws(() => check({ a: { list: 'sensor.a' } }), /dataset "a": list: needs attribute: \(the attribute holding the list\)/);
    assert.throws(() => check({ a: { list: { p: 'sensor.a' }, attribute: 'x' } }), /dataset "a": list: takes an entity or a list of entities/);
    assert.throws(() => check({ a: { forecast: 'weather.home', type: 'weekly' } }), /unknown forecast type "weekly" \(hourly, daily, twice_daily\)/);
    assert.throws(() => check({ a: { list: 'sensor.a', attribute: 'x', fields: { t: 3 } } }), /fields: maps output fields to item keys/);
    assert.throws(() => check({ a: { history: 'sensor.a', attribute: ['x', 'y'] } }), /history reads one attribute, not a list/);
    assert.throws(() => check({ a: null }), /dataset "a": expected a mapping of options/);
    // history together with statistics keeps its old meaning: history wins.
    assert.equal(sourceOf({ history: 'sensor.a', statistics: 'sensor.a' }), 'history');
  });

  it('checks the pipeline shape and transform names', () => {
    assert.throws(() => check({ a: { history: 'sensor.a', pipeline: { binX: {} } } }), /dataset "a": pipeline: is a list of steps/);
    assert.throws(() => check({ a: { history: 'sensor.a', pipeline: [{ binX: {} }, { movingAverage: {} }] } }),
      /dataset "a", pipeline step 2: unknown transform "movingAverage" \(rollingWindow, cumulative, normalize, binX, binY, binTimeX, groupBy, rank, select, fold, stackRowsY, waterfall\)/);
    assert.throws(() => check({ a: { history: 'sensor.a', pipeline: [{}] } }), /pipeline step 1: a step is one transform/);
  });
});

describe('dataset readers', () => {
  it('orders datasets after the ones they derive from, otherwise in config order', () => {
    assert.deepEqual(datasetOrder(data({ c: { from: 'b' }, a: { rows: [] }, b: { from: 'a' }, d: { rows: [] } })), ['a', 'b', 'c', 'd']);
    assert.deepEqual(datasetOrder(data({ x: { from: 'y' }, y: { history: 'sensor.y' } })), ['y', 'x']);
    assert.deepEqual(datasetOrder(data({ both: { from: ['b', 'a'] }, a: { rows: [] }, b: { from: 'a' } })), ['a', 'b', 'both']);
    assert.deepEqual(datasetOrder(undefined), []);
  });

  it('knows the row step from resample, the statistics period or the base dataset', () => {
    const d = data({
      r: { history: 'sensor.a', resample: '15min' },
      raw: { history: 'sensor.a' },
      s: { statistics: 'sensor.a', period: 'day' },
      s5: { statistics: 'sensor.a', period: '5minute' },
      sh: { statistics: 'sensor.a' },
      m: { statistics: 'sensor.a', period: 'month' },
      l: { list: 'sensor.p', attribute: 'x' },
      d1: { from: 'r' },
      d2: { from: 'd1' },
      // Several: their shared step, else none.
      same: { from: ['r', 'd2'] },
      mixed: { from: ['r', 's'] },
      partly: { from: ['r', 'raw'] },
    });
    const keys = ['r', 'raw', 's', 's5', 'sh', 'm', 'l', 'd1', 'd2', 'same', 'mixed', 'partly', 'missing'];
    const steps = Object.fromEntries(keys.map((k) => [k, rowStep(d, k)]));
    const ms = (n: number): { months: number; ms: number } => ({ months: 0, ms: n });
    assert.deepEqual(steps, {
      r: ms(H / 4), raw: null, s: ms(24 * H), s5: ms(H / 12), sh: ms(H), m: { months: 1, ms: 0 }, l: null, d1: ms(H / 4), d2: ms(H / 4),
      same: ms(H / 4), mixed: null, partly: null, missing: null,
    });
    assert.deepEqual(rowStep(data({ q: { history: 'sensor.a', resample: '3mo' } }), 'q'), { months: 3, ms: 0 });
  });

  it('lists the entities of list datasets and the forecasts to subscribe to, each once', () => {
    const d = data({
      a: { list: ['sensor.price', 'sensor.solar_today'], attribute: 'x' },
      b: { list: 'sensor.price', attribute: 'y' },
      h: { forecast: 'weather.home' },
      h2: { forecast: ['weather.home', 'weather.cabin'], type: 'hourly' },
      d: { forecast: 'weather.home', type: 'daily' },
      n: null,
    });
    assert.deepEqual(listEntities(d), ['sensor.price', 'sensor.solar_today']);
    assert.deepEqual(stateEntities(data({ a: { state: 'sensor.x' }, b: { state: ['sensor.x', 'sensor.y'] }, c: { list: 'sensor.z', attribute: 'x' } })), ['sensor.x', 'sensor.y']);
    assert.deepEqual(forecastKeys(d), [
      { entity: 'weather.home', type: 'hourly' }, { entity: 'weather.cabin', type: 'hourly' }, { entity: 'weather.home', type: 'daily' },
    ]);
  });

  it('treats lists, forecasts and datasets derived from fetched ones as fetched (window-wide categories)', () => {
    const d = data({
      h: { history: 'sensor.a' }, l: { list: 'sensor.p', attribute: 'x' }, f: { forecast: 'weather.home' }, r: { rows: [] },
      s: { state: 'sensor.a' }, fromH: { from: 'h' }, fromR: { from: 'r' }, loop: { from: 'loop' },
      both: { from: ['r', 'fromH'] }, literal: { from: ['r', 'fromR'] },
    });
    const fetched = Object.keys(d ?? {}).filter((k) => isFetchedDataset(d, k));
    assert.deepEqual(fetched, ['h', 'l', 'f', 's', 'fromH', 'both']);
    assert.equal(isFetchedDataset(d, null), false);
  });
});

