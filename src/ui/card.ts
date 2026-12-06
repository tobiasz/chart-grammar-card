// The Home Assistant card element: lifecycle only. Data comes from loadDatasets over Home Assistant, the chart from
// ChartBuilder; the header, styles and theme live next to this file.
//
// - setConfig rebuilds the DOM (destroying the previous chart host), compiles the header and fetches data.
// - Data is fetched on the first hass, on every setConfig, on the refresh timer, when the websocket connection
//   comes back and on reattachment when the data is older than the refresh interval. One fetch runs at a time:
//   a request made while a fetch runs makes that fetch's result stale, and the fetch runs again afterwards.
// - The chart host (mountChart: document listeners, a ResizeObserver) and the timer live only while the element
//   is attached; the fetched rows are kept, so reattaching mounts the chart again without a fetch.
// - A failed refresh keeps the last chart and shows a small badge; the full error view is for "no chart yet".
//
// Members starting with "_" are internal; the lifecycle tests read some of them.

import { type ChartHost, mountChart } from '@tanstack/charts';
import { loadDatasets } from '../application/load-datasets.ts';
import { createFormatter } from '../adapters/format.ts';
import { type Hass, homeAssistantEntities, homeAssistantHistory } from '../adapters/home-assistant.ts';
import { ChartBuilder } from '../adapters/tanstack/chart-builder.ts';
import { tanstackTransforms } from '../adapters/tanstack/transforms.ts';
import { type CardConfig, parseCardConfig } from '../domain/config.ts';
import type { Datasets } from '../domain/rows.ts';
import { type ChartWindow, chartWindow, parseDuration } from '../domain/time.ts';
import { CARD_TAG, CSS_PREFIX } from '../names.ts';
import { errorText } from './error-text.ts';
import { Header } from './header.ts';
import { TEMPLATE } from './styles.ts';
import { themeFromCss } from './theme.ts';

const DEFAULT_REFRESH = 5 * 6e4;
// `refresh: 0s` must not turn into setInterval(…, 0) against Home Assistant.
const MIN_REFRESH = 10e3;
const DEFAULT_HEIGHT = 180;

export class ChartGrammarCard extends HTMLElement {
  /** Custom marks by name, read on every draw (index.ts points it at window.chartGrammarCard.marks). */
  static customMarks: () => Readonly<Record<string, unknown>> = () => ({});

  _config: CardConfig | null = null;
  _hass: Hass | null = null;
  _header: Header | null = null;
  /** Rows of the last successful fetch, and its window. */
  _data: Datasets | null = null;
  _range: ChartWindow | null = null;
  _fetchedAt = 0;
  _fetchError: unknown = null;
  /** Data requests so far; a fetch whose number is not the latest is stale. */
  _request = 0;
  /** The running fetch loop, until the latest request is served. */
  _loading: Promise<void> | null = null;
  _host: ChartHost | null = null;
  _timer: ReturnType<typeof setInterval> | null = null;
  _attached = false;
  _themeKey: string | undefined = undefined;

  static getStubConfig(): CardConfig {
    return {
      name: 'Temperature',
      data: { temp: { history: 'sensor.temperature', resample: '15min' } },
      marks: [{ lineY: { data: 'temp', x: 't', y: 'v', curve: 'smooth' } }],
    };
  }

  setConfig(raw: unknown): void {
    const config = parseCardConfig(raw);
    this._config = config;
    // Rows of the previous config may not fit this one (other dataset names): never draw them again.
    this._data = null;
    this._range = null;
    this._fetchedAt = 0;
    this._fetchError = null;
    this._build(config);
    this._header?.render(this._hass);
    void this._refresh();
  }

  set hass(hass: Hass) {
    const previous = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!previous) void this._refresh();
    else if (previous.connected === false && hass.connected !== false) this._reconnected();
    this._header?.render(hass);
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

  getCardSize(): number {
    return Math.ceil(((this._config && this._config.height) || DEFAULT_HEIGHT) / 50) + 1;
  }

  getGridOptions(): { columns: string } {
    return { columns: 'full' };
  }

  connectedCallback(): void {
    this._attached = true;
    this._startTimer();
    if (!this._config || !this._hass) return;
    if (!this._host && this._data) this._render();
    // A running fetch draws when it settles; otherwise fetch when the kept rows are older than the interval.
    if (!this._loading && this._stale()) void this._refresh();
  }

  disconnectedCallback(): void {
    this._attached = false;
    this._stopTimer();
    this._destroyHost();
  }

  // Refresh interval in ms, or null for `refresh: false` (no timer).
  _interval(): number | null {
    const r = this._config?.refresh;
    if (r === false) return null;
    return Math.max(MIN_REFRESH, parseDuration(r, DEFAULT_REFRESH));
  }

