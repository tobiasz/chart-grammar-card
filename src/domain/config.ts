// The card's YAML configuration: its types, its vocabulary (mark, curve and scale names) and the checks the card
// makes on it, with the messages users see.
//
// Values come from YAML or the UI editor, so the types describe what the card expects, not what it is guaranteed:
// parseCardConfig checks what setConfig has always checked, and the readers stay defensive where a value of the
// wrong type would otherwise throw. Options the card does not interpret (most mark options, margin, theme, focus)
// go to TanStack Charts unchanged.

import { statesRead } from './expression.ts';
import { isRecord, ownValue } from './objects.ts';
import {
  type CalendarDuration, calendarDuration, calendarOffset, DAY, HOUR, isNoDuration, MINUTE, type PeriodUnit, WEEK,
} from './time.ts';

/**
 * "15min", "24h", "7d", "12mo", "1y": a number and one of s, min (or m, minutes), h, d, w, mo (calendar months), y
 * (calendar years). Offsets may be signed: "-1d", "+2h", "-1y".
 */
export type Duration = string;
/** A JavaScript expression from the dashboard. Where a field name is also allowed, an expression starts with "=". */
export type Expression = string;

// --- Window ------------------------------------------------------------------------------------------------------

/**
 *   span: 24h                            the last 24 h up to now (default)
 *   span: 12mo                           the last 12 calendar months up to now
 *   span: {length: 30d, end: day}        up to the end of today
 *   span: {length: 1y, end: month}       the 12 months up to the end of this month
 *   span: {length: 24h, start: day}      from midnight
 *   span: {…, offset: -1d}               the whole window shifted
 */
export type SpanConfig = Duration | { length?: Duration; start?: PeriodUnit; end?: PeriodUnit; offset?: Duration };

// --- Datasets ----------------------------------------------------------------------------------------------------

/** One entity, a list of entities (long rows with `series`) or a map column → entity (wide rows). */
export type EntitySource = string | readonly string[] | Readonly<Record<string, string>>;

export const REDUCER_NAMES = ['avg', 'mean', 'min', 'max', 'sum', 'first', 'last'] as const;
export type ReducerName = (typeof REDUCER_NAMES)[number];

/** What a resample bucket without state changes holds: the previous state, a gap or zero. */
export type FillMode = 'last' | 'null' | 'zero';

export type ResampleConfig = Duration | { every?: Duration; func?: ReducerName; fill?: FillMode | null };

export type StatisticsPeriod = '5minute' | 'hour' | 'day' | 'week' | 'month';
export type StatisticType = 'mean' | 'min' | 'max' | 'sum' | 'state' | 'change';

/** A state an interval matches; an unquoted on / off is a boolean in a YAML-mode dashboard (YAML 1.1). */
export type StateMatch = string | number | boolean;

/** Forecast types of Home Assistant's weather entities. */
export const FORECAST_TYPES = ['hourly', 'daily', 'twice_daily'] as const;
export type ForecastType = (typeof FORECAST_TYPES)[number];

/** TanStack Charts transforms available in `pipeline:` (domain/pipeline.ts resolves their options). */
export const TRANSFORM_NAMES = [
  'rollingWindow', 'cumulative', 'normalize', 'binX', 'binY', 'binTimeX', 'groupBy', 'rank', 'select', 'fold',
  'stackRowsY', 'waterfall',
] as const;
export type TransformName = (typeof TRANSFORM_NAMES)[number];

/** Reducers of pipeline outputs: TanStack's built-in names, then its reducer functions; also {quantile: p}. */
export const REDUCER_FUNCTION_NAMES = ['median', 'first', 'last', 'delta', 'ratio', 'variance', 'deviation'] as const;
export const OUTPUT_REDUCER_NAMES = ['count', 'sum', 'mean', 'min', 'max', ...REDUCER_FUNCTION_NAMES] as const;
export type ReducerFunctionName = (typeof REDUCER_FUNCTION_NAMES)[number];
export type OutputReducerName = (typeof OUTPUT_REDUCER_NAMES)[number];

/** Calendar intervals of binTimeX (local time, weeks from Monday, years from 1 January). */
export const INTERVAL_NAMES = ['minute', 'hour', 'day', 'week', 'month', 'year'] as const;
export type IntervalName = (typeof INTERVAL_NAMES)[number];

/** A `pipeline:` step: {transformName: options}, options as in TanStack Charts plus the card's additions. */
export type PipelineEntry = Readonly<Record<string, Readonly<Record<string, unknown>> | null | undefined>>;

