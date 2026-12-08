// Keeps the documented cards working: every examples/*.yaml and every complete card (a ```yaml block with
// `type: custom:chart-grammar-card`) in README.md and MIGRATION.md is fetched from the fake Home Assistant,
// built and laid out as a scene, as the card does in the browser. Each card's description and table view are made
// too, and the table holds the value of every tooltip line.

import * as tc from '@tanstack/charts';
import { renderChartSvg } from '@tanstack/charts/svg';
import { EVENT_SCALAR, load, parseEvents, SCALAR_STYLE_PLAIN } from 'js-yaml';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createFormatter } from '../src/core/adapters/format.ts';
import type { ChartBuilder } from '../src/chart/adapters/tanstack/chart-builder.ts';
import type { CardConfig } from '../src/chart/domain/config.ts';
import { chartWindow } from '../src/core/domain/time.ts';
import { createFakeHass, type FakeHistory, type FakeStatistics } from './fixtures/fake-hass.js';
import { builderFor, fetchData } from './fixtures/pipeline.ts';

const ROOT = new URL('../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');
// A fixed clock: Sunday 2026-12-06, 14:45 in Warsaw (npm test sets TZ=Europe/Warsaw).
const NOW = Date.parse('2026-12-06T13:45:00Z');
const CARD = /^type:\s*custom:chart-grammar-card\s*$/m;

// Unquoted yes/no/on/off: booleans for Home Assistant's YAML loader (YAML 1.1, as in PyYAML), text for the UI
// editor (YAML 1.2). `when: on` would silently never match.
const ambiguous = (text: string): string[] => parseEvents(text, {})
  .flatMap((e) => (e.type === EVENT_SCALAR && e.style === SCALAR_STYLE_PLAIN ? [text.slice(e.valueStart, e.valueEnd)] : []))
  .filter((v) => /^(yes|no|on|off)$/i.test(v));

const examples = readdirSync(new URL('examples/', ROOT)).filter((f) => f.endsWith('.yaml')).sort();

// ```yaml blocks of a Markdown file that are whole cards, with their line numbers.
function cardsIn(file: string): { name: string; yaml: string }[] {
  const out: { name: string; yaml: string }[] = [];
  const text = read(file);
  for (const m of text.matchAll(/^```yaml\n([\s\S]*?)^```/gm)) {
    const yaml = m[1] ?? '';
    if (!CARD.test(yaml)) continue;
    const line = text.slice(0, m.index).split('\n').length + 1;
    out.push({ name: `${file}:${line}`, yaml });
  }
  return out;
}

const cards = [
  ...examples.map((f) => ({ name: `examples/${f}`, yaml: read(`examples/${f}`) })),
  ...cardsIn('README.md'),
  ...cardsIn('MIGRATION.md'),
];

async function render(config: CardConfig) {
  const hass = createFakeHass({ now: NOW });
  const range = chartWindow(config, NOW);
  const data = await fetchData(hass, config.data, range);
  const builder = builderFor({ config, data, range, hass });
  const definition = builder.build();
  const scene = tc.createChartScene(definition, { width: 600, height: 240 });
  const svg = renderChartSvg(scene, { ariaLabel: config.name || 'chart' });
  return { hass, data, builder, scene, svg };
}

// Every tooltip line "label: value" of a series the table shows (its values as the tooltip writes them: not a mark's
// own tooltip expression, not values in an axis format) is a value of that series in the table; a line of a value
// alone (a series without a name) is a value of one of them.
function tableHoldsTooltipValues(builder: ChartBuilder, points: readonly tc.ChartPoint[]): void {
  const fmt = createFormatter({ language: 'en' });
  const values = new Map<string, Set<string>>();
  for (const s of builder.series()) {
    if (s.customTooltip || s.axisFormat) continue;
    const set = values.get(s.label) ?? new Set<string>();
    for (const e of s.entries) if (e.value != null) set.add(fmt.withUnit(s.format(e.value), s.unit));
    values.set(s.label, set);
  }
  const any = new Set([...values.values()].flatMap((set) => [...set]));
  const tip = builder.tooltip({ fill: false });
  let checked = 0;
  for (const p of points) {
    for (const line of tip.format(p).split('\n').slice(1)) {
      const i = line.indexOf(': ');
      const set = i < 0 ? any : values.get(line.slice(0, i));
      if (!set) continue;
      assert.ok(set.has(i < 0 ? line : line.slice(i + 2)), `tooltip line "${line}" is not in the table`);
      checked += 1;
    }
  }
  assert.ok(checked > 0 || values.size === 0, 'no tooltip line checked');
}

