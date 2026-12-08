// The Home Assistant card element: lifecycle only. Data comes from fetchRecorded and buildDatasets over Home
// Assistant, the chart from ChartBuilder; the header, styles and theme live next to this file.
//
// - setConfig rebuilds the DOM (destroying the previous chart host), compiles the header and fetches data.
// - Data is fetched on the first hass, on every setConfig, on the refresh timer, when the websocket connection
//   comes back and on reattachment when the data is older than the refresh interval. One fetch runs at a time:
//   a request made while a fetch runs makes that fetch's result stale, and the fetch runs again afterwards.
// - Lists, current states, forecasts and live history change without a fetch. The recorder's answers of the last
//   fetch are kept, so the rows are rebuilt from them, without a query: at once on every forecast; when an entity of
//   a `history:` (without an offset) or `state:` dataset changes in hass.states, at most once per
//   LIVE_REBUILD_INTERVAL, and for a `list:` entity once per LIST_REBUILD_INTERVAL (changes in between are
//   coalesced). Every new state of a history entity is kept until the rebuild (or a fetch that settles after it)
//   appends it to the kept history (advanceRecorded), which moves the window on to now. `live: false` turns these
//   entity rebuilds off.
// - Forecast subscriptions (one per entity and type) run while the element is attached and the connection is up:
//   they follow setConfig, end on detach and start again on reattachment and when the connection comes back.
// - The chart host (mountChart: document listeners, a ResizeObserver) and the timer live only while the element
//   is attached; the fetched rows are kept, so reattaching mounts the chart again without a fetch.
// - A failed refresh keeps the last chart and shows a small badge; the full error view is for "no chart yet".
// - Accessibility: the chart is named by the card name and described in words (ChartBuilder.description) on every
//   draw, so on every refresh and rebuild but never on hover. The table button in the corner switches the chart
//   area to the table view of the same build and back (a second press, or Escape in the table); a draw while the
//   table is open redraws the table. The chart host stays mounted, hidden, while the table is shown.
// - Interactions (interactions.ts) live with the chart host. The zoom window, the series hidden from the legend and
//   the sync group's membership are the card's: zoom and hidden series survive refreshes, live updates and
//   reattachment (not setConfig); the zoom follows a window that moved on (followWindow). A zoom gesture redraws once
//   per animation frame, without describing the chart again. A card in a sync group joins it when it mounts its
//   chart and leaves when it destroys it.
//
// Members starting with "_" are internal; the lifecycle tests read some of them.

import { type ChartHost, type ChartKey, type ChartPoint, mountChart } from '@tanstack/charts';
import { ForecastFeed } from '../../core/application/forecasts.ts';
import { advanceRecorded, buildDatasets, fetchRecorded, type LiveState, type Recorded } from '../../core/application/load-datasets.ts';
import { createFormatter } from '../../core/adapters/format.ts';
import { type Hass, homeAssistantEntities, homeAssistantForecasts, homeAssistantHistory } from '../../core/adapters/home-assistant.ts';
import { ChartBuilder, type ChartView } from '../adapters/tanstack/chart-builder.ts';
import { stepCursorHost, syncBinding } from '../adapters/tanstack/cursor.ts';
import { tanstackTransforms } from '../../core/adapters/tanstack/transforms.ts';
import { textsFor } from '../adapters/texts.ts';
import {
  type CardConfig, descriptionOption, expressionEntities, interactionOptions, type Interactions, parseCardConfig,
  tableOption,
} from '../domain/config.ts';
import { type ForecastKey, forecastKeys, listEntities, liveHistory, stateEntities } from '../../core/domain/datasets.ts';
import { ownValue } from '../../core/domain/objects.ts';
import type { Datasets } from '../../core/domain/rows.ts';
import { type ChartWindow, chartWindow, parseDuration } from '../../core/domain/time.ts';
import { followWindow, sameWindow, zoomedWindow, type ZoomWindow } from '../domain/zoom.ts';
import { CARD_TAG, CSS_PREFIX } from '../names.ts';
import { errorText } from '../../core/ui/error-text.ts';
import type { ZoomFrame } from './gestures.ts';
import { Header } from '../../core/ui/header.ts';
import { ChartInteractions, type InteractionsCard } from './interactions.ts';
import { TEMPLATE } from './styles.ts';
import { joinSync, type SyncMembership } from './sync.ts';
import { TableView } from './table-view.ts';
import { themeFromCss } from './theme.ts';

