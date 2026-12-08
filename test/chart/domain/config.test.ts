// The checks setConfig makes (parseCardConfig): datasets (their own checks are datasets.test.ts), `accessibility:`,
// `highlight:`, `interactions:` and `legend:`; the entities the config's expressions read by name.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type CardConfig, descriptionOption, expressionEntities, highlightMode, interactionOptions, legendToggle,
  parseCardConfig, tableOption,
} from '../../../src/chart/domain/config.ts';

const card = (data: unknown): unknown => ({ data, marks: [] });

describe('datasets in the card config', () => {
  it('checks datasets at setConfig', () => {
    assert.throws(() => parseCardConfig(card({ a: { from: 'missing' } })), /dataset "a": from: no dataset "missing" in data:/);
    assert.throws(() => parseCardConfig(card({ a: { list: 'sensor.a' } })), /dataset "a": list: needs attribute:/);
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
