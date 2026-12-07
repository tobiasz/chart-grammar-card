// The dataset checks setConfig makes (parseCardConfig) and the readers over `data:`: sources, derived datasets
// (`from:`) and their order, row steps, list entities and forecast subscriptions; `accessibility:`, `highlight:`,
// `interactions:` and `legend:`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type CardConfig, datasetOrder, descriptionOption, expressionEntities, forecastKeys, highlightMode, interactionOptions, isFetchedDataset,
  legendToggle, listEntities, parseCardConfig, rowStep, sourceOf, stateEntities, tableOption,
} from '../../src/domain/config.ts';

const H = 36e5;
const card = (data: unknown): unknown => ({ data, marks: [] });
const data = (d: unknown): CardConfig['data'] => d as CardConfig['data'];

describe('dataset checks', () => {
  it('accepts every kind of source and derived datasets', () => {
    const config = parseCardConfig(card({
      h: { history: 'sensor.a', resample: '1h', pipeline: [{ rollingWindow: { size: '24h', outputs: { a: { value: 'v', reduce: 'mean' } } } }] },
      s: { statistics: ['sensor.a', 'sensor.b'], period: 'day' },
      l: { list: 'sensor.price', attribute: ['raw_today', 'raw_tomorrow'], fields: { t: 'start', v: '= d.value' } },
      f: { forecast: 'weather.home', type: 'daily' },
      st: { state: ['sensor.a', 'sensor.b'], fields: { v: '= d.forecast' } },
      r: { rows: [{ y: 1 }] },
      hist: { from: 'h', filter: 'v > 0', pipeline: [{ binX: { value: 'v' } }], names: { count: 'hours' }, unit: 'h', units: {} },
      both: { from: ['h', 'l', 'hist'], filter: "d.dataset !== 'l'" },
    }));
    assert.ok(config.data);
  });

  it('rejects a source or row options together with from:', () => {
    for (const option of ['history', 'statistics', 'list', 'forecast', 'state', 'rows']) {
      assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a' }, b: { from: 'a', [option]: 'sensor.x' } })),
        new RegExp(`^Error: dataset "b": ${option}: cannot be combined with from: \\(a derived dataset takes filter, pipeline, names, unit, units\\)$`));
    }
    assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a' }, b: { from: 'a', resample: '1h', transform: 'v' } })),
      /dataset "b": resample:, transform: cannot be combined with from:/);
    for (const from of [[], [1], 7, null]) {
      assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a' }, b: { from } })), /dataset "b": from: names a dataset, or a list of datasets/);
    }
    assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a' }, b: { from: ['a', 'a'] } })), /dataset "b": from: names "a" twice/);
  });

  it('rejects from: naming no dataset, and datasets deriving from each other', () => {
    assert.throws(() => parseCardConfig(card({ a: { from: 'missing' } })), /dataset "a": from: no dataset "missing" in data:/);
    assert.throws(() => parseCardConfig(card({ a: { from: 'a' } })), /datasets derive from each other: a → a/);
    assert.throws(() => parseCardConfig(card({ x: { history: 'sensor.x' }, a: { from: 'c' }, b: { from: 'a' }, c: { from: 'b' } })),
      /datasets derive from each other: a → c → b → a/);
    assert.throws(() => parseCardConfig(card({ a: { from: 'constructor' } })), /from: no dataset "constructor"/);
    assert.throws(() => parseCardConfig(card({ a: { rows: [] }, b: { from: ['a', 'missing'] } })), /dataset "b": from: no dataset "missing" in data:/);
    assert.throws(() => parseCardConfig(card({ a: { rows: [] }, b: { from: ['a', 'c'] }, c: { from: 'b' } })), /datasets derive from each other: b → c → b/);
  });

  it('keeps list and forecast alone, and checks their options', () => {
    assert.throws(() => parseCardConfig(card({ a: { list: 'sensor.a', attribute: 'x', history: 'sensor.a' } })), /dataset "a": one source per dataset, not history: and list:/);
    assert.throws(() => parseCardConfig(card({ a: { forecast: 'weather.home', rows: [] } })), /one source per dataset, not rows: and forecast:/);
    assert.throws(() => parseCardConfig(card({ a: { state: 'sensor.a', history: 'sensor.a' } })), /one source per dataset, not history: and state:/);
    assert.throws(() => parseCardConfig(card({ a: { state: { x: 'sensor.a' } } })), /dataset "a": state: takes an entity or a list of entities/);
    assert.throws(() => parseCardConfig(card({ a: { list: 'sensor.a' } })), /dataset "a": list: needs attribute: \(the attribute holding the list\)/);
    assert.throws(() => parseCardConfig(card({ a: { list: { p: 'sensor.a' }, attribute: 'x' } })), /dataset "a": list: takes an entity or a list of entities/);
    assert.throws(() => parseCardConfig(card({ a: { forecast: 'weather.home', type: 'weekly' } })), /unknown forecast type "weekly" \(hourly, daily, twice_daily\)/);
    assert.throws(() => parseCardConfig(card({ a: { list: 'sensor.a', attribute: 'x', fields: { t: 3 } } })), /fields: maps output fields to item keys/);
    assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a', attribute: ['x', 'y'] } })), /history reads one attribute, not a list/);
    assert.throws(() => parseCardConfig(card({ a: null })), /dataset "a": expected a mapping of options/);
    // history together with statistics keeps its old meaning: history wins.
    assert.equal(sourceOf({ history: 'sensor.a', statistics: 'sensor.a' }), 'history');
  });

  it('checks the pipeline shape and transform names at setConfig', () => {
    assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a', pipeline: { binX: {} } } })), /dataset "a": pipeline: is a list of steps/);
    assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a', pipeline: [{ binX: {} }, { movingAverage: {} }] } })),
      /dataset "a", pipeline step 2: unknown transform "movingAverage" \(rollingWindow, cumulative, normalize, binX, binY, binTimeX, groupBy, rank, select, fold, stackRowsY, waterfall\)/);
    assert.throws(() => parseCardConfig(card({ a: { history: 'sensor.a', pipeline: [{}] } })), /pipeline step 1: a step is one transform/);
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

  it('finds the entities that expressions read by name, for live redraws', () => {
    const config = {
      data: {
        a: { history: 'sensor.a', transform: "v * Number(hass.states['input_number.factor'].state)", filter: 'd.v > 0' },
        b: { list: 'sensor.p', attribute: 'x', fields: { v: '= d.value + Number(hass.states["input_number.fee"]?.state)' } },
        c: { from: 'a', filter: "d.v < hass.states['input_number.limit'].state && hass.states?.['input_number.factor']" },
        // `hass` in a pipeline accessor is not in scope: not read.
        e: { from: 'a', pipeline: [{ map: { outputs: { x: "= hass.states['input_number.ignored']" } } }] },
      },
      marks: [
        { ruleY: { values: "= [Number(hass.states['input_number.target'].state)]" } },
        { lineY: { data: 'a', x: 't', y: 'v', stroke: "= hass.states[`sun.sun`].state === 'below_horizon' ? '#888' : '#fb3'" } },
      ],
    } as unknown as CardConfig;
    assert.deepEqual(expressionEntities(config), ['input_number.factor', 'input_number.fee', 'input_number.limit', 'input_number.target', 'sun.sun']);
    const built = { data: { a: { history: 'sensor.a', filter: "hass.states['sensor.' + room]" } }, marks: [] } as unknown as CardConfig;
    assert.deepEqual(expressionEntities(built), [], 'a name built at run time');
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

describe('accessibility options', () => {
  const config = (accessibility: unknown): CardConfig => parseCardConfig({ data: { a: { history: 'sensor.a' } }, marks: [], accessibility });

  it('describes automatically and shows the table by default', () => {
    for (const a of [undefined, null, {}, { description: 'auto' }, { description: '  ' }]) {
      assert.deepEqual(descriptionOption(config(a)), { kind: 'auto' }, JSON.stringify(a));
      assert.equal(tableOption(config(a)), true);
    }
  });

  it('takes a fixed description, none, and no table', () => {
    assert.deepEqual(descriptionOption(config({ description: 'Heat pump flow and return' })), { kind: 'text', text: 'Heat pump flow and return' });
    assert.deepEqual(descriptionOption(config({ description: false })), { kind: 'none' });
    assert.equal(tableOption(config({ table: false })), false);
  });

  it('rejects options of the wrong type', () => {
    assert.throws(() => config('auto'), /^Error: accessibility: expected a mapping \(description, table\)$/);
    assert.throws(() => config({ description: 3 }), /^Error: accessibility.description: auto, a text or false$/);
    assert.throws(() => config({ description: true }), /accessibility.description/);
    assert.throws(() => config({ table: 'yes' }), /^Error: accessibility.table: true or false$/);
  });
});

describe('highlight', () => {
  const withHighlight = (highlight: unknown): unknown => ({ data: {}, marks: [], highlight });

  it('reads series and none, false as none, nothing as the default', () => {
    const mode = (highlight: unknown) => highlightMode(parseCardConfig(withHighlight(highlight)));
    assert.equal(mode(undefined), undefined);
    assert.equal(mode('series'), 'series');
    assert.equal(mode('none'), 'none');
    assert.equal(mode(false), 'none');
  });

  it('rejects anything else', () => {
    for (const highlight of [true, 'all', 'Series', 0, ['series'], null]) {
      assert.throws(() => parseCardConfig(withHighlight(highlight)), /^Error: highlight: .* is not series or none$/, JSON.stringify(highlight));
    }
    assert.throws(() => parseCardConfig(withHighlight(true)), /highlight: true is not series or none/);
  });
});

describe('interactions', () => {
  const config = (interactions: unknown, extra: Record<string, unknown> = {}): CardConfig => parseCardConfig({ data: {}, marks: [], interactions, ...extra });

  it('defaults to more-info and pinning, without zoom, brush or sync', () => {
    for (const i of [undefined, null, {}]) {
      assert.deepEqual(interactionOptions(config(i)), { tap: 'more-info', pin: true, zoom: false, brush: false, sync: null }, JSON.stringify(i));
    }
  });

  it('reads every option; brush implies zoom, a number is a group name', () => {
    assert.deepEqual(
      interactionOptions(config({ tap: 'none', pin: false, zoom: 'x', brush: false, sync: ' living-room ' })),
      { tap: 'none', pin: false, zoom: true, brush: false, sync: 'living-room' },
    );
    assert.deepEqual(interactionOptions(config({ brush: true })), { tap: 'more-info', pin: true, zoom: true, brush: true, sync: null });
    assert.equal(interactionOptions(config({ zoom: 'none', sync: 2 })).sync, '2');
    assert.equal(interactionOptions(config({ zoom: 'none' })).zoom, false);
  });

  it('rejects unknown options and values of the wrong type', () => {
    assert.throws(() => config('x'), /^Error: interactions: expected a mapping \(tap, pin, zoom, brush, sync\)$/);
    assert.throws(() => config({ zoom: 'x', pan: true }), /^Error: interactions: unknown option "pan" \(tap, pin, zoom, brush, sync\)$/);
    assert.throws(() => config({ tap: 'toggle' }), /^Error: interactions.tap: more-info or none, not "toggle"$/);
    assert.throws(() => config({ zoom: true }), /^Error: interactions.zoom: none or x, not true$/);
    assert.throws(() => config({ pin: 'yes' }), /^Error: interactions.pin: true or false$/);
    assert.throws(() => config({ brush: 1 }), /^Error: interactions.brush: true or false$/);
    for (const sync of ['', '  ', true, {}, Number.NaN]) assert.throws(() => config({ sync }), /^Error: interactions.sync: a group name/, String(sync));
  });

  it('rejects zoom and brush on small multiples and on a definition; tap, pin and sync work there', () => {
    assert.throws(() => config({ zoom: 'x' }, { facet: { by: 'series' } }), /^Error: interactions.zoom: not with facet:/);
    assert.throws(() => config({ brush: true }, { definition: 'return {}' }), /^Error: interactions.brush: not with definition:/);
    assert.doesNotThrow(() => config({ tap: 'none', pin: false, sync: 'a' }, { facet: { by: 'series' } }));
    assert.doesNotThrow(() => config({ zoom: 'none', sync: 'a' }, { definition: 'return {}' }));
  });
});

describe('legend', () => {
  const config = (color: unknown, legend?: unknown): CardConfig => parseCardConfig({ data: {}, marks: [], color, legend });

  it('toggles series by default where a categorical legend is drawn', () => {
    assert.equal(legendToggle(config({ legend: true })), true);
    assert.equal(legendToggle(config({ domain: ['a', 'b'], legend: { label: 'rooms' } }, { toggle: true })), true);
    assert.equal(legendToggle(config({ legend: true }, { toggle: false })), false);
    assert.equal(legendToggle(config({ range: ['#fff'] })), false, 'no legend');
    assert.equal(legendToggle(config({ type: 'continuous', legend: true })), false, 'a gradient legend has no items');
    assert.equal(legendToggle(config(undefined)), false);
  });

  it('rejects anything but a mapping with toggle', () => {
    assert.throws(() => config({ legend: true }, true), /^Error: legend: expected a mapping \(toggle\)$/);
    assert.throws(() => config({ legend: true }, { label: 'x' }), /^Error: legend: unknown option "label" \(toggle; the legend itself is color.legend\)$/);
    assert.throws(() => config({ legend: true }, { toggle: 'yes' }), /^Error: legend.toggle: true or false$/);
  });
});
