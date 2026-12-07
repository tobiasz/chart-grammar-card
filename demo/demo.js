// Demo page for screenshots: every example card twice (light and dark theme), fed by the deterministic fake
// Home Assistant from the tests. The page loads the built card, so run `npm run build` after changing src/.
//
//   npm install && npm run build && python3 -m http.server 8765   →   http://localhost:8765/demo/
//
// When every card has drawn (or failed), <html data-ready="true"> is set, for screenshot tools.

import { load } from 'js-yaml';
import { createFakeHass } from '../test/fixtures/fake-hass.js';
import '../dist/chart-grammar-card.js';

// examples/*.yaml in page order (test/examples.test.js checks that the list is complete).
const EXAMPLES = [
  'humidity-and-humidifier.yaml',
  'solar-vs-house.yaml',
  'today-vs-yesterday.yaml',
  'grid-energy-bought-sold.yaml',
  'energy-today-vs-yesterday-hourly.yaml',
  'room-temperatures.yaml',
  'rooms-zoom-sync.yaml',
  'house-power-sparkline.yaml',
  'energy-heatmap.yaml',
  'humidifier-runtime-definition.yaml',
  'electricity-price.yaml',
  'weather-forecast.yaml',
  'pv-forecast-vs-actual.yaml',
  'outdoor-rolling-average.yaml',
  'energy-cumulative.yaml',
  'bedroom-temperature-distribution.yaml',
  'typical-day.yaml',
  'device-energy-share.yaml',
  'energy-year-over-year.yaml',
  'energy-month-forecast.yaml',
];

// Minimal stand-ins for the Home Assistant elements the card uses.
class HaCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = `<style>
      :host {
        display: block; position: relative; box-sizing: border-box;
        background: var(--ha-card-background, var(--card-background-color, #fff));
        color: var(--primary-text-color);
        border-radius: var(--ha-card-border-radius, 12px);
        border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #e0e0e0));
        box-shadow: var(--ha-card-box-shadow, none);
        padding: var(--ha-card-padding, 0);
      }
    </style><slot></slot>`;
  }
}

// Draws nothing (no icon font here); the icon name is kept as a tooltip.
class HaIcon extends HTMLElement {
  static observedAttributes = ['icon'];

  attributeChangedCallback() {
    this.title = this.getAttribute('icon') || '';
  }
}

if (!customElements.get('ha-card')) customElements.define('ha-card', HaCard);
if (!customElements.get('ha-icon')) customElements.define('ha-icon', HaIcon);

const hass = createFakeHass();
const status = document.getElementById('status');

async function fetchExample(file) {
  const res = await fetch(new URL(`../examples/${file}`, import.meta.url));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return load(await res.text());
}

function figure(grid, file) {
  const fig = document.createElement('figure');
  const caption = document.createElement('figcaption');
  caption.textContent = `examples/${file}`;
  fig.append(caption);
  grid.append(fig);
  return fig;
}

function failed(fig, error) {
  const box = document.createElement('div');
  box.className = 'failed';
  box.textContent = String(error && error.message ? error.message : error);
  fig.append(box);
  console.error(error);
}

// Resolves when the card shows a chart or an error.
function drawn(card) {
  return new Promise((resolve) => {
    const started = performance.now();
    const check = () => {
      const chart = card.shadowRoot && card.shadowRoot.querySelector('.chart');
      if (chart && chart.classList.contains('error')) resolve(false);
      else if (chart && chart.querySelector('svg, canvas')) resolve(true);
      else if (performance.now() - started > 15000) resolve(false);
      else requestAnimationFrame(check);
    };
    check();
  });
}

async function main() {
  // One request at a time: python's http.server drops connections beyond a small backlog.
  const configs = [];
  for (const file of EXAMPLES) {
    try {
      configs.push({ file, config: await fetchExample(file) });
    } catch (error) {
      configs.push({ file, error: new Error(`examples/${file}: ${error.message}`) });
    }
  }
  const waits = [];
  for (const id of ['light', 'dark']) {
    const grid = document.querySelector(`#${id} .grid`);
    for (const { file, config, error } of configs) {
      const fig = figure(grid, file);
      if (error) {
        failed(fig, error);
        waits.push(Promise.resolve(false));
        continue;
      }
      try {
        const card = document.createElement('chart-grammar-card');
        card.setConfig(config);
        fig.append(card);
        // After the card is in the page, so the chart measures its real width.
        card.hass = hass;
        waits.push(drawn(card));
      } catch (e) {
        failed(fig, e);
        waits.push(Promise.resolve(false));
      }
    }
  }
  const results = await Promise.all(waits);
  const bad = results.filter((ok) => !ok).length;
  status.textContent = bad ? `${bad} of ${results.length} cards failed, see the console.` : `${results.length} cards drawn.`;
  document.documentElement.dataset.ready = 'true';
}

main().catch((e) => {
  status.textContent = `Demo failed: ${e.message}`;
  console.error(e);
  document.documentElement.dataset.ready = 'true';
});
