// Smoke test of the built bundle (dist/chart-grammar-card.js, as HACS installs it): loaded into the DOM shim, it
// registers the element, the card picker entry and window.chartGrammarCard, and draws a documented card through
// TanStack's real chart host from the same rows the sources load. Rebuild (npm run build) after changing src/.

import { load } from 'js-yaml';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it, mock } from 'node:test';
import type { CardConfig } from '../src/chart/domain/config.ts';
import { chartWindow } from '../src/core/domain/time.ts';
import { CARD_TAG, GLOBAL_NAME, VERSION } from '../src/chart/names.ts';
import type { ChartGrammarCard } from '../src/chart/ui/card.ts';
import { captureChartMarkup, type ShadowRoot } from './fixtures/dom.ts';
import { createFakeHass } from './fixtures/fake-hass.js';
import { fetchData } from './fixtures/pipeline.ts';

const markup = captureChartMarkup();
// By URL: the bundle is JavaScript without types, and only its effects (the registrations) are used.
await import(new URL('../dist/chart-grammar-card.js', import.meta.url).href);
// A fixed clock: Sunday 2026-12-06, 14:45 in Warsaw.
const NOW = Date.parse('2026-12-06T13:45:00Z');
const page = window as unknown as Record<string, unknown> & { customCards?: { type: string }[] };

describe('dist/chart-grammar-card.js', () => {
  it('registers the element, the card picker entry and the registry', () => {
    assert.ok(customElements.get(CARD_TAG), `<${CARD_TAG}> is defined`);
    assert.deepEqual(page.customCards?.map((c) => c.type), [CARD_TAG]);
    const registry = page[GLOBAL_NAME] as { tc: { lineY?: unknown }; helpers: Record<string, unknown>; marks: object; version: string };
    assert.equal(registry.version, VERSION, 'the bundle is built from these sources (npm run build)');
    assert.equal(typeof registry.tc.lineY, 'function');
    assert.deepEqual(Object.keys(registry.helpers).sort(), [
      'd3AreaXCurve', 'd3Curve', 'decorative', 'scaleBand', 'scaleLinear', 'scaleOrdinal', 'scalePoint', 'scaleTime', 'scaleUtc', 'tooltip',
    ]);
    assert.deepEqual(registry.marks, {});
  });

  it('draws a documented card from the rows the sources load', async () => {
    mock.method(Date, 'now', () => NOW);
    mock.method(console, 'warn', () => {}); // TanStack: no unique row key in the example's marks
    const config = load(readFileSync(new URL('../examples/room-temperatures.yaml', import.meta.url), 'utf8')) as CardConfig;
    const Card = customElements.get(CARD_TAG) as typeof ChartGrammarCard;
    const card = new Card();
    card.setConfig(config);
    card.connectedCallback();
    card.hass = createFakeHass({ now: NOW });
    await card._loading;
    const chart = (card.shadowRoot as unknown as ShadowRoot).querySelector('.chart');
    assert.equal(chart?.className, 'chart', chart?.textContent);
    assert.ok(card._host, 'the chart host is mounted');
    const svg = markup.at(-1) ?? '';
    assert.match(svg, /^<svg class="ts-chart"/);
    assert.match(svg, new RegExp(`aria-label="${config.name}"`));
    for (const room of ['Living room', 'Bedroom', 'Kitchen']) assert.match(svg, new RegExp(room));
    assert.match(svg, /<path /);
    const expected = await fetchData(createFakeHass({ now: NOW }), config.data, chartWindow(config, NOW));
    assert.deepEqual(card._data, expected);
    card.disconnectedCallback();
    mock.restoreAll();
  });

  it('draws an interactive card: legend buttons over the chart, in its sync group while mounted', async () => {
    mock.method(Date, 'now', () => NOW);
    mock.method(console, 'warn', () => {});
    const config = load(readFileSync(new URL('../examples/rooms-zoom-sync.yaml', import.meta.url), 'utf8')) as CardConfig;
    const Card = customElements.get(CARD_TAG) as typeof ChartGrammarCard;
    const card = new Card();
    card.setConfig(config);
    card.connectedCallback();
    card.hass = createFakeHass({ now: NOW });
    try {
      await card._loading;
      const chart = (card.shadowRoot as unknown as ShadowRoot).querySelector('.chart');
      assert.equal(chart?.className, 'chart zoomable brushable', chart?.textContent);
      const legend = chart?.descendants().find((n) => n.className === 'series-legend');
      assert.ok(legend, 'the legend buttons');
      assert.deepEqual(legend.children.filter((n) => n.tagName === 'BUTTON').map((b) => b.textContent), ['Living room', 'Bedroom', 'Kitchen']);
      assert.ok(card._sync, 'in its sync group');
    } finally {
      card.disconnectedCallback();
      mock.restoreAll();
    }
    assert.equal(card._sync, null);
  });

  it('subscribes to forecasts and draws them, and ends the subscriptions when detached', async () => {
    mock.method(Date, 'now', () => NOW);
    const config = load(readFileSync(new URL('../examples/weather-forecast.yaml', import.meta.url), 'utf8')) as CardConfig;
    const Card = customElements.get(CARD_TAG) as typeof ChartGrammarCard;
    const card = new Card();
    const hass = createFakeHass({ now: NOW });
    card.setConfig(config);
    card.connectedCallback();
    card.hass = hass;
    await card._loading;
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert.equal(hass.subscriptions.length, 2);
    const expected = await fetchData(createFakeHass({ now: NOW }), config.data, chartWindow(config, NOW));
    assert.deepEqual(card._data, expected);
    assert.ok((card._data?.['hours']?.length ?? 0) > 0);
    assert.match(markup.at(-1) ?? '', /<path /);
    card.disconnectedCallback();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert.equal(hass.subscriptions.length, 0);
    mock.restoreAll();
  });
});