export interface DatasetConfig {
  history?: EntitySource;
  statistics?: EntitySource;
  /** Literal rows. */
  rows?: readonly Readonly<Record<string, unknown>>[];
  /** Rows from a list in the entities' attributes (`attribute:` names it). */
  list?: string | readonly string[];
  /** Rows from the entities' weather forecast. */
  forecast?: string | readonly string[];
  /** One row per entity from its current state: {t: now, v, state, last_changed, last_updated, attributes…}. */
  state?: string | readonly string[];
  /** Forecast type (default hourly). */
  type?: ForecastType;
  /**
   * A derived dataset: the final rows of another dataset, or of several in order (`from: [a, b]`, each row with the
   * `dataset` it came from), with this one's `filter` and `pipeline`.
   */
  from?: string | readonly string[];
  /** `intervals`: one row {start, end, state} per stretch of matching states. */
  as?: 'intervals';
  when?: StateMatch | readonly StateMatch[];
  /** history: this attribute instead of the state; list: the attribute(s) holding the list, concatenated. */
  attribute?: string | readonly string[];
  /** list / forecast / state: output field ← item key, or "= expression" over the item `d`. */
  fields?: Readonly<Record<string, string>>;
  /** TanStack transforms over the rows, in order, after `filter`. */
  pipeline?: readonly PipelineEntry[];
  period?: StatisticsPeriod;
  stat?: StatisticType;
  resample?: ResampleConfig;
  /** An expression over the value `v`, or one per column. */
  transform?: Expression | Readonly<Record<string, Expression>>;
  /** An expression over the row `d` and its value `v`; false drops the row. */
  filter?: Expression;
  /** Series (entity) or column labels. */
  names?: Readonly<Record<string, string>>;
  unit?: string;
  units?: Readonly<Record<string, string>>;
  /** A shorter window for this dataset, counted back from where its data ends. */
  span?: Duration;
  /** Data from a shifted window, laid over the current one. */
  offset?: Duration;
}

// --- Marks -------------------------------------------------------------------------------------------------------

/** Marks available from YAML: TanStack Charts functions taking (rows, options). */
export const MARK_NAMES = [
  'areaX', 'areaY', 'arrow', 'bandX', 'bandY', 'barX', 'barY', 'boxX', 'boxY', 'cell', 'differenceX', 'differenceY',
  'dodgeX', 'dodgeY', 'dot', 'hexagon', 'lineX', 'lineY', 'linearRegressionX', 'linearRegressionY', 'link', 'rect',
  'ridgelineX', 'ridgelineY', 'ruleX', 'ruleY', 'text', 'tickX', 'tickY', 'vector', 'violinX', 'violinY', 'waffleX',
  'waffleY',
] as const;
export type MarkName = (typeof MARK_NAMES)[number];

/** Marks without data: TanStack functions taking only options. */
export const DATALESS_MARK_NAMES = ['crosshair', 'frame'] as const;
export type DatalessMarkName = (typeof DATALESS_MARK_NAMES)[number];

export const CURVE_NAMES = [
  'linear', 'smooth', 'monotone', 'monotone-x', 'monotone-y', 'step', 'step-after', 'step-before', 'step-middle',
  'basis', 'natural', 'catmull-rom',
] as const;
export type CurveName = (typeof CURVE_NAMES)[number];

/**
 * A channel: a field of the row ("v"), an expression ("= d.v * 100"), `full` (x / y only) or a constant; a config
 * built by code may also pass an accessor (the card itself sets some while building marks).
 */
export type ChannelConfig = string | number | boolean | null | ((d: unknown, ctx?: unknown) => unknown);

/** Fill opacities of an area gradient: [from, to] or {from, to} (bottom to top); true = [0.45, 0.02]. */
export type GradientConfig = boolean | readonly [number, number] | { from?: number; to?: number };

/** `group` / `stack`, or {group: options} / {stack: options}: TanStack group() / stack(). */
export type LayoutConfig =
  | 'group'
  | 'stack'
  | { group?: Readonly<Record<string, unknown>> }
  | { stack?: Readonly<Record<string, unknown>> };

export interface MarkOptionsConfig {
  // Card additions, removed before the options reach TanStack.
  /** A dataset name, or literal rows. Default: the first dataset. */
  data?: string | readonly unknown[];
  /** Literal rows (thresholds), or an expression over `hass` and `range` computing them. */
  values?: unknown;
  curve?: CurveName;
  gradient?: GradientConfig;
  decorative?: boolean;
  unit?: string;
  /** Tooltip decimals, or decimals per series / label. */
  precision?: number | Readonly<Record<string, number>>;
  label?: string;
  /** A custom tooltip line (expression over `d`, `p`, `hass`), or none. */
  tooltip?: false | Expression;
  // TanStack options the card reads too.
  layout?: LayoutConfig;
  id?: string;
  x?: ChannelConfig;
  y?: ChannelConfig;
  x1?: ChannelConfig;
  x2?: ChannelConfig;
  y1?: ChannelConfig;
  y2?: ChannelConfig;
  z?: ChannelConfig;
  color?: ChannelConfig;
  fill?: string;
  stroke?: string;
  // Everything else goes to the TanStack mark function as written.
  [option: string]: unknown;
}

/** A layer: a one-key object {markName: options}. */
export type MarkEntry = Readonly<Record<string, MarkOptionsConfig | null | undefined>>;

/** The name and options of a layer, or undefined for an empty entry. */
export function markEntry(entry: MarkEntry | null | undefined): [string, MarkOptionsConfig | null | undefined] | undefined {
  return Object.entries(entry || {})[0];
}

