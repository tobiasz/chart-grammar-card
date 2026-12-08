// The `data:` option: its types, its vocabulary (transform, reducer and interval names, forecast types), the checks
// setConfig makes on it, with the messages users see, and the readers that give every dataset option one meaning.
//
// Values come from YAML or the UI editor, so the types describe what a card expects, not what it is guaranteed:
// checkDatasets checks what setConfig has always checked, and the readers stay defensive where a value of the wrong
// type would otherwise throw.

import type { Expression } from './expression.ts';
import { isRecord, ownValue } from './objects.ts';
import {
  type CalendarDuration, calendarDuration, calendarOffset, DAY, type Duration, HOUR, isNoDuration, MINUTE, WEEK,
} from './time.ts';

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

/** A card's `data:`: datasets by key. */
export type DatasetsConfig = Readonly<Record<string, DatasetConfig>>;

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
export function checkDatasets(datasets: DatasetsConfig | undefined): void {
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
export function datasetOrder(datasets: DatasetsConfig | undefined): string[] {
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

const hasDataset = (datasets: DatasetsConfig | undefined, key: unknown): boolean => typeof key === 'string' && Boolean(datasets) && Object.hasOwn(datasets ?? {}, key);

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
export function rowStep(datasets: DatasetsConfig | undefined, key: string, path: ReadonlySet<string> = new Set()): CalendarDuration | null {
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
export function listEntities(datasets: DatasetsConfig | undefined): string[] {
  const all = Object.values(datasets || {}).flatMap((d) => (d?.list !== undefined ? entitiesOf(d.list).list : []));
  return [...new Set(all)];
}

/**
 * What history datasets without an offset read of each entity: its state (null) and attributes by name. These are
 * the entities whose new states a live update appends to the recorded history (with an offset, a dataset's data
 * ends before now).
 */
export function liveHistory(datasets: DatasetsConfig | undefined): Map<string, Set<string | null>> {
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
export function stateEntities(datasets: DatasetsConfig | undefined): string[] {
  const all = Object.values(datasets || {}).flatMap((d) => (d?.state !== undefined ? entitiesOf(d.state).list : []));
  return [...new Set(all)];
}

/**
 * The options of every dataset that hold expressions (`transform`, `filter`, `fields`), for statesRead: the card
 * redraws when an entity they read by name changes.
 */
export function datasetExpressions(datasets: DatasetsConfig | undefined): unknown[] {
  const out: unknown[] = [];
  for (const d of Object.values(datasets || {})) {
    if (isRecord(d)) for (const option of ['transform', 'filter', 'fields'] as const) out.push(d[option]);
  }
  return out;
}

/** One forecast subscription: an entity and a forecast type. */
export interface ForecastKey {
  entity: string;
  type: ForecastType;
}

/** The forecasts `forecast:` datasets need, each once. */
export function forecastKeys(datasets: DatasetsConfig | undefined): ForecastKey[] {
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

/**
 * True when the dataset `key` comes from Home Assistant over the window (history, statistics, a list, a
 * forecast, current states, or a dataset derived from one), so category axes over its derived fields cover the
 * whole window.
 */
export function isFetchedDataset(datasets: DatasetsConfig | undefined, key: string | null, path: ReadonlySet<string> = new Set()): boolean {
  if (key === null || path.has(key)) return false;
  const dataset: DatasetConfig | undefined = ownValue(datasets, key);
  const kind = dataset ? sourceOf(dataset) : null;
  if (kind !== 'from') return kind !== null && kind !== 'rows';
  return fromKeys(dataset).some((k) => isFetchedDataset(datasets, k, new Set([...path, key])));
}