const DEFAULT_REFRESH = 5 * 6e4;
// `refresh: 0s` must not turn into setInterval(…, 0) against Home Assistant.
const MIN_REFRESH = 10e3;
const DEFAULT_HEIGHT = 180;
// The table view is at least this high (a sparkline's 72 px would show two rows), else as high as the chart.
const MIN_TABLE_HEIGHT = 150;
// Rebuilds after a list entity changed: at most one per 30 s (a sensor may update its attributes often).
const LIST_REBUILD_INTERVAL = 30e3;
// Rebuilds after a history or state entity changed: at most one per 10 s (a power sensor may change every second).
const LIVE_REBUILD_INTERVAL = 10e3;

export class ChartGrammarCard extends HTMLElement {
  /** Custom marks by name, read on every draw (index.ts points it at window.chartGrammarCard.marks). */
  static customMarks: () => Readonly<Record<string, unknown>> = () => ({});

  _config: CardConfig | null = null;
  _hass: Hass | null = null;
  _header: Header | null = null;
  /** Rows of the last successful fetch (or rebuild), and its window. */
  _data: Datasets | null = null;
  _range: ChartWindow | null = null;
  /** The recorder's answers of the last successful fetch, which rebuilds start from. */
  _recorded: Recorded | null = null;
  _fetchedAt = 0;
  _fetchError: unknown = null;
  /** The failure of a forecast subscription, shown until the next one arrives. */
  _forecastError: unknown = null;
  readonly _forecasts = new ForecastFeed(() => this._forecastArrived(), (e, key) => this._forecastFailed(e, key));
  /** Entities of `list:` datasets: a change of one rebuilds the rows (LIST_REBUILD_INTERVAL). */
  _listEntities: readonly string[] = [];
  /** Entities of `state:` datasets and of history datasets without an offset (LIVE_REBUILD_INTERVAL). */
  _stateEntities: readonly string[] = [];
  /** Entities that expressions read by name, `hass.states['…']` (LIVE_REBUILD_INTERVAL). */
  _expressionEntities: readonly string[] = [];
  _historyEntities: readonly string[] = [];
  /** New states of history entities since the last rebuild, oldest first. */
  _liveStates: LiveState[] = [];
  _rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the pending rebuild runs. */
  _rebuildAt = 0;
  /** When rows were last built (fetch or rebuild). */
  _builtAt = 0;
  /** Data requests so far; a fetch whose number is not the latest is stale. */
  _request = 0;
  /** The running fetch loop, until the latest request is served. */
  _loading: Promise<void> | null = null;
  _host: ChartHost | null = null;
  /** The build of the chart on screen: the table view reads its series. */
  _builder: ChartBuilder | null = null;
  _tableView: TableView | null = null;
  /** The table view is shown in place of the chart. */
  _tableOpen = false;
  _timer: ReturnType<typeof setInterval> | null = null;
  _attached = false;
  _themeKey: string | undefined = undefined;
  /** The x zoom window (interactions.zoom); null: the whole window. */
  _zoom: ZoomWindow | null = null;
  /** The x extent of the last draw, which the zoom window lies in. */
  _zoomExtent: ZoomWindow | null = null;
  /** The first draw of a config shows `scales.x.viewport` as written; the card's zoom starts from what it shows. */
  _zoomAdopted = false;
  /** A zoom gesture's redraw waiting for the next animation frame. */
  _zoomPending = false;
  /** Series hidden from the legend (legend.toggle), by value. */
  _hidden = new Set<string>();
  _sync: SyncMembership | null = null;
  _interactions: ChartInteractions | null = null;
  /** The chart's description of the last full draw (a zoom redraw keeps it). */
  _description = '';
  /** The sync cursor's host extension: one per card, as TanStack requires (cursor.ts). */
  readonly _cursorHost = stepCursorHost(() => this._zoom);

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
    this._recorded = null;
    this._fetchedAt = 0;
    this._fetchError = null;
    this._forecastError = null;
    const live = config.live !== false;
    this._listEntities = live ? listEntities(config.data) : [];
    this._stateEntities = live ? stateEntities(config.data) : [];
    this._expressionEntities = live ? expressionEntities(config) : [];
    this._historyEntities = live ? [...liveHistory(config.data).keys()] : [];
    this._liveStates = [];
    this._zoom = null;
    this._zoomExtent = null;
    this._zoomAdopted = false;
    this._hidden = new Set();
    this._build(config);
    this._header?.render(this._hass);
    this._syncForecasts();
    void this._refresh();
  }

  set hass(hass: Hass) {
    const previous = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!previous) {
      this._syncForecasts();
      void this._refresh();
    } else if (previous.connected === false && hass.connected !== false) this._reconnected();
    else this._entitiesChanged(previous, hass);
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
    this._syncForecasts();
    if (!this._config || !this._hass) return;
    if (!this._host && this._data) this._render();
    // A running fetch draws when it settles; otherwise fetch when the kept rows are older than the interval.
    if (!this._loading && this._stale()) void this._refresh();
  }

  disconnectedCallback(): void {
    this._attached = false;
    this._stopTimer();
    this._forecasts.close();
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

  // The websocket is back (Home Assistant restart, network): the data may have gaps or a failed refresh, and the
  // forecast subscriptions ended with the old connection.
  _reconnected(): void {
    this._forecasts.close();
    this._syncForecasts();
    if (this._attached) void this._refresh();
    else this._fetchedAt = 0;
  }

  // One subscription per forecast the config needs, while attached and connected.
  _syncForecasts(): void {
    const hass = this._hass;
    if (!this._attached || !this._config || !hass || hass.connected === false) return;
    this._forecasts.sync(homeAssistantForecasts(hass), forecastKeys(this._config.data));
  }

  _forecastArrived(): void {
    this._forecastError = null;
    this._rebuild();
  }

  _forecastFailed(e: unknown, { entity, type }: ForecastKey): void {
    this._forecastError = new Error(`${entity}, ${type} forecast: ${errorText(e)}`);
    this._showError(this._forecastError);
  }

  // Home Assistant replaces the state object of an entity that changed: keep the new states of history entities and
  // schedule a rebuild for them, for state entities, for entities that expressions read and for list entities.
  _entitiesChanged(previous: Hass, hass: Hass): void {
    const changed = (e: string): boolean => ownValue(previous.states, e) !== ownValue(hass.states, e);
    const history = this._historyEntities.filter(changed);
    // Without kept answers and without a fetch running, the next fetch has these states anyway.
    if (history.length && (this._recorded || this._loading)) {
      const entities = homeAssistantEntities(hass);
      for (const entity of history) {
        const st = entities.state(entity);
        if (st) this._liveStates.push({ entity, state: { time: Number.isFinite(st.lastUpdated) ? st.lastUpdated : Date.now(), state: st.state, attributes: st.attributes } });
      }
    }
    if (history.length || this._stateEntities.some(changed) || this._expressionEntities.some(changed)) this._scheduleRebuild(LIVE_REBUILD_INTERVAL);
    else if (this._listEntities.some(changed)) this._scheduleRebuild(LIST_REBUILD_INTERVAL);
  }

  // Rebuild from the kept answers, at once unless the last build is less than `interval` ago; later changes until
  // then join the pending rebuild, which a change with a shorter interval brings forward.
  _scheduleRebuild(interval: number): void {
    const at = Math.max(Date.now(), this._builtAt + interval);
    if (this._rebuildTimer !== null) {
      if (this._rebuildAt <= at) return;
      clearTimeout(this._rebuildTimer);
    }
    this._rebuildAt = at;
    this._rebuildTimer = setTimeout(() => {
      this._rebuildTimer = null;
      this._rebuild();
    }, at - Date.now());
  }

  // Rows again from the last fetch's answers and the current lists, states and forecasts, without a query; with
  // live updates, the answers moved on to the window at now with the new history states. Not while a fetch runs:
  // it builds from them when it settles.
  _rebuild(): void {
    const config = this._config;
    if (this._loading || !config || !this._recorded) return;
    try {
      if (config.live !== false) {
        this._recorded = this._advance(config, this._recorded);
        this._range = this._recorded.window;
      }
      this._data = this._buildData(config, this._recorded);
      this._render();
    } catch (e) {
      this._showError(e);
    }
  }

  // The answers moved on to the window at now (or at the newest state seen, should Home Assistant's clock be
  // ahead), with the history states seen since appended.
  _advance(config: CardConfig, recorded: Recorded): Recorded {
    const states = this._liveStates.splice(0);
    const now = states.reduce((t, s) => Math.max(t, s.state.time), Date.now());
    return advanceRecorded(config.data, recorded, chartWindow(config, now), states);
  }

  _cancelRebuild(): void {
    if (this._rebuildTimer !== null) clearTimeout(this._rebuildTimer);
    this._rebuildTimer = null;
  }

  _buildData(config: CardConfig, recorded: Recorded): Datasets {
    this._builtAt = Date.now();
    return buildDatasets(config.data, recorded, {
      hass: this._hass,
      entities: homeAssistantEntities(this._hass),
      labels: createFormatter(this._hass?.locale),
      transforms: tanstackTransforms,
      forecasts: this._forecasts.latest,
    });
  }

  _destroyHost(): void {
    const host = this._host;
    this._host = null;
    this._interactions?.destroy();
    this._interactions = null;
    if (host) host.destroy();
    this._sync?.leave();
    this._sync = null;
  }

  _part(selector: string): HTMLElement {
    const node = this.shadowRoot?.querySelector<HTMLElement>(selector);
    if (!node) throw new Error(`${CARD_TAG}: no ${selector} in the card`);
    return node;
  }

  _build(c: CardConfig): void {
    const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
    this._destroyHost();
    this._builder = null;
    root.innerHTML = TEMPLATE;
    this._part('.header').hidden = !c.name && !c.icon;
    this._part('.name').textContent = c.name || '';
    this._part('ha-icon').setAttribute('icon', c.icon || '');
    this._part('.icon').style.display = c.icon ? '' : 'none';
    if (c.icon_color) this.style.setProperty(`${CSS_PREFIX}-icon-color`, c.icon_color);
    else this.style.removeProperty(`${CSS_PREFIX}-icon-color`);
    // Header nodes are made once per config; render only sets their text.
    this._header = new Header(c.header, this._part('.states'));
    this._buildTable(c);
    // The interval may have changed with the config.
    this._stopTimer();
    this._startTimer();
  }

  // The corner and the table view of a new shadow DOM: the button shows once a chart is drawn (it needs a build).
  _buildTable(c: CardConfig): void {
    const header = Boolean(c.name || c.icon);
    const buttons = Number(tableOption(c)) + Number(interactionOptions(c).zoom);
    this._part('.header').className = `header${buttons ? ' with-actions' : ''}${buttons > 1 ? ' two' : ''}`;
    this._part('.actions').className = `actions${header ? '' : ' overlay'}`;
    const box = this._part('.table');
    box.className = `table${header ? '' : ' overlay'}`;
    const toggle = this._part('.table-toggle');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.addEventListener('click', () => this._showTable(!this._tableOpen));
    // Escape in the table (or on the pressed button) brings the chart back, with the focus on the button.
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !this._tableOpen) return;
      e.stopPropagation();
      this._showTable(false);
      toggle.focus();
    };
    toggle.addEventListener('keydown', escape);
    box.addEventListener('keydown', escape);
    this._tableView = new TableView(box);
    this._tableOpen = false;
    this._part('.zoom-reset').addEventListener('click', () => this._resetZoom());
  }

  // The table view in place of the chart, or the chart again; only over a drawn chart.
  _showTable(open: boolean): void {
    if (open && !this._builder) return;
    this._tableOpen = open;
    this._part('.table-toggle').setAttribute('aria-pressed', String(open));
    this._part('.chart').hidden = open;
    this._part('.table').hidden = !open;
    if (open) this._drawTable();
    else this._tableView?.clear();
  }

  // The table of the chart's build: a `definition` from the points of its scene.
  _drawTable(): void {
    const c = this._config;
    const builder = this._builder;
    if (!c || !builder || !this._tableView) return;
    this._part('.table').style.height = `${Math.max(c.height || DEFAULT_HEIGHT, MIN_TABLE_HEIGHT)}px`;
    try {
      const points = c.definition ? this._host?.getScene()?.points ?? [] : [];
      this._tableView.render(builder.table(points), textsFor(this._hass?.locale?.language).empty);
    } catch (e) {
      console.error(CARD_TAG, e);
      this._setBadge(e);
    }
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
      let recorded = await fetchRecorded(config.data, chartWindow(config), homeAssistantHistory(hass));
      if (id !== this._request) return; // superseded (setConfig, reconnect): _fetchLatest runs again
      // History states seen while the query ran: the ones newer than its answer are appended.
      if (this._liveStates.length) recorded = this._advance(config, recorded);
      // Built now, with the lists, states and forecasts as they are after the query: a pending rebuild has nothing
      // left to do.
      const data = this._buildData(config, recorded);
      this._cancelRebuild();
      this._recorded = recorded;
      this._range = recorded.window;
      this._data = data;
      this._fetchedAt = Date.now();
      this._fetchError = null;
      this._render();
    } catch (e) {
      if (id !== this._request) return;
      this._fetchError = e;
      if (!this._recorded) this._liveStates = [];
      this._showError(e);
    }
  }

  // Draws the kept rows; a detached card only keeps them (mounting would register document listeners).
  // `zoomed`: a zoom redraw, which keeps the description of the last full draw.
  _render(zoomed = false): void {
    const c = this._config;
    if (!this._attached || !this._data || !this._range || !c || !this.shadowRoot) return;
    const box = this._part('.chart');
    try {
      const fmt = createFormatter(this._hass?.locale);
      const interactions = interactionOptions(c);
      if (interactions.sync && !this._sync) this._sync = joinSync(interactions.sync, box);
      const view: ChartView = {
        ...(interactions.zoom && this._zoomAdopted ? { zoom: this._zoom } : {}),
        hidden: this._hidden,
        onLegendToggle: (value, visible) => this._toggleSeries(value, visible),
        cursor: this._sync ? syncBinding(this._cursorHost, this._sync.controller, interactions.pin) : null,
      };
      const builder = new ChartBuilder({
        config: c,
        data: this._data,
        range: this._range,
        hass: this._hass,
        entities: homeAssistantEntities(this._hass),
        fmt,
        theme: themeFromCss(this),
        customMarks: ChartGrammarCard.customMarks(),
        view,
      });
      const definition = builder.build();
      const texts = textsFor(fmt.language);
      const described = descriptionOption(c);
      if (!zoomed) {
        const auto = described.kind === 'auto' ? `${builder.description()}${interactions.zoom ? ` ${texts.zoomKeys}` : ''}` : '';
        this._description = described.kind === 'text' ? described.text : auto;
      }
      const ariaDescription = this._description;
      const options = {
        definition,
        height: c.height || DEFAULT_HEIGHT,
        initialWidth: box.clientWidth || 600,
        ariaLabel: c.name || texts.chart,
        ...(ariaDescription ? { ariaDescription } : {}),
        onFocusChange: (point: ChartPoint | null) => this._interactions?.focused(point),
      };
      box.className = this._chartClass(c, interactions);
      if (this._host) this._host.update(options);
      else {
        box.replaceChildren();
        this._host = mountChart(box, options);
        this._interactions = new ChartInteractions(this._interactionsCard(box, interactions));
      }
      this._builder = builder;
      const toggle = this._part('.table-toggle');
      toggle.hidden = !tableOption(c);
      toggle.setAttribute('aria-label', texts.table);
      toggle.title = texts.table;
      if (this._tableOpen && !zoomed) this._drawTable();
      this._setBadge(this._fetchError ?? this._forecastError);
      this._afterDraw(c, interactions, texts.resetZoom);
    } catch (e) {
      this._showError(e);
    }
  }

  _chartClass(c: CardConfig, interactions: Interactions): string {
    const zoom = interactions.zoom ? ` zoomable${this._zoom ? ' zoomed' : ''}${interactions.brush ? ' brushable' : ''}` : '';
    return `chart${c.guides === false ? ' edge' : ''}${zoom}`;
  }

  // After a draw: the zoom starts from the viewport the first draw showed, and follows a window that moved on; the
  // reset button shows while zoomed. A changed window draws once more.
  _afterDraw(c: CardConfig, interactions: Interactions, resetText: string): void {
    const reset = this._part('.zoom-reset');
    reset.setAttribute('aria-label', resetText);
    reset.title = resetText;
    if (interactions.zoom) {
      const frame = this._zoomFrame();
      let next: ZoomWindow | null = null;
      if (frame) {
        if (!this._zoomAdopted) this._zoom = zoomedWindow(frame.window, frame.extent);
        next = this._zoom && this._zoomExtent ? followWindow(this._zoom, this._zoomExtent, frame.extent) : zoomedWindow(this._zoom, frame.extent);
      }
      this._zoomAdopted = true;
      this._zoomExtent = frame?.extent ?? null;
      const changed = !sameWindow(next, this._zoom);
      this._zoom = next;
      if (changed) {
        this._render(true);
        return;
      }
    }
    this._part('.chart').className = this._chartClass(c, interactions);
    reset.hidden = !interactions.zoom || !this._zoom;
  }

  /** The plot and its zoom in the chart on screen; null without a continuous x axis. */
  _zoomFrame(): ZoomFrame | null {
    const scene = this._host?.getScene();
    const x = scene?.scales['x'];
    if (!scene || !x || !x.invert) return null;
    const ends = (values: readonly unknown[]): ZoomWindow | null => {
      const [a, b] = values.map((v) => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Number.NaN));
      if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b) || a === b) return null;
      return [Math.min(a, b), Math.max(a, b)];
    };
    const extent = ends(x.viewport?.contentDomain ?? x.domain);
    if (!extent) return null;
    const { chart } = scene;
    return {
      plotX: chart.x, plotY: chart.y, plotWidth: chart.width, plotHeight: chart.height, extent,
      window: (x.viewport && ends(x.viewport.domain)) || extent,
    };
  }

  // A gesture's window: drawn on the next animation frame (one draw per frame however many events come).
  _setZoom(w: ZoomWindow | null): void {
    this._zoom = w && this._zoomExtent ? zoomedWindow(w, this._zoomExtent) : null;
    if (this._zoomPending) return;
    this._zoomPending = true;
    requestAnimationFrame(() => {
      this._zoomPending = false;
      if (this._host) this._render(true);
    });
  }

  // The reset button: the whole window, and the keyboard focus on the chart (the button hides).
  _resetZoom(): void {
    this._setZoom(null);
    const svg = Array.from(this._part('.chart').children).find((n) => n.tagName.toLowerCase() === 'svg') as HTMLElement | undefined;
    svg?.focus();
  }

  // A legend button: the series hidden or shown, drawn again at once.
  _toggleSeries(value: ChartKey, visible: boolean): void {
    if (visible) this._hidden.delete(String(value));
    else this._hidden.add(String(value));
    this._render();
  }

  // Home Assistant's more-info dialog, as its own cards open it.
  _moreInfo(entityId: string): void {
    this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));
  }

  _interactionsCard(box: HTMLElement, options: Interactions): InteractionsCard {
    return {
      box,
      options,
      host: () => this._host,
      frame: () => (options.zoom ? this._zoomFrame() : null),
      setZoom: (w) => this._setZoom(w),
      cursor: () => this._sync?.controller ?? null,
      entityOf: (point) => this._builder?.entityOf(point) ?? null,
      known: (entity) => ownValue(this._hass?.states, entity) !== undefined,
      moreInfo: (entity) => this._moreInfo(entity),
    };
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
    if (this._tableOpen) this._showTable(false);
    const box = this._part('.chart');
    box.className = 'chart error';
    box.textContent = `${CARD_TAG}: ${errorText(e)}`;
  }
}