// --- Scales, color, facet, tooltip -------------------------------------------------------------------------------

export const SCALE_TYPES = ['time', 'utc', 'linear', 'band', 'point'] as const;
export type ScaleType = (typeof SCALE_TYPES)[number];

/** Tick / legend label: a time pattern ("HH:mm", "d.MM", "ddd"), an expression over `v` ("= …") or {unit, precision}. */
export type FormatConfig = string | { unit?: string; precision?: number };

export interface AxisTicksConfig {
  count?: number;
  spacing?: number;
  values?: readonly unknown[];
  format?: FormatConfig;
  [option: string]: unknown;
}

export interface AxisConfig {
  ticks?: false | AxisTicksConfig;
  /** TanStack tick label options; "= …" values are expressions. */
  tickLabels?: Readonly<Record<string, unknown>>;
  label?: string;
  [option: string]: unknown;
}

/** One end of a linear domain: a number, null (from the data) or an expression over `min` and `max`. */
export type DomainEnd = number | string | Date | null;

export interface ScaleConfig {
  type?: ScaleType;
  domain?: readonly DomainEnd[];
  padding?: number;
  nice?: boolean | number;
  grid?: boolean | Readonly<Record<string, unknown>>;
  /** Tick count. */
  ticks?: number;
  format?: FormatConfig;
  label?: string;
  axis?: false | AxisConfig;
  reverse?: boolean;
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** The axis of a named scale (default y). */
  channel?: 'x' | 'y';
  viewport?: unknown;
}

/** `x`, `y` (null / false: none) and named scales for `xScale` / `yScale`. */
export type ScalesConfig = Readonly<Record<string, ScaleConfig | null | false | undefined>>;

export interface LegendConfig {
  label?: string;
  format?: FormatConfig;
  [option: string]: unknown;
}

export interface ColorConfig {
  /** `continuous` (or `sequential`) interpolates between the range colors; otherwise categories. */
  type?: string;
  range?: readonly string[];
  domain?: readonly (string | number)[];
  /** Decimals of the legend values. */
  precision?: number;
  legend?: boolean | LegendConfig;
}

export interface FacetConfig {
  /** Dataset to split (default: the first). */
  data?: string;
  /** Channel giving each row its cell (default `series`). */
  by?: ChannelConfig;
  columns?: number;
  minWidth?: number;
  gap?: number;
  axes?: 'outer' | 'cell';
  /** false: no cell labels; an expression over `key`: label text. */
  label?: boolean | Expression;
}

export interface TooltipConfig {
  /** Heading: an expression over `x`, `points`, `hass`, `data`, `at`. */
  title?: Expression;
}

export interface HeaderItemConfig {
  entity?: string;
  attribute?: string;
  name?: string;
  unit?: string;
  precision?: number;
  /** An expression over the value `v` and `hass`. */
  transform?: Expression;
}

/** TanStack's focus presets. */
export type FocusPreset = 'nearest' | 'nearest-x' | 'nearest-y' | 'group-x' | 'group-y';

/** `highlight:` while a point is focused: the other series dim (`series`), or nothing changes (`none`). */
export const HIGHLIGHT_MODES = ['series', 'none'] as const;
export type HighlightMode = (typeof HIGHLIGHT_MODES)[number];

export interface ThemeConfig {
  foreground?: string;
  muted?: string;
  grid?: string;
  background?: string;
  palette?: readonly string[];
}

// --- Accessibility -----------------------------------------------------------------------------------------------

export interface AccessibilityConfig {
  /**
   * The chart's accessible description: `auto` (default) says the window, the series with their units and values in
   * the user's language; a text is used as it is; false gives none.
   */
  description?: string | false;
  /** A button in the card's corner switches between the chart and a table of its values (default true). */
  table?: boolean;
}

/** What the chart's accessible description is: the card's own words, a text from the config, or none. */
export type DescriptionOption = { kind: 'auto' } | { kind: 'text'; text: string } | { kind: 'none' };

/** `accessibility.description`: auto by default (also for `auto` and an empty text). */
export function descriptionOption(config: Pick<CardConfig, 'accessibility'>): DescriptionOption {
  const d = config.accessibility?.description;
  if (d === false) return { kind: 'none' };
  if (typeof d === 'string' && d.trim() !== '' && d !== 'auto') return { kind: 'text', text: d };
  return { kind: 'auto' };
}

/** `accessibility.table`: the table view, on by default. */
export function tableOption(config: Pick<CardConfig, 'accessibility'>): boolean {
  return config.accessibility?.table !== false;
}

// `accessibility:` as written: a mapping of a description (auto, a text or false) and a table switch.
function checkAccessibility(a: unknown): void {
  if (a === undefined || a === null) return;
  if (!isRecord(a)) throw new Error('accessibility: expected a mapping (description, table)');
  const { description, table } = a as AccessibilityConfig;
  if (description !== undefined && description !== false && typeof description !== 'string') {
    throw new Error('accessibility.description: auto, a text or false');
  }
  if (table !== undefined && typeof table !== 'boolean') throw new Error('accessibility.table: true or false');
}

