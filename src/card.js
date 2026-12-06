// Home Assistant card element: header with live states, data refresh, theme from CSS variables, chart host.
// The chart itself is built by ChartBuilder (spec.js) from the config and the rows fetched by data.js.
//
// Lifecycle:
// - setConfig rebuilds the DOM (destroying the previous chart host), compiles the header and fetches data.
// - Data is fetched on the first hass, on every setConfig, on the refresh timer, when the websocket connection
//   comes back and on reattachment when the data is older than the refresh interval. One fetch runs at a time:
//   a request made while a fetch runs makes that fetch's result stale, and the fetch runs again afterwards.
// - The chart host (mountChart: document listeners, a ResizeObserver) and the timer live only while the element
//   is attached; the fetched rows are kept, so reattaching mounts the chart again without a fetch.
// - A failed refresh keeps the last chart and shows a small badge; the full error view is for "no chart yet".

import * as tc from '@tanstack/charts';
import { fetchData } from './data.js';
import { createFormatter } from './format.js';
import { CARD_DESCRIPTION, CARD_TAG, CARD_TITLE, CSS_PREFIX, GLOBAL_NAME, VERSION } from './names.ts';
import { ChartBuilder, DEFAULT_THEME, HELPERS } from './spec.js';
import { chartWindow, parseDuration } from './time.js';

const P = CSS_PREFIX;
const DEFAULT_REFRESH = 5 * 6e4;
// `refresh: 0s` must not turn into setInterval(…, 0) against Home Assistant.
const MIN_REFRESH = 10e3;

// Every visual default comes from Home Assistant theme variables; the card's own variables (prefix `P`) let a
// theme restyle just this card (see README, "Theming").
const STYLE = `
  :host { display: block; }
  ha-card {
    position: relative; height: 100%; overflow: hidden;
    background: var(${P}-card-background, var(--ha-card-background, var(--card-background-color, #fff)));
    border-radius: var(${P}-card-border-radius, var(--ha-card-border-radius, 12px));
    border-width: var(${P}-card-border-width, var(--ha-card-border-width, 1px));
    box-shadow: var(${P}-card-box-shadow, var(--ha-card-box-shadow, none));
    backdrop-filter: var(${P}-card-backdrop-filter, none);
    -webkit-backdrop-filter: var(${P}-card-backdrop-filter, none);
  }
  .header { display: flex; align-items: center; gap: 10px; padding: 8px 16px 0 8px; min-height: 42px; }
  .header[hidden] { display: none; }
  .icon { flex: 0 0 42px; width: 42px; height: 42px; border-radius: 50%; display: flex; align-items: center;
    justify-content: center; background: var(${P}-icon-background, rgba(127, 127, 127, 0.12)); }
  .icon ha-icon { --mdc-icon-size: 24px; color: var(${P}-icon-color, var(--primary-text-color)); }
  .name { font-size: 18px; font-weight: 600; line-height: 24px; color: var(--primary-text-color);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .states { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 28px; padding: 12px 16px 4px; }
  .state b { font-size: 28px; font-weight: 500; letter-spacing: -0.01em; color: var(--primary-text-color); }
  .state i { font-style: normal; font-size: 16px; margin-left: 3px; color: var(--primary-text-color); opacity: .85; }
  .state span { display: block; font-size: 12px; color: var(--secondary-text-color); }
  .state.failed span { color: var(--error-color, #db4437); }
  .chart { color: var(--primary-text-color); padding: 4px 12px 10px;
    --ts-chart-tooltip-background: var(${P}-tooltip-background, var(--card-background-color, #fff));
    --ts-chart-tooltip-color: var(${P}-tooltip-color, var(--primary-text-color, #111));
    --ts-chart-tooltip-border: var(${P}-tooltip-border, 1px solid var(--divider-color, rgba(0, 0, 0, 0.12)));
    --ts-chart-tooltip-border-radius: var(${P}-tooltip-border-radius, 12px);
    --ts-chart-tooltip-shadow: var(${P}-tooltip-shadow, 0 6px 20px rgba(0, 0, 0, 0.18));
    --ts-chart-tooltip-font: 13px/1.45 var(--ha-font-family-body, Roboto, sans-serif); }
  .chart.edge { padding: 0; }
  .error { padding: 16px; color: var(--error-color, #db4437); white-space: pre-wrap; font-size: 13px; }
  .badge { position: absolute; top: 6px; right: 10px; max-width: 60%; padding: 1px 8px; border-radius: 10px;
    font-size: 11px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    color: var(--error-color, #db4437); background: var(--card-background-color, #fff);
    box-shadow: 0 0 0 1px var(--divider-color, rgba(0, 0, 0, 0.12)); }
  .badge[hidden] { display: none; }
`;