describe('documented cards', () => {
  it('finds the examples and the cards in the docs', () => {
    assert.ok(examples.length >= 7, `only ${examples.length} examples`);
    assert.ok(cards.length > examples.length, 'no cards found in README.md / MIGRATION.md');
  });

  for (const card of cards) {
    // The "Card options" block in README.md lists every option with placeholders (…): a reference, not a card.
    const reference = card.yaml.includes('…');
    it(card.name, { skip: reference && 'option reference with placeholders, not a complete card' }, async () => {
      const config = load(card.yaml) as CardConfig;
      assert.deepEqual(ambiguous(card.yaml), [], 'quote these: YAML-mode dashboards read them as booleans');
      assert.equal(config.type, 'custom:chart-grammar-card');

      const { hass, data, builder, scene, svg } = await render(config);
      assert.match(svg, /^<svg/);

      for (const [key, spec] of Object.entries(config.data || {})) {
        if (spec.rows) continue;
        assert.ok((data[key]?.length ?? 0) > 0, `dataset "${key}" is empty: add its entities to test/fixtures/fake-hass.js`);
      }
      for (const h of config.header || []) {
        assert.ok(hass.states[h.entity ?? ''], `header entity ${h.entity} is not in test/fixtures/fake-hass.js`);
      }
      const model = builder.table(scene.points);
      assert.ok(model.rows.length > 0, 'an empty table view');
      assert.ok(model.rows.every((r) => r.cells.length === model.columns.length - 1), 'a cell per column');
      const description = builder.description();
      assert.match(description, /^(Last|Past|Today|Yesterday|This|From)\b[^.]*\./);
      if (config.definition) return;
      for (const s of builder.series().slice(0, 5)) assert.ok(description.includes(`${s.label}:`), `${s.label} in "${description}"`);
      assert.ok(scene.points.length > 0, 'no points');
      tableHoldsTooltipValues(builder, scene.points);
      // Tooltip expressions run on hover only: format a few points so they run here too.
      if (config.tooltip !== false) {
        const text = builder.tooltip().formatGroup(scene.points.slice(0, 3));
        assert.equal(typeof text, 'string');
      }
    });
  }
});