// --- Interactions ------------------------------------------------------------------------------------------------

/** What activating a point does (a click, a second tap on the shown moment, Enter): Home Assistant's more-info. */
export const TAP_ACTIONS = ['more-info', 'none'] as const;
export type TapAction = (typeof TAP_ACTIONS)[number];
/** `interactions.zoom`: none, or zoom and pan along the x axis. */
export const ZOOM_MODES = ['none', 'x'] as const;
export type ZoomMode = (typeof ZOOM_MODES)[number];

export interface InteractionsConfig {
  /** Activating a point of a row with an `entity` opens its more-info dialog (default), or nothing does. */
  tap?: TapAction;
  /** Activating a point pins its tooltip where `tap` opens nothing (default true). */
  pin?: boolean;
  /** `x`: Ctrl/⌘ + wheel or a pinch zooms the x axis, a drag pans, a double click resets (default none). */
  zoom?: ZoomMode;
  /** A mouse drag over the plot selects an x range and zooms to it (implies `zoom: x`). */
  brush?: boolean;
  /** Cards with the same group name on the page share the hovered x (crosshair and tooltip). */
  sync?: string | number;
}

/** `legend:` beside `color.legend`: how the legend behaves. */
export interface CardLegendConfig {
  /** A legend item hides and shows its series (default true for a categorical legend). */
  toggle?: boolean;
}

/** The interactions with their defaults: one meaning per option. */
export interface Interactions {
  tap: TapAction;
  pin: boolean;
  /** Zoom along x (`zoom: x`, or implied by `brush`). */
  zoom: boolean;
  brush: boolean;
  /** The sync group, or null. */
  sync: string | null;
}

const INTERACTION_OPTIONS: readonly string[] = ['tap', 'pin', 'zoom', 'brush', 'sync'];

/** `interactions:` with its defaults (more-info, pinning, no zoom, no brush, no sync); `brush` implies zoom. */
export function interactionOptions(config: Pick<CardConfig, 'interactions'>): Interactions {
  const i: InteractionsConfig = isRecord(config.interactions) ? config.interactions : {};
  const brush = i.brush === true;
  const sync = typeof i.sync === 'string' ? i.sync.trim() : typeof i.sync === 'number' && Number.isFinite(i.sync) ? String(i.sync) : '';
  return {
    tap: i.tap === 'none' ? 'none' : 'more-info',
    pin: i.pin !== false,
    zoom: i.zoom === 'x' || brush,
    brush,
    sync: sync || null,
  };
}

/** True when the card's legend toggles series: a categorical `color.legend`, unless `legend.toggle: false`. */
export function legendToggle(config: Pick<CardConfig, 'color' | 'legend'>): boolean {
  const c = config.color;
  if (!c || !c.legend || c.type === 'continuous' || c.type === 'sequential') return false;
  return config.legend?.toggle !== false;
}

const unknownOptions = (o: Readonly<Record<string, unknown>>, known: readonly string[]): string[] => Object.keys(o).filter((k) => !known.includes(k));

// `interactions:` as written, and the charts zoom cannot work on (small multiples, a JS definition).
function checkInteractions(config: CardConfig): void {
  const i: unknown = config.interactions;
  if (i === undefined || i === null) return;
  const list = INTERACTION_OPTIONS.join(', ');
  if (!isRecord(i)) throw new Error(`interactions: expected a mapping (${list})`);
  const unknown = unknownOptions(i, INTERACTION_OPTIONS);
  if (unknown.length) throw new Error(`interactions: unknown option ${unknown.map(quote).join(', ')} (${list})`);
  const { tap, pin, zoom, brush, sync } = i as InteractionsConfig;
  if (tap !== undefined && !(TAP_ACTIONS as readonly unknown[]).includes(tap)) {
    throw new Error(`interactions.tap: ${TAP_ACTIONS.join(' or ')}, not ${quote(tap)}`);
  }
  if (zoom !== undefined && !(ZOOM_MODES as readonly unknown[]).includes(zoom)) {
    throw new Error(`interactions.zoom: ${ZOOM_MODES.join(' or ')}, not ${quote(zoom)}`);
  }
  if (pin !== undefined && typeof pin !== 'boolean') throw new Error('interactions.pin: true or false');
  if (brush !== undefined && typeof brush !== 'boolean') throw new Error('interactions.brush: true or false');
  const named = (typeof sync === 'string' && sync.trim() !== '') || (typeof sync === 'number' && Number.isFinite(sync));
  if (sync !== undefined && !named) throw new Error('interactions.sync: a group name, e.g. living-room');
  if (interactionOptions(config).zoom) {
    const option = brush === true ? 'brush' : 'zoom';
    if (config.facet) throw new Error(`interactions.${option}: not with facet: (small multiples do not zoom)`);
    if (config.definition) throw new Error(`interactions.${option}: not with definition: (the card does not build its scales)`);
  }
}

