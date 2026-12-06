// The card's YAML configuration: its types, its vocabulary (mark, curve and scale names) and the checks the card
// makes on it, with the messages users see.
//
// Values come from YAML or the UI editor, so the types describe what the card expects, not what it is guaranteed:
// parseCardConfig checks what setConfig has always checked, and the readers stay defensive where a value of the
// wrong type would otherwise throw. Options the card does not interpret (most mark options, margin, theme, focus)
// go to TanStack Charts unchanged.

import { ownValue } from './objects.ts';
import { parseDuration, type PeriodUnit } from './time.ts';

/** "15min", "24h", "7d": a number and one of s, min (or m), h, d, w. Offsets may be signed: "-1d", "+2h". */
export type Duration = string;
/** A JavaScript expression from the dashboard. Where a field name is also allowed, an expression starts with "=". */
export type Expression = string;

// --- Window ------------------------------------------------------------------------------------------------------

/**
 *   span: 24h                            the last 24 h up to now (default)
 *   span: {length: 30d, end: day}        up to the end of today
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

export interface DatasetConfig {
  history?: EntitySource;
  statistics?: EntitySource;
  /** Literal rows. */
  rows?: readonly Readonly<Record<string, unknown>>[];
  /** `intervals`: one row {start, end, state} per stretch of matching states. */
  as?: 'intervals';
  when?: StateMatch | readonly StateMatch[];
  /** History of this attribute instead of the state. */
  attribute?: string;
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

export interface ThemeConfig {
  foreground?: string;
  muted?: string;
  grid?: string;
  background?: string;
  palette?: readonly string[];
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
  /** The JS escape hatch: a function body returning a TanStack spec or definition. */
  definition?: string;
}

/** The checks setConfig makes before anything else: a config, with datasets and marks (or a definition). */
export function parseCardConfig(raw: unknown): CardConfig {
  if (!raw) throw new Error('Invalid configuration');
  // The trust boundary: past these checks the config is read as typed, defensively where it matters.
  const config = raw as CardConfig;
  if (!config.data && !config.definition) throw new Error('Missing `data:` (datasets)');
  if (!config.marks && !config.definition) throw new Error('Missing `marks:` (chart layers)');
  return config;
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
  step: number;
  func: ReducerName;
  fill: FillMode;
}

const DEFAULT_RESAMPLE_STEP = 15 * 6e4;

/**
 * `resample: 15min` or {every, func, fill}: the bucket length (default and fallback 15 min), the reducer (default
 * and fallback avg) and what an empty bucket holds (default last; `null` unquoted means null).
 */
export function resampleOptions(resample: ResampleConfig): ResampleOptions {
  const o = typeof resample === 'object' && resample !== null ? resample : { every: resample };
  const step = parseDuration(o.every, null);
  return {
    step: step !== null && step > 0 ? step : DEFAULT_RESAMPLE_STEP,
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

/** True when the dataset `key` comes from Home Assistant (history or statistics), so its rows have derived fields. */
export function isFetchedDataset(datasets: CardConfig['data'], key: string | null): boolean {
  const dataset = key == null ? undefined : ownValue(datasets, key);
  return Boolean(dataset && (dataset.history || dataset.statistics));
}