const registry = (window[GLOBAL_NAME] = window[GLOBAL_NAME] || {});
registry.tc = tc;
registry.helpers = HELPERS;
registry.marks = registry.marks || {};
registry.version = VERSION;

// Websocket rejections are often plain objects ({code, message}) or bare codes, not Errors.
const errorText = (e) => String(e?.message ?? e?.code ?? e);

// Header items with their `transform` compiled once per config; a broken item carries its error instead.
function compileHeader(items) {
  return (Array.isArray(items) ? items : []).map((raw) => {
    const h = raw && typeof raw === 'object' ? { ...raw } : {};
    h.error = h.entity ? null : 'header item needs `entity:`';
    h.fn = null;
    if (h.transform != null) {
      const code = String(h.transform).replace(/^\s*=/, '');
      try {
        // eslint-disable-next-line no-new-func
        h.fn = new Function('v', 'hass', `return (${code});`);
      } catch (e) {
        h.error = `transform "${code}": ${errorText(e)}`;
      }
    }
    return h;
  });
}

class TanstackChartCard extends HTMLElement {
  _config = null;
  _hass = null;
  _header = [];
  _headerNodes = [];
  _headerSeen = null;
  _data = null;
  _range = null;
  _fetchedAt = 0;
  _fetchError = null;
  _request = 0;
  _loading = null;
  _host = null;
  _timer = null;
  _attached = false;
  _themeKey = undefined;

  static getStubConfig() {
    return {
      name: 'Temperature',
      data: { temp: { history: 'sensor.temperature', resample: '15min' } },
      marks: [{ lineY: { data: 'temp', x: 't', y: 'v', curve: 'smooth' } }],
    };
  }

  setConfig(config) {
    if (!config) throw new Error('Invalid configuration');
    if (!config.data && !config.definition) throw new Error('Missing `data:` (datasets)');
    if (!config.marks && !config.definition) throw new Error('Missing `marks:` (chart layers)');
    this._config = config;
    this._header = compileHeader(config.header);
    // Rows of the previous config may not fit this one (other dataset names): never draw them again.
    this._data = null;
    this._range = null;
    this._fetchedAt = 0;
    this._fetchError = null;
    this._build();
    this._renderHeader();
    this._refresh();
  }