// `legend:` as written: a mapping with `toggle`.
function checkLegend(legend: unknown): void {
  if (legend === undefined || legend === null) return;
  if (!isRecord(legend)) throw new Error('legend: expected a mapping (toggle)');
  const unknown = unknownOptions(legend, ['toggle']);
  if (unknown.length) throw new Error(`legend: unknown option ${unknown.map(quote).join(', ')} (toggle; the legend itself is color.legend)`);
  if (legend['toggle'] !== undefined && typeof legend['toggle'] !== 'boolean') throw new Error('legend.toggle: true or false');
}

// --- The card ----------------------------------------------------------------------------------------------------

export interface CardConfig {
  type?: string;
  name?: string;
  icon?: string;
  icon_color?: string;
  span?: SpanConfig;
  /** Alias of a plain `span`. */
  graph_span?: Duration;
  /** Chart height in px (default 180). */
  height?: number;
  /** Data refresh interval; false: only on load and reconnect. */
  refresh?: Duration | false;
  /** false: entity changes do not redraw the chart (history, `state:` and `list:` datasets wait for a refresh). */
  live?: boolean;
  header?: readonly HeaderItemConfig[];
  data?: Readonly<Record<string, DatasetConfig>>;
  marks?: readonly MarkEntry[];
  scales?: ScalesConfig;
  color?: ColorConfig;
  facet?: FacetConfig;
  tooltip?: false | TooltipConfig;
  /** false: no axes or grid (sparkline). */
  guides?: boolean;
  margin?: number | Readonly<Partial<Record<'top' | 'right' | 'bottom' | 'left', number>>>;
  clip?: boolean;
  theme?: ThemeConfig;
  /** TanStack focus; default group-x with series marks. */
  focus?: FocusPreset;
  /** Series highlighting on focus; default `series` when one plot draws two or more series. `false` = `none`. */
  highlight?: HighlightMode | false;
  /** The JS escape hatch: a function body returning a TanStack spec or definition. */
  definition?: string;
  /** The accessible description and the table view. */
  accessibility?: AccessibilityConfig;
  /** Tap, pin, zoom, brush and sync. */
  interactions?: InteractionsConfig;
  /** How the legend (`color.legend`) behaves. */
  legend?: CardLegendConfig;
}

/**
 * The checks setConfig makes before anything else: a config, with datasets and marks (or a definition), and
 * datasets that make sense on their own (see checkDatasets). Pipeline steps are checked when they run.
 */
export function parseCardConfig(raw: unknown): CardConfig {
  if (!raw) throw new Error('Invalid configuration');
  // The trust boundary: past these checks the config is read as typed, defensively where it matters.
  const config = raw as CardConfig;
  if (!config.data && !config.definition) throw new Error('Missing `data:` (datasets)');
  if (!config.marks && !config.definition) throw new Error('Missing `marks:` (chart layers)');
  checkDatasets(config.data);
  checkAccessibility(config.accessibility);
  highlightMode(config);
  checkInteractions(config);
  checkLegend(config.legend);
  return config;
}

/** The card's `highlight:` (undefined: the default; `false` is `none`); any other value is a config error. */
export function highlightMode(config: CardConfig): HighlightMode | undefined {
  const h: unknown = config.highlight;
  if (h === undefined) return undefined;
  if (h === false) return 'none';
  if (typeof h === 'string' && (HIGHLIGHT_MODES as readonly string[]).includes(h)) return h as HighlightMode;
  throw new Error(`highlight: ${quote(h)} is not ${HIGHLIGHT_MODES.join(' or ')}`);
}

// --- Datasets: sources, derived datasets and their order ---------------------------------------------------------

const SOURCES = ['history', 'statistics', 'rows', 'list', 'forecast', 'state'] as const;
export type SourceKind = (typeof SOURCES)[number] | 'from';
/** Options of a derived dataset (`from:`); everything else shapes a source's rows. */
const DERIVED_OPTIONS: readonly string[] = ['from', 'filter', 'pipeline', 'names', 'unit', 'units'];

/**
 * Where a dataset's rows come from: literal rows win over history over statistics (as before list, forecast, state
 * and from existed, which checkDatasets keeps alone); null for none.
 */
export function sourceOf(dataset: DatasetConfig): SourceKind | null {
  if (dataset.from !== undefined) return 'from';
  return SOURCES.find((s) => Boolean(dataset[s])) ?? null;
}

/** The datasets a derived dataset reads, in order (`from: a`, `from: [a, b]`); none for any other dataset. */
export function fromKeys(dataset: DatasetConfig | undefined): string[] {
  const from = dataset?.from;
  if (typeof from === 'string') return [from];
  return Array.isArray(from) ? from.filter((k): k is string => typeof k === 'string') : [];
}

const quote = (v: unknown): string => JSON.stringify(v) ?? String(v);