describe('demo page', () => {
  it('lists every example', () => {
    const listed = [...read('demo/demo.js').matchAll(/'([\w-]+\.yaml)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(listed, examples, 'demo/demo.js EXAMPLES must match examples/*.yaml');
  });
});

describe('fake hass', () => {
  it('keeps lists in attributes as integrations do: Nordpool-style, a map, local times without offset, Solcast-style', () => {
    // Local times: 14:45 and 9:00 on 2026-12-06 in the zone the test runs in.
    const day = new Date(2026, 11, 6);
    const hass = createFakeHass({ now: day.getTime() + 14.75 * 36e5 });
    const price = hass.states['sensor.electricity_price']?.attributes ?? {};
    const today = price['raw_today'] as { start: string; end: string; value: number }[];
    assert.equal(today.length, 24);
    assert.equal(Date.parse(today[0]?.start ?? ''), day.getTime());
    assert.match(today[0]?.start ?? '', /^2026-12-06T00:00:00[+-]\d\d:\d\d$/);
    assert.equal((price['raw_tomorrow'] as unknown[]).length, 24, 'published by 14:45');
    const morning = createFakeHass({ now: day.getTime() + 9 * 36e5 }).states['sensor.electricity_price']?.attributes ?? {};
    assert.deepEqual(morning['raw_tomorrow'], [], 'not yet at 9:00');
    const map = hass.states['sensor.spot_price']?.attributes['prices'] as Record<string, number>;
    assert.equal(Object.keys(map).length, 48);
    const tariff = hass.states['sensor.dynamic_tariff']?.attributes['prices'] as { dtime: string; price: number }[];
    assert.deepEqual(Object.keys(tariff[0] ?? {}), ['dtime', 'price']);
    assert.equal(tariff[0]?.dtime, '2026-12-06 00:15:00');
    const pv = hass.states['sensor.solar_forecast_today']?.attributes['detailedForecast'] as Record<string, unknown>[];
    assert.equal(pv.length, 48);
    assert.deepEqual(Object.keys(pv[0] ?? {}), ['period_start', 'pv_estimate', 'pv_estimate10', 'pv_estimate90']);
  });

  it('sends forecasts right after subscribing, rejects unsupported types, and ends subscriptions', async () => {
    const hass = createFakeHass({ now: NOW });
    const events: unknown[] = [];
    const subscribe = (type: string) => hass.connection.subscribeMessage((e) => events.push(e), { type: 'weather/subscribe_forecast', entity_id: 'weather.home', forecast_type: type });
    const stop = await subscribe('hourly');
    await subscribe('daily');
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const [hourly, daily] = events as { type: string; forecast: Record<string, unknown>[] }[];
    assert.equal(hourly?.type, 'hourly');
    assert.equal(hourly?.forecast.length, 48);
    assert.equal(Date.parse(String(hourly?.forecast[0]?.['datetime'])), Math.floor(NOW / 36e5) * 36e5);
    assert.match(String(hourly?.forecast[0]?.['datetime']), /\+00:00$/);
    assert.equal(daily?.forecast.length, 7);
    assert.ok(daily?.forecast.every((d) => Number(d['templow']) <= Number(d['temperature'])));
    await assert.rejects(subscribe('twice_daily'), { code: 'not_supported' });
    assert.equal(hass.subscriptions.length, 2);
    await stop();
    assert.equal(hass.subscriptions.length, 1);
  });

  it('is deterministic', async () => {
    const msg = {
      type: 'history/history_during_period',
      start_time: new Date(NOW - 6 * 36e5).toISOString(),
      end_time: new Date(NOW).toISOString(),
      entity_ids: ['sensor.house_power', 'humidifier.bedroom'],
      no_attributes: true,
    } as const;
    assert.deepEqual(await createFakeHass({ now: NOW }).callWS(msg), await createFakeHass({ now: NOW }).callWS(msg));
  });

  it('answers history in the compressed format, starting with the state at start_time', async () => {
    const hass = createFakeHass({ now: NOW });
    const start = NOW - 2 * 36e5;
    const res: FakeHistory = await hass.callWS({
      type: 'history/history_during_period',
      start_time: new Date(start).toISOString(),
      end_time: new Date(NOW + 36e5).toISOString(),
      entity_ids: ['humidifier.bedroom', 'sensor.unknown'],
      no_attributes: false,
    });
    assert.deepEqual(Object.keys(res), ['humidifier.bedroom']);
    const rows = res['humidifier.bedroom'] ?? [];
    assert.equal(rows[0]?.lu, start / 1000);
    assert.ok(rows.every((r) => ['on', 'off'].includes(r.s) && typeof r.a?.['humidity'] === 'number'));
    assert.ok(Number(rows.at(-1)?.lu) * 1000 <= NOW, 'no states after now');
    const bare = await hass.callWS({ type: 'history/history_during_period', start_time: new Date(start).toISOString(), entity_ids: ['sensor.house_power'], no_attributes: true });
    assert.ok((bare['sensor.house_power'] ?? []).every((r) => !('a' in r)));
  });

  it('answers statistics per period with the requested types only', async () => {
    const hass = createFakeHass({ now: NOW });
    const day = new Date(NOW);
    day.setHours(0, 0, 0, 0);
    const res: FakeStatistics = await hass.callWS({
      type: 'recorder/statistics_during_period',
      start_time: new Date(day.getTime() - 2 * 864e5).toISOString(),
      end_time: new Date(NOW).toISOString(),
      statistic_ids: ['sensor.house_energy', 'sensor.outdoor_temperature'],
      period: 'day',
      types: ['change', 'mean'],
    });
    const energy = res['sensor.house_energy'] ?? [];
    assert.equal(energy.length, 3);
    assert.equal(energy[0]?.start, day.getTime() - 2 * 864e5);
    assert.deepEqual(Object.keys(energy[0] ?? {}).sort(), ['change', 'end', 'start']);
    assert.deepEqual(Object.keys(res['sensor.outdoor_temperature']?.[0] ?? {}).sort(), ['end', 'mean', 'start']);
    // Hourly changes add up to the day's change.
    const hours = await hass.callWS({
      type: 'recorder/statistics_during_period',
      start_time: new Date(day.getTime() - 864e5).toISOString(),
      end_time: day.toISOString(),
      statistic_ids: ['sensor.house_energy'],
      period: 'hour',
      types: ['change', 'sum'],
    });
    const rows = hours['sensor.house_energy'] ?? [];
    assert.equal(rows.length, 24);
    const total = rows.reduce((s, r) => s + Number(r.change), 0);
    assert.ok(Math.abs(total - Number(energy[1]?.change)) < 0.01, `${total} vs ${energy[1]?.change}`);
    assert.ok(Math.abs(Number(rows[23]?.sum) - Number(rows[22]?.sum) - Number(rows[23]?.change)) < 0.002);
  });
});