  _stale(): boolean {
    const interval = this._interval();
    return !this._fetchedAt || (interval !== null && Date.now() - this._fetchedAt >= interval);
  }

  _startTimer(): void {
    if (this._timer || !this._attached || !this._config) return;
    const interval = this._interval();
    if (interval === null) return;
    this._timer = setInterval(() => {
      // Skip while offline (the reconnect refreshes) and while a fetch runs: a tick must not make a slow fetch
      // stale, or a fetch longer than the interval would never get drawn.
      if (this._hass?.connected !== false && !this._loading) void this._refresh();
    }, interval);
  }

  _stopTimer(): void {
    if (this._timer !== null) clearInterval(this._timer);
    this._timer = null;
  }

  // The websocket is back (Home Assistant restart, network): the data may have gaps or a failed refresh.
  _reconnected(): void {
    if (this._attached) void this._refresh();
    else this._fetchedAt = 0;
  }

  _destroyHost(): void {
    const host = this._host;
    this._host = null;
    if (host) host.destroy();
  }

  _part(selector: string): HTMLElement {
    const node = this.shadowRoot?.querySelector<HTMLElement>(selector);
    if (!node) throw new Error(`${CARD_TAG}: no ${selector} in the card`);
    return node;
  }

  _build(c: CardConfig): void {
    const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
    this._destroyHost();
    root.innerHTML = TEMPLATE;
    this._part('.header').hidden = !c.name && !c.icon;
    this._part('.name').textContent = c.name || '';
    this._part('ha-icon').setAttribute('icon', c.icon || '');
    this._part('.icon').style.display = c.icon ? '' : 'none';
    if (c.icon_color) this.style.setProperty(`${CSS_PREFIX}-icon-color`, c.icon_color);
    else this.style.removeProperty(`${CSS_PREFIX}-icon-color`);
    // Header nodes are made once per config; render only sets their text.
    this._header = new Header(c.header, this._part('.states'));
    // The interval may have changed with the config.
    this._stopTimer();
    this._startTimer();
  }

  // Asks for fresh data; resolves when the latest request has been served.
  _refresh(): Promise<void> {
    if (!this._hass || !this._config) return Promise.resolve();
    this._request += 1;
    if (!this._loading) {
      this._loading = this._fetchLatest().finally(() => {
        this._loading = null;
      });
    }
    return this._loading;
  }

  async _fetchLatest(): Promise<void> {
    let id;
    do {
      id = this._request;
      await this._load(id);
    } while (id !== this._request);
  }

  async _load(id: number): Promise<void> {
    const config = this._config;
    const hass = this._hass;
    if (!config || !hass) return;
    try {
      const range = chartWindow(config);
      const data = await loadDatasets(config.data, range, {
        source: homeAssistantHistory(hass),
        entities: homeAssistantEntities(hass),
        labels: createFormatter(hass.locale),
        transforms: tanstackTransforms,
      });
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

  // Draws the kept rows; a detached card only keeps them (mounting would register document listeners).
  _render(): void {
    const c = this._config;
    if (!this._attached || !this._data || !this._range || !c || !this.shadowRoot) return;
    const box = this._part('.chart');
    try {
      const definition = new ChartBuilder({
        config: c,
        data: this._data,
        range: this._range,
        hass: this._hass,
        entities: homeAssistantEntities(this._hass),
        fmt: createFormatter(this._hass?.locale),
        theme: themeFromCss(this),
        customMarks: ChartGrammarCard.customMarks(),
      }).build();
      const options = {
        definition,
        height: c.height || DEFAULT_HEIGHT,
        initialWidth: box.clientWidth || 600,
        ariaLabel: c.name || 'Chart',
      };
      box.className = `chart${c.guides === false ? ' edge' : ''}`;
      if (this._host) this._host.update(options);
      else {
        box.replaceChildren();
        this._host = mountChart(box, options);
      }
      this._setBadge(this._fetchError);
    } catch (e) {
      this._showError(e);
    }
  }

  _setBadge(e: unknown): void {
    const badge = this._part('.badge');
    badge.hidden = !e;
    badge.textContent = e ? `⚠ ${errorText(e)}` : '';
    badge.title = e ? `${CARD_TAG}: ${errorText(e)}` : '';
  }

  // With a chart on screen the error is a badge over it (a transient failure such as a Home Assistant restart
  // or "Recorder not ready" must not wipe a working chart); without one it replaces the chart area.
  _showError(e: unknown): void {
    console.error(CARD_TAG, e);
    if (this._host) {
      this._setBadge(e);
      return;
    }
    this._setBadge(null);
    const box = this._part('.chart');
    box.className = 'chart error';
    box.textContent = `${CARD_TAG}: ${errorText(e)}`;
  }
}