/** The problems setConfig reports for `data:`: conflicting sources, unknown or cyclic `from:`, missing options. */
export function checkDatasets(datasets: CardConfig['data']): void {
  if (!isRecord(datasets)) return;
  for (const [key, dataset] of Object.entries(datasets)) {
    if (!isRecord(dataset)) throw new Error(`dataset "${key}": expected a mapping of options`);
    const d = dataset as DatasetConfig;
    const given = SOURCES.filter((s) => d[s] !== undefined);
    const exclusive = given.filter((s) => s === 'list' || s === 'forecast' || s === 'state');
    if (d.from !== undefined) {
      const keys: unknown[] = Array.isArray(d.from) ? [...d.from] : [d.from];
      if (!keys.length || keys.some((k) => typeof k !== 'string')) throw new Error(`dataset "${key}": from: names a dataset, or a list of datasets`);
      const twice = keys.find((k, i) => keys.indexOf(k) !== i);
      if (twice !== undefined) throw new Error(`dataset "${key}": from: names ${quote(twice)} twice`);
      const other = Object.keys(d).filter((option) => !DERIVED_OPTIONS.includes(option));
      if (other.length) {
        throw new Error(`dataset "${key}": ${other.map((o) => `${o}:`).join(', ')} cannot be combined with from: `
          + `(a derived dataset takes ${DERIVED_OPTIONS.filter((o) => o !== 'from').join(', ')})`);
      }
      const missing = keys.find((k) => !Object.hasOwn(datasets, String(k)));
      if (missing !== undefined) throw new Error(`dataset "${key}": from: no dataset ${quote(missing)} in data:`);
    } else if (exclusive.length && given.length > 1) {
      throw new Error(`dataset "${key}": one source per dataset, not ${given.map((s) => `${s}:`).join(' and ')}`);
    }
    if (d.list !== undefined) {
      checkEntities(key, 'list', d.list);
      if (attributesOf(d).length === 0) throw new Error(`dataset "${key}": list: needs attribute: (the attribute holding the list)`);
    }
    if (d.state !== undefined) checkEntities(key, 'state', d.state);
    if (d.forecast !== undefined) {
      checkEntities(key, 'forecast', d.forecast);
      if (d.type !== undefined && !FORECAST_TYPES.includes(d.type)) {
        throw new Error(`dataset "${key}": unknown forecast type ${quote(d.type)} (${FORECAST_TYPES.join(', ')})`);
      }
    }
    if (d.history !== undefined && d.attribute !== undefined && typeof d.attribute !== 'string') {
      throw new Error(`dataset "${key}": history reads one attribute, not a list`);
    }
    if (d.fields !== undefined && (!isRecord(d.fields) || Object.values(d.fields).some((f) => typeof f !== 'string'))) {
      throw new Error(`dataset "${key}": fields: maps output fields to item keys or "= expressions"`);
    }
    checkPipelineNames(key, d.pipeline);
  }
  datasetOrder(datasets);
}

// The shape of `pipeline:` and its transform names; the options are checked when the steps run (domain/pipeline.ts).
function checkPipelineNames(key: string, pipeline: unknown): void {
  if (pipeline === undefined || pipeline === null) return;
  if (!Array.isArray(pipeline)) throw new Error(`dataset "${key}": pipeline: is a list of steps`);
  pipeline.forEach((step: unknown, i) => {
    const names = isRecord(step) ? Object.keys(step) : [];
    const [name] = names;
    if (name === undefined || names.length !== 1) {
      throw new Error(`dataset "${key}", pipeline step ${i + 1}: a step is one transform: {transformName: options}`);
    }
    if (!isTransformName(name)) {
      throw new Error(`dataset "${key}", pipeline step ${i + 1}: unknown transform "${name}" (${TRANSFORM_NAMES.join(', ')})`);
    }
  });
}

export function isTransformName(name: string): name is TransformName {
  return (TRANSFORM_NAMES as readonly string[]).includes(name);
}

function checkEntities(key: string, source: string, entities: unknown): void {
  const ok = typeof entities === 'string' || (Array.isArray(entities) && entities.every((e) => typeof e === 'string'));
  if (!ok) throw new Error(`dataset "${key}": ${source}: takes an entity or a list of entities`);
}

/** The attributes a dataset reads: one, or a list (list datasets concatenate them in order). */
export function attributesOf(dataset: DatasetConfig): readonly string[] {
  const a = dataset.attribute;
  if (typeof a === 'string') return a ? [a] : [];
  return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string' && x !== '') : [];
}

/** The attribute a history dataset reads instead of the state, if any. */
export function historyAttribute(dataset: DatasetConfig): string | undefined {
  return typeof dataset.attribute === 'string' && dataset.attribute ? dataset.attribute : undefined;
}

/**
 * Dataset keys in build order: every dataset after the ones its `from:` names, otherwise in config order. A cycle
 * (a → b → a) or a `from:` naming no dataset is an error.
 */
export function datasetOrder(datasets: CardConfig['data']): string[] {
  const order: string[] = [];
  const visit = (key: string, path: readonly string[]): void => {
    if (order.includes(key)) return;
    if (path.includes(key)) throw new Error(`datasets derive from each other: ${[...path.slice(path.indexOf(key)), key].join(' → ')}`);
    for (const from of fromKeys(ownValue(datasets, key))) {
      if (!hasDataset(datasets, from)) throw new Error(`dataset "${key}": from: no dataset ${quote(from)} in data:`);
      visit(from, [...path, key]);
    }
    order.push(key);
  };
  for (const key of Object.keys(datasets || {})) visit(key, []);
  return order;
}