  set hass(hass) {
    const previous = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!previous) this._refresh();
    else if (previous.connected === false && hass.connected !== false) this._reconnected();
    this._renderHeader();
    // Theme switch (or dark mode): colors come from CSS variables, so draw again. Checked when the frame runs:
    // a setConfig in between drops the chart and its rows, and the next fetch draws with the new theme anyway.
    const themeKey = `${hass.themes?.theme}|${hass.themes?.darkMode}|${hass.selectedTheme?.theme}`;
    if (this._themeKey !== undefined && themeKey !== this._themeKey) {
      requestAnimationFrame(() => {
        if (this._host) this._render();
      });
    }
    this._themeKey = themeKey;
  }

  getCardSize() {
    return Math.ceil(((this._config && this._config.height) || 180) / 50) + 1;
  }

  getGridOptions() {
    return { columns: 'full' };
  }

  connectedCallback() {
    this._attached = true;
    this._startTimer();
    if (!this._config || !this._hass) return;
    if (!this._host && this._data) this._render();
    // A running fetch draws when it settles; otherwise fetch when the kept rows are older than the interval.
    if (!this._loading && this._stale()) this._refresh();
  }

  disconnectedCallback() {
    this._attached = false;
    this._stopTimer();
    this._destroyHost();
  }

  // Refresh interval in ms, or null for `refresh: false` (no timer).
  _interval() {
    const r = this._config?.refresh;
    if (r === false) return null;
    return Math.max(MIN_REFRESH, parseDuration(r, DEFAULT_REFRESH));
  }

  _stale() {
    const interval = this._interval();
    return !this._fetchedAt || (interval !== null && Date.now() - this._fetchedAt >= interval);
  }

  _startTimer() {
    if (this._timer || !this._attached || !this._config) return;
    const interval = this._interval();
    if (interval === null) return;
    this._timer = setInterval(() => {
      // Skip while offline (the reconnect refreshes) and while a fetch runs: a tick must not make a slow fetch
      // stale, or a fetch longer than the interval would never get drawn.
      if (this._hass?.connected !== false && !this._loading) this._refresh();
    }, interval);
  }

  _stopTimer() {
    clearInterval(this._timer);
    this._timer = null;
  }

  // The websocket is back (Home Assistant restart, network): the data may have gaps or a failed refresh.
  _reconnected() {
    if (this._attached) this._refresh();
    else this._fetchedAt = 0;
  }

  _destroyHost() {
    const host = this._host;
    this._host = null;
    if (host) host.destroy();
  }

  _build() {
    const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
    const c = this._config;
    this._destroyHost();
    root.innerHTML = `<style>${STYLE}</style><ha-card>
      <div class="header"><div class="icon"><ha-icon></ha-icon></div><div class="name"></div></div>
      <div class="states"></div><div class="chart"></div><div class="badge" hidden></div></ha-card>`;
    root.querySelector('.header').hidden = !c.name && !c.icon;
    root.querySelector('.name').textContent = c.name || '';
    root.querySelector('ha-icon').setAttribute('icon', c.icon || '');
    root.querySelector('.icon').style.display = c.icon ? '' : 'none';
    if (c.icon_color) this.style.setProperty(`${P}-icon-color`, c.icon_color);
    else this.style.removeProperty(`${P}-icon-color`);
    // Header nodes are made once per config; _renderHeader only sets their text.
    const box = root.querySelector('.states');
    this._headerNodes = this._header.map(() => {
      const item = document.createElement('div');
      item.className = 'state';
      const value = document.createElement('b');
      const unit = document.createElement('i');
      const label = document.createElement('span');
      item.append(value, unit, label);
      box.append(item);
      return { item, value, unit, label };
    });
    box.style.display = this._header.length ? '' : 'none';
    this._headerSeen = null;
    // The interval may have changed with the config.
    this._stopTimer();
    this._startTimer();
  }

  // Redrawn only when a header entity's state object (or the locale) changed: Home Assistant replaces the state
  // object on every change and keeps it otherwise. A transform reading other entities through `hass` updates
  // with its own entity.
  _renderHeader() {
    const hass = this._hass;
    const items = this._header;
    if (!hass || !items.length || !this.shadowRoot) return;
    const states = items.map((h) => hass.states?.[h.entity]);
    const seen = this._headerSeen;
    if (seen && seen.locale === hass.locale && states.every((st, k) => st === seen.states[k])) return;
    this._headerSeen = { locale: hass.locale, states };
    const fmt = createFormatter(hass.locale);
    items.forEach((h, k) => {
      const st = states[k];
      const { item, value, unit, label } = this._headerNodes[k];
      let v = NaN;
      let error = h.error;
      if (!error && st) {
        try {
          v = parseFloat(h.attribute ? st.attributes?.[h.attribute] : st.state);
          if (h.fn && Number.isFinite(v)) v = h.fn(v, hass);
        } catch (e) {
          error = `transform: ${errorText(e)}`;
        }
      }
      value.textContent = fmt.number(v, h.precision ?? 1);
      unit.textContent = h.unit ?? (h.attribute ? undefined : st?.attributes?.unit_of_measurement) ?? '';
      const name = h.name || st?.attributes?.friendly_name || h.entity || '';
      label.textContent = error ? [name, error].filter(Boolean).join(': ') : name;
      item.className = error ? 'state failed' : 'state';
    });
  }

  // Asks for fresh data; resolves when the latest request has been served.
  _refresh() {
    if (!this._hass || !this._config) return Promise.resolve();
    this._request += 1;
    if (!this._loading) {
      this._loading = this._fetchLatest().finally(() => {
        this._loading = null;
      });
    }
    return this._loading;
  }

  async _fetchLatest() {
    let id;
    do {
      id = this._request;
      await this._load(id);
    } while (id !== this._request);
  }

  async _load(id) {
    const config = this._config;
    try {
      const range = chartWindow(config);
      const data = await fetchData(this._hass, config.data, range);
      if (id !== this._request) return; // superseded (setConfig, reconnect): _fetchLatest runs again
      this._range = range;
      this._data = data;
      this._fetchedAt = Date.now();
      this._fetchError = null;
      this._render();
    } catch (e) {
      if (id !== this._request) return;
      this._fetchError = e;
      this._showError(e);
    }
  }

  // TanStack theme tokens from CSS variables: the card's own (prefix P) first, then Home Assistant's.
  _theme() {
    const cs = getComputedStyle(this);
    const v = (name) => cs.getPropertyValue(name).trim();
    const palette = v(`${P}-palette`);
    return {
      foreground: v(`${P}-foreground`) || v('--secondary-text-color') || DEFAULT_THEME.foreground,
      muted: v(`${P}-muted`) || v('--secondary-text-color') || DEFAULT_THEME.muted,
      grid: v(`${P}-grid`) || v('--divider-color') || DEFAULT_THEME.grid,
      background: 'transparent',
      palette: palette ? palette.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_THEME.palette,
    };
  }

  // Draws the kept rows; a detached card only keeps them (mounting would register document listeners).
  _render() {
    if (!this._attached || !this._data || !this.shadowRoot) return;
    const c = this._config;
    const box = this.shadowRoot.querySelector('.chart');
    try {
      const definition = new ChartBuilder({
        config: c, data: this._data, range: this._range, hass: this._hass, theme: this._theme(), customMarks: registry.marks,
      }).build();
      const options = { definition, height: c.height || 180, initialWidth: box.clientWidth || 600, ariaLabel: c.name || 'Chart' };
      box.className = `chart${c.guides === false ? ' edge' : ''}`;
      if (this._host) this._host.update(options);
      else {
        box.replaceChildren();
        this._host = tc.mountChart(box, options);
      }
      this._setBadge(this._fetchError);
    } catch (e) {
      this._showError(e);
    }
  }

  _setBadge(e) {
    const badge = this.shadowRoot.querySelector('.badge');
    badge.hidden = !e;
    badge.textContent = e ? `⚠ ${errorText(e)}` : '';
    badge.title = e ? `${CARD_TAG}: ${errorText(e)}` : '';
  }

  // With a chart on screen the error is a badge over it (a transient failure such as a Home Assistant restart
  // or "Recorder not ready" must not wipe a working chart); without one it replaces the chart area.
  _showError(e) {
    console.error(CARD_TAG, e);
    if (this._host) return this._setBadge(e);
    this._setBadge(null);
    const box = this.shadowRoot.querySelector('.chart');
    box.className = 'chart error';
    box.textContent = `${CARD_TAG}: ${errorText(e)}`;
  }
}

if (!customElements.get(CARD_TAG)) customElements.define(CARD_TAG, TanstackChartCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((k) => k.type === CARD_TAG)) {
  window.customCards.push({ type: CARD_TAG, name: CARD_TITLE, description: CARD_DESCRIPTION, documentationURL: "https://github.com/tobiasz/chart-grammar-card" });
}