const hasDataset = (datasets: CardConfig['data'], key: unknown): boolean => typeof key === 'string' && Boolean(datasets) && Object.hasOwn(datasets ?? {}, key);

// The time between statistics periods (a month by the calendar).
const PERIOD_STEP: Readonly<Record<StatisticsPeriod, CalendarDuration>> = {
  '5minute': { months: 0, ms: 5 * MINUTE }, hour: { months: 0, ms: HOUR }, day: { months: 0, ms: DAY },
  week: { months: 0, ms: WEEK }, month: { months: 1, ms: 0 },
};

/** The length of a statistics period (default hour). */
export function periodStep(period: StatisticsPeriod | undefined): CalendarDuration {
  return ownValue(PERIOD_STEP, period ?? 'hour') ?? PERIOD_STEP.hour;
}

/**
 * The time between a dataset's rows when it is fixed (on the calendar): its `resample` bucket, its statistics
 * period, or that of the datasets it derives from when they share one; null otherwise (raw history, lists).
 */
export function rowStep(datasets: CardConfig['data'], key: string, path: ReadonlySet<string> = new Set()): CalendarDuration | null {
  const dataset: DatasetConfig | undefined = ownValue(datasets, key);
  if (!dataset || path.has(key)) return null;
  const kind = sourceOf(dataset);
  if (kind !== 'from') {
    if (dataset.resample) return resampleOptions(dataset.resample).step;
    return kind === 'statistics' ? periodStep(dataset.period) : null;
  }
  // Several datasets (`from: [a, b]`): their step when they share one.
  const steps = fromKeys(dataset).map((k) => rowStep(datasets, k, new Set([...path, key])));
  const [first] = steps;
  return first && steps.every((s) => s !== null && s.months === first.months && s.ms === first.ms) ? first : null;
}

/** Entities whose attributes `list:` datasets read (the card redraws when one of them changes). */
export function listEntities(datasets: CardConfig['data']): string[] {
  const all = Object.values(datasets || {}).flatMap((d) => (d?.list !== undefined ? entitiesOf(d.list).list : []));
  return [...new Set(all)];
}

/**
 * What history datasets without an offset read of each entity: its state (null) and attributes by name. These are
 * the entities whose new states a live update appends to the recorded history (with an offset, a dataset's data
 * ends before now).
 */
export function liveHistory(datasets: CardConfig['data']): Map<string, Set<string | null>> {
  const reads = new Map<string, Set<string | null>>();
  for (const d of Object.values(datasets || {})) {
    if (!d?.history || sourceOf(d) !== 'history' || !isNoDuration(calendarOffset(d.offset))) continue;
    for (const entity of entitiesOf(d.history).list) {
      const set = reads.get(entity) ?? new Set<string | null>();
      set.add(historyAttribute(d) ?? null);
      reads.set(entity, set);
    }
  }
  return reads;
}

/** Entities whose current state `state:` datasets read (the card redraws when one of them changes). */
export function stateEntities(datasets: CardConfig['data']): string[] {
  const all = Object.values(datasets || {}).flatMap((d) => (d?.state !== undefined ? entitiesOf(d.state).list : []));
  return [...new Set(all)];
}

/**
 * Entities that the config's expressions read by name (`hass.states['input_number.limit']`): dataset `transform`,
 * `filter` and `fields`, and every expression of a mark (`values`, channels). The card redraws when one of them
 * changes; a name built at run time is not found (see statesRead).
 */
export function expressionEntities(config: Pick<CardConfig, 'data' | 'marks'>): string[] {
  const texts: string[] = [];
  for (const d of Object.values(config.data || {})) {
    if (isRecord(d)) for (const option of ['transform', 'filter', 'fields'] as const) collectTexts(d[option], texts);
  }
  collectTexts(config.marks, texts);
  return [...new Set(texts.flatMap(statesRead))];
}

// The texts in a config value (mappings and lists, a few levels deep).
function collectTexts(value: unknown, out: string[], depth = 0): void {
  if (typeof value === 'string') out.push(value);
  else if (depth < 6 && Array.isArray(value)) for (const v of value) collectTexts(v, out, depth + 1);
  else if (depth < 6 && isRecord(value)) for (const v of Object.values(value)) collectTexts(v, out, depth + 1);
}

/** One forecast subscription: an entity and a forecast type. */
export interface ForecastKey {
  entity: string;
  type: ForecastType;
}

/** The forecasts `forecast:` datasets need, each once. */
export function forecastKeys(datasets: CardConfig['data']): ForecastKey[] {
  const keys = new Map<string, ForecastKey>();
  for (const d of Object.values(datasets || {})) {
    if (d?.forecast === undefined) continue;
    const type = forecastType(d);
    for (const entity of entitiesOf(d.forecast).list) keys.set(`${entity}|${type}`, { entity, type });
  }
  return [...keys.values()];
}

/** A forecast dataset's type (default hourly). */
export function forecastType(dataset: DatasetConfig): ForecastType {
  return FORECAST_TYPES.find((t) => t === dataset.type) ?? 'hourly';
}

// --- Readers: one meaning per option, shared by every layer ------------------------------------------------------

/** The entities of a dataset source, and its columns when it is a map (wide rows). */
export function entitiesOf(source: EntitySource): { list: readonly string[]; columns: Readonly<Record<string, string>> | null } {
  if (typeof source === 'string') return { list: [source], columns: null };
  if (isStringList(source)) return { list: source, columns: null };
  return { list: Object.values(source), columns: source };
}

function isStringList(source: EntitySource): source is readonly string[] {
  return Array.isArray(source);
}

export interface ResampleOptions {
  /** The bucket length: milliseconds (days by the calendar), or calendar months. */
  step: CalendarDuration;
  func: ReducerName;
  fill: FillMode;
}

const DEFAULT_RESAMPLE_STEP: CalendarDuration = { months: 0, ms: 15 * MINUTE };

/**
 * `resample: 15min` or {every, func, fill}: the bucket length (default and fallback 15 min), the reducer (default
 * and fallback avg) and what an empty bucket holds (default last; `null` unquoted means null).
 */
export function resampleOptions(resample: ResampleConfig): ResampleOptions {
  const o = typeof resample === 'object' && resample !== null ? resample : { every: resample };
  const step = calendarDuration(o.every, null);
  return {
    step: step !== null && (step.months > 0 || step.ms > 0) ? step : DEFAULT_RESAMPLE_STEP,
    func: reducerName(o.func),
    fill: fillMode('fill' in o ? o.fill : 'last'),
  };
}

function reducerName(func: unknown): ReducerName {
  return REDUCER_NAMES.find((name) => name === func) ?? 'avg';
}

function fillMode(fill: unknown): FillMode {
  if (fill === 'null' || fill === null) return 'null';
  return fill === 'zero' ? 'zero' : 'last';
}

/** The states an `as: intervals` dataset matches (default on), as text; YAML booleans are on / off. */
export function intervalStates(when: DatasetConfig['when']): string[] {
  const list: readonly unknown[] = Array.isArray(when) ? when : [when ?? 'on'];
  return list.map((w) => (w === true ? 'on' : w === false ? 'off' : String(w)));
}

/** The `transform` expression of a column (wide rows), or of every value. */
export function transformOf(dataset: DatasetConfig, column?: string): Expression | undefined {
  const { transform } = dataset;
  if (typeof transform !== 'object' || transform === null) return transform;
  return column === undefined ? undefined : ownValue(transform, column);
}

// --- Checks made while the chart is built (with the data and the registered custom marks) ------------------------

/** A mark name that is neither built in nor registered. */
export function unknownMark(name: string): Error {
  return new Error(`unknown mark "${name}"`);
}

/** A mark's `data:` names no dataset. */
export function noDataset(key: unknown): Error {
  return new Error(`no dataset "${String(key)}" in data:`);
}

/** `curve:` on a mark without a curve option; `marks` are the ones with one. */
export function noCurveOption(name: string, marks: readonly string[]): Error {
  return new Error(`mark "${name}" has no curve option; curve works on ${marks.join(', ')}`);
}

export function isCurveName(name: string): name is CurveName {
  return (CURVE_NAMES as readonly string[]).includes(name);
}

/** A curve name from YAML, checked. */
export function curveName(name: string): CurveName {
  if (!isCurveName(name)) throw new Error(`unknown curve "${name}" (${CURVE_NAMES.join(', ')})`);
  return name;
}

/** A scale type from YAML, checked. */
export function scaleType(type: unknown): ScaleType {
  const known = SCALE_TYPES.find((t) => t === type);
  if (!known) throw new Error(`unknown scale type "${String(type)}" (${SCALE_TYPES.join(', ')})`);
  return known;
}

export function isMarkName(name: string): name is MarkName {
  return (MARK_NAMES as readonly string[]).includes(name);
}

export function isDatalessMarkName(name: string): name is DatalessMarkName {
  return (DATALESS_MARK_NAMES as readonly string[]).includes(name);
}

/** The problem with a header item, shown in the item instead of its value; null when there is none. */
export function headerItemProblem(item: HeaderItemConfig): string | null {
  return item.entity ? null : 'header item needs `entity:`';
}

/**
 * True when the dataset `key` comes from Home Assistant over the chart window (history, statistics, a list, a
 * forecast, current states, or a dataset derived from one), so category axes over its derived fields cover the
 * whole window.
 */
export function isFetchedDataset(datasets: CardConfig['data'], key: string | null, path: ReadonlySet<string> = new Set()): boolean {
  if (key === null || path.has(key)) return false;
  const dataset: DatasetConfig | undefined = ownValue(datasets, key);
  const kind = dataset ? sourceOf(dataset) : null;
  if (kind !== 'from') return kind !== null && kind !== 'rows';
  return fromKeys(dataset).some((k) => isFetchedDataset(datasets, k, new Set([...path, key])));
}
