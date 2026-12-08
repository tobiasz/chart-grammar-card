// Use case: the card's `data:` config and the chart window → rows per dataset.
//
//   data:
//     temp:   {history: sensor.x, resample: 15min, transform: "v / 1000", attribute: temperature}
//     rooms:  {history: [sensor.a, sensor.b], names: {sensor.a: Living room}}   # long rows with a `series` field
//     power:  {history: {pv: sensor.pv, house: sensor.house}, resample: 30min}  # wide rows {t, pv, house}
//     on:     {history: humidifier.x, as: intervals, when: "on"}                # intervals {start, end, state}
//     energy: {statistics: sensor.x, period: hour, stat: mean}                  # long-term statistics
//     fixed:  {rows: [{y: 24}]}                                                 # literal rows
//     price:  {list: sensor.price, attribute: [raw_today, raw_tomorrow], fields: {t: start, v: value}}
//     sky:    {forecast: weather.home, type: hourly}                            # {t, temperature, condition, …}
//     now:    {state: sensor.forecast_month}                                   # {t: now, v, state, attributes…}
//     avg:    {from: temp, pipeline: [{rollingWindow: {size: 24h, outputs: {…}}}]}   # derived from `temp`
//     both:   {from: [today, yesterday]}                                              # rows of both, with `dataset`
//
// Two steps, so the card can rebuild without querying: fetchRecorded asks the recorder (datasets with the same
// `offset` share one history query; statistics per dataset; all in parallel), buildDatasets turns its answers and
// what is known now (list attributes, current states, the latest forecasts) into rows. The window end may lie in the future
// (`span: {end: day}`): recorded data stops at now and the rest of the axis stays empty, lists and forecasts fill it.
// Order per dataset: transform, then resample, then filter, then pipeline; a derived dataset (`from:`) starts from
// the final rows of its base and has only filter and pipeline.

import {
  attributesOf, type DatasetConfig, datasetOrder, entitiesOf, type EntitySource, type ForecastType, forecastType,
  fromKeys, historyAttribute, intervalStates, liveHistory, periodStep, resampleOptions, sourceOf, transformOf,
} from '../domain/datasets.ts';
import { compileRowFilter, compileValueTransform, type ExpressionScope, type TransformRow } from '../domain/expression.ts';
import { intervalsOf } from '../domain/intervals.ts';
import { attributeItems, compileFields, type FieldsConfig, type Item, itemRows } from '../domain/lists.ts';
import { dictionary, hasOwn, isRecord, ownValue, setOwn } from '../domain/objects.ts';
import { resample } from '../domain/resample.ts';
import { combineRows, type DateLabels, type Datasets, numberOrNull, type Row, sharedDates, valueRows, wideRows } from '../domain/rows.ts';
import { holdLastState, numericPoints, type Point, statesFrom, type TimedState } from '../domain/states.ts';
import {
  addCalendar, type CalendarDuration, calendarDuration, calendarOffset, type ChartWindow, durationKey, NO_DURATION,
} from '../domain/time.ts';
import { runPipeline } from './pipeline.ts';
import type { EntityInfo, ForecastItem, HistorySource, RecordedState, StatisticPoint, TransformRunner } from './ports.ts';

type DatasetsConfig = Readonly<Record<string, DatasetConfig>> | undefined;

/** The latest forecast of an entity and type; undefined until one has arrived. */
export type ForecastLookup = (entity: string, type: ForecastType) => readonly ForecastItem[] | undefined;

/** What building rows needs besides the recorder's answers. */
export interface BuildDeps {
  entities: EntityInfo;
  /** Labels of the derived `day` and `weekday` fields. */
  labels: DateLabels;
  transforms: TransformRunner;
  forecasts?: ForecastLookup;
  /** `hass` of dataset expressions (`transform`, `filter`, `fields`), as the card has it; opaque here. */
  hass?: unknown;
}

// What the steps of one build read: the deps, and the scope of dataset expressions (`hass`, the window as `range`).
type Deps = BuildDeps & { readonly scope: ExpressionScope };

export interface LoadDatasetsDeps extends BuildDeps {
  source: HistorySource;
}

type HistoryAnswer = Readonly<Record<string, readonly RecordedState[]>>;
type StatisticsAnswer = Readonly<Record<string, readonly StatisticPoint[]>>;

/** What the recorder answered for a window: history per offset (by durationKey), statistics per dataset. */
export interface Recorded {
  readonly window: ChartWindow;
  readonly histories: ReadonlyMap<string, HistoryAnswer>;
  readonly statistics: ReadonlyMap<string, StatisticsAnswer>;
}

/** Where a dataset's data lies on the chart's time axis, and in recorded time. */
interface DatasetWindow {
  /** Recorded time = axis time + offset, by the calendar (`offset: -1d`: yesterday's data over today's axis). */
  offset: CalendarDuration;
  toRecorded(t: number): number;
  toAxis(t: number): number;
  /** First instant on the axis: the window start, or later for a dataset `span`. */
  start: number;
  /** Last instant on the axis: the window end, or now when that comes first for recorded data. */
  end: number;
  /** The same end in recorded time. */
  recordedEnd: number;
  /** The data ends at now rather than at the window end, so the bucket containing now is the latest data. */
  live: boolean;
}

/** A dataset of the config with its window. */
interface Planned {
  key: string;
  dataset: DatasetConfig;
  window: DatasetWindow;
}

// Recorded data (history, statistics) ends at now; lists and forecasts reach into the future, to the window end.
// An offset moves by the calendar (a month back from 31 March is 28 February), so axis and recorded times are
// mapped, not subtracted.
function datasetWindow(dataset: DatasetConfig, { start, end, now }: ChartWindow): DatasetWindow {
  const offset = calendarOffset(dataset.offset);
  const toRecorded = (t: number): number => addCalendar(t, offset);
  const toAxis = (t: number): number => addCalendar(t, offset, -1);
  const kind = sourceOf(dataset);
  const shiftedEnd = toRecorded(end);
  const recordedEnd = kind === 'list' || kind === 'forecast' ? shiftedEnd : Math.min(shiftedEnd, now);
  const axisEnd = recordedEnd === shiftedEnd ? end : toAxis(recordedEnd);
  // A dataset `span` is the last part of the data: it ends where the data ends (now, or the window end).
  const span = dataset.span ? calendarDuration(dataset.span, null) : null;
  return {
    offset,
    toRecorded,
    toAxis,
    start: span ? Math.max(start, addCalendar(axisEnd, span, -1)) : start,
    end: axisEnd,
    recordedEnd,
    live: now <= shiftedEnd,
  };
}

function plan(datasets: DatasetsConfig, window: ChartWindow): Planned[] {
  return Object.entries(datasets || {}).map(([key, dataset]) => ({ key, dataset: dataset || {}, window: datasetWindow(dataset || {}, window) }));
}

/** Asks the recorder for what the datasets need in `window`: history and statistics, all in parallel. */
export async function fetchRecorded(datasets: DatasetsConfig, window: ChartWindow, source: HistorySource): Promise<Recorded> {
  const planned = plan(datasets, window);
  const [histories, statistics] = await Promise.all([queryHistory(planned, source), queryStatistics(planned, source)]);
  return { window, histories, statistics };
}

/**
 * Rows of every dataset: from the recorder's answers, the entities' attributes and states and the latest forecasts,
 * in dependency order (`from:`), each with its filter and pipeline. Keys follow the config.
 */
export function buildDatasets(datasets: DatasetsConfig, recorded: Recorded, deps: BuildDeps): Datasets {
  const planned = new Map(plan(datasets, recorded.window).map((p) => [p.key, p]));
  const dateOf = sharedDates();
  const built = new Map<string, readonly Row[]>();
  const scoped: Deps = { ...deps, scope: { hass: deps.hass, range: recorded.window } };
  for (const key of datasetOrder(datasets)) {
    const p = planned.get(key);
    if (!p) continue;
    const rows = filtered(sourceRows(p, recorded, scoped, dateOf, built), p.dataset, scoped.scope);
    built.set(key, runPipeline(rows, p.dataset.pipeline, { datasets, key, runner: deps.transforms, dateOf, labels: deps.labels }));
  }
  const out: Datasets = {};
  for (const key of planned.keys()) out[key] = built.get(key) ?? [];
  return out;
}

/** A new state of an entity that history datasets read, seen after the recorder answered (a live update). */
export interface LiveState {
  entity: string;
  state: RecordedState;
}

/**
 * The recorder's answers moved on to a later `window` of the same config, without a query: the new `states` of the
 * entities history datasets without an offset read are appended to their history (a state no newer than the last
 * one recorded, or with nothing a dataset reads changed, adds nothing), and states before the window start are
 * dropped, except the state at the start, so the kept history does not grow. Datasets with an offset and
 * statistics keep their answers (their data ends before now) until the next fetch; buildDatasets drops statistics
 * periods that ended before the window.
 */
export function advanceRecorded(datasets: DatasetsConfig, recorded: Recorded, window: ChartWindow, states: readonly LiveState[]): Recorded {
  const key = durationKey(NO_DURATION);
  const reads = liveHistory(datasets);
  const before = recorded.histories.get(key) ?? {};
  const added = new Map<string, RecordedState[]>();
  for (const { entity, state } of states) {
    const read = reads.get(entity);
    if (!read || !Number.isFinite(state.time)) continue;
    const own = added.get(entity) ?? [];
    const last = own.at(-1) ?? ownValue(before, entity)?.at(-1);
    if (last && (state.time <= last.time || !readChanged(last, state, read))) continue;
    own.push(state);
    added.set(entity, own);
  }
  const answer: Record<string, readonly RecordedState[]> = dictionary();
  for (const entity of new Set([...Object.keys(before), ...added.keys()])) {
    const kept = fromStart(ownValue(before, entity) ?? [], window.start);
    const more = added.get(entity);
    answer[entity] = more ? [...kept, ...more] : kept;
  }
  const histories = new Map(recorded.histories);
  if (reads.size || histories.has(key)) histories.set(key, answer);
  return { window, histories, statistics: recorded.statistics };
}

// True when the state, or an attribute a dataset reads (`read`: null for the state), differs from the last one.
function readChanged(last: RecordedState, next: RecordedState, read: ReadonlySet<string | null>): boolean {
  for (const name of read) {
    const a = name === null ? last.state : ownValue(last.attributes, name);
    const b = name === null ? next.state : ownValue(next.attributes, name);
    if (name === null ? String(a) !== String(b) : !sameValue(a, b)) return true;
  }
  return false;
}

// Attribute values compare by content: Home Assistant sends new objects with every state.
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

// The states from the one holding at `start` on (sorted by time); the list itself when it starts there.
function fromStart(list: readonly RecordedState[], start: number): readonly RecordedState[] {
  let first = 0;
  while (first + 1 < list.length && (list[first + 1]?.time ?? Number.POSITIVE_INFINITY) <= start) first += 1;
  return first ? list.slice(first) : list;
}

/** Fetches and builds every dataset of `datasets` for `window`. */
export async function loadDatasets(datasets: DatasetsConfig, window: ChartWindow, deps: LoadDatasetsDeps): Promise<Datasets> {
  return buildDatasets(datasets, await fetchRecorded(datasets, window, deps.source), deps);
}

function sourceRows(
  p: Planned,
  recorded: Recorded,
  deps: Deps,
  dateOf: (t: number) => Date,
  built: ReadonlyMap<string, readonly Row[]>,
): readonly Row[] {
  const d = p.dataset;
  switch (sourceOf(d)) {
    case 'rows': return (d.rows ?? []).map((r) => ({ ...r }));
    case 'history': return d.history ? historyRows(p, d.history, recorded.histories.get(durationKey(p.window.offset)) ?? {}, deps, dateOf) : [];
    case 'statistics': return d.statistics ? statisticsRows(p, d.statistics, recorded.statistics.get(p.key), deps, dateOf) : [];
    case 'list': return listRows(p, deps, dateOf);
    case 'forecast': return forecastRows(p, deps, dateOf);
    case 'state': return stateRows(p, deps, dateOf, recorded.window.now);
    case 'from': return derivedRows(d, built);
    case null: return [];
  }
}

// One history query per offset, covering every dataset with that offset (from the earliest dataset start).
// Every source call starts before the first await, so all queries run in parallel.
async function queryHistory(planned: readonly Planned[], source: HistorySource): Promise<Map<string, HistoryAnswer>> {
  const groups = new Map<string, { window: DatasetWindow; history: EntitySource; attribute?: string }[]>();
  for (const { dataset, window } of planned) {
    const { history } = dataset;
    const key = durationKey(window.offset);
    if (history && dataset.from === undefined) groups.set(key, [...(groups.get(key) ?? []), { window, history, attribute: historyAttribute(dataset) }]);
  }
  const answers = await Promise.all([...groups].map(async ([key, group]): Promise<[string, HistoryAnswer]> => {
    const entities = [...new Set(group.flatMap((d) => entitiesOf(d.history).list))];
    const first = group[0]?.window;
    const start = first ? first.toRecorded(Math.min(...group.map((d) => d.window.start))) : 0;
    const end = Math.max(...group.map((d) => d.window.recordedEnd));
    if (!entities.length || end <= start) return [key, {}];
    const attributes = group.some((d) => d.attribute);
    return [key, await source.history({ entities, start, end, attributes })];
  }));
  return new Map(answers);
}

// Statistics per dataset (rows or history win when a dataset has them too), skipped when its window is empty.
async function queryStatistics(planned: readonly Planned[], source: HistorySource): Promise<Map<string, StatisticsAnswer>> {
  const answers = await Promise.all(planned.map(async ({ key, dataset: d, window: w }): Promise<[string, StatisticsAnswer] | null> => {
    if (!d.statistics || sourceOf(d) !== 'statistics' || w.end <= w.start) return null;
    return [key, await source.statistics({
      ids: entitiesOf(d.statistics).list,
      start: w.toRecorded(w.start),
      end: w.recordedEnd,
      period: d.period || 'hour',
      stat: d.stat || 'mean',
    })];
  }));
  return new Map(answers.filter((a) => a !== null));
}

// Series names: `names:`, else the entity's friendly name, else its id.
function seriesNamer(dataset: DatasetConfig, entities: EntityInfo): (entity: string) => string {
  return (entity) => ownValue(dataset.names, entity) || entities.friendlyName(entity) || entity;
}

type Transform = (v: number, row: TransformRow) => unknown;

// The `transform` of a column (or of every value), compiled on first use.
function transforms(dataset: DatasetConfig, scope: ExpressionScope): (column?: string) => Transform | null {
  const compiled = new Map<string | undefined, Transform | null>();
  return (column) => {
    let transform = compiled.get(column);
    if (transform === undefined) {
      const text = transformOf(dataset, column);
      transform = text == null ? null : compileValueTransform(text, scope);
      compiled.set(column, transform);
    }
    return transform;
  };
}

function historyRows(
  { dataset, window: w }: Planned,
  source: EntitySource,
  history: HistoryAnswer,
  deps: Deps,
  dateOf: (t: number) => Date,
): readonly Row[] {
  const { list, columns } = entitiesOf(source);
  const series = seriesNamer(dataset, deps.entities);
  const attribute = historyAttribute(dataset);
  // States on the axis (recorded time moved back by the offset) from the dataset start: the state, or the
  // attribute's value. A calendar shift can reorder states (the hour a DST change repeats, the days a shorter month
  // lacks), so they are sorted again.
  const states = (entity: string): TimedState[] => statesFrom(
    byTime((ownValue(history, entity) ?? []).map((r) => ({ t: w.toAxis(r.time), s: attribute ? ownValue(r.attributes, attribute) : r.state }))),
    w.start,
  );

  if (dataset.as === 'intervals') {
    const matching = intervalStates(dataset.when);
    return list.flatMap((entity) => intervalsOf(states(entity), matching, w.end).map((i) => ({ ...i, entity, series: series(entity) })));
  }

  const transformFor = transforms(dataset, deps.scope);
  const numeric = (entity: string, column?: string): Point[] => {
    const transform = transformFor(column);
    const points = numericPoints(states(entity), transform ? (v) => transform(v, { entity }) : undefined);
    // Raw history: the last state holds until the data end (now, or the window end), like resample does.
    if (!dataset.resample) return holdLastState(points, w.end);
    const { step, func, fill } = resampleOptions(dataset.resample);
    return resample(points, step, func, { start: w.start, end: w.end, fill, live: w.live });
  };
  if (columns) {
    return wideRows(Object.entries(columns).map(([column, entity]) => [column, numeric(entity, column)]), true, dateOf, deps.labels);
  }
  return list.flatMap((entity) => valueRows(numeric(entity), entity, series(entity), dateOf, deps.labels));
}

// States in time order (the sort is stable: states at the same time keep their order).
function byTime(states: TimedState[]): TimedState[] {
  const sorted = states.every((p, i) => i === 0 || (states[i - 1]?.t ?? p.t) <= p.t);
  return sorted ? states : states.sort((x, y) => x.t - y.t);
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function statisticsRows(
  { dataset, window: w }: Planned,
  ids: EntitySource,
  answer: StatisticsAnswer | undefined,
  deps: Deps,
  dateOf: (t: number) => Date,
): readonly Row[] {
  const { list, columns } = entitiesOf(ids);
  if (!answer) return [];
  const series = seriesNamer(dataset, deps.entities);
  const transformFor = transforms(dataset, deps.scope);
  const step = periodStep(dataset.period);
  // Periods on the axis with a finite value; null from `transform` drops the period, and so does a period that
  // ended before the window (after a live update moved the window on).
  const points = (entity: string, column?: string): Point[] => {
    const transform = transformFor(column);
    const out: Point[] = [];
    for (const p of ownValue(answer, entity) ?? []) {
      const t = w.toAxis(p.start);
      if (!Number.isFinite(t) || !isFiniteNumber(p.value) || w.toAxis(addCalendar(p.start, step)) <= w.start) continue;
      const v = transform ? numberOrNull(transform(p.value, { entity })) : p.value;
      if (v !== null) out.push([t, v]);
    }
    return out;
  };
  // Statistics periods line up across entities; a missing period is missing data, not an unchanged state.
  if (columns) {
    return wideRows(Object.entries(columns).map(([column, entity]) => [column, points(entity, column)]), false, dateOf, deps.labels);
  }
  return list.flatMap((entity) => valueRows(points(entity), entity, series(entity), dateOf, deps.labels));
}

// The dataset `transform` of every value (a per-column map has none here), compiled.
function valueTransform(dataset: DatasetConfig, scope: ExpressionScope): Transform | null {
  const text = transformOf(dataset);
  return text == null ? null : compileValueTransform(text, scope);
}

// Rows of a list in the entities' attributes now (`attribute:` one or several, concatenated in order).
function listRows({ dataset, window: w }: Planned, deps: Deps, dateOf: (t: number) => Date): Row[] {
  const fields = compileFields(dataset.fields, {}, deps.scope);
  const attributes = attributesOf(dataset);
  return itemSourceRows(dataset, w, deps, dateOf, fields, (entity) => attributes.flatMap((a) => attributeItems(deps.entities.attribute(entity, a))));
}

// The forecast's own `datetime` is `t`, unless `fields:` maps `t` otherwise.
const FORECAST_FIELDS: FieldsConfig = { t: 'datetime' };

// Rows of the latest forecast of each entity (none until the first one arrives).
function forecastRows({ dataset, window: w }: Planned, deps: Deps, dateOf: (t: number) => Date): Row[] {
  const type = forecastType(dataset);
  const fields = compileFields(dataset.fields, FORECAST_FIELDS, deps.scope);
  return itemSourceRows(dataset, w, deps, dateOf, fields, (entity) => (deps.forecasts?.(entity, type) ?? []).filter(isRecord));
}

// The rows of the entities' current states: one per entity, at now (when a current state holds; a state that last
// changed days ago is still the state now), with the state as `v` (a number or a gap) and as `state` (as it is),
// `last_changed` and `last_updated` (Dates) and every attribute.
function stateRows({ dataset, window: w }: Planned, deps: Deps, dateOf: (t: number) => Date, now: number): Row[] {
  const fields = compileFields(dataset.fields, {}, deps.scope);
  return itemSourceRows(dataset, w, deps, dateOf, fields, (entity) => {
    const st = deps.entities.state(entity);
    if (!st) return [];
    const item: Record<string, unknown> = {};
    const time = (t: number): Date | null => (Number.isFinite(t) ? new Date(t) : null);
    const own: [string, unknown][] = [['t', now], ['v', st.state], ['state', st.state], ['last_changed', time(st.lastChanged)], ['last_updated', time(st.lastUpdated)]];
    for (const [key, v] of [...own, ...Object.entries(st.attributes)]) if (!hasOwn(item, key)) setOwn(item, key, v);
    return [item];
  });
}

function itemSourceRows(
  dataset: DatasetConfig,
  w: DatasetWindow,
  deps: Deps,
  dateOf: (t: number) => Date,
  fields: ReturnType<typeof compileFields>,
  itemsOf: (entity: string) => readonly Item[],
): Row[] {
  const source = dataset.list ?? dataset.forecast ?? dataset.state;
  if (source === undefined) return [];
  const series = seriesNamer(dataset, deps.entities);
  const transform = valueTransform(dataset, deps.scope);
  return entitiesOf(source).list.flatMap((entity) => itemRows(itemsOf(entity), {
    fields,
    // Lists and forecasts end before the window end; a current state is at now, where its data ends.
    bounds: { start: w.start, end: w.end, includeEnd: sourceOf(dataset) === 'state', toAxis: w.toAxis },
    entity,
    series: series(entity),
    transform: transform && ((v) => transform(v, { entity })),
    dateOf,
    labels: deps.labels,
  }));
}

// The rows a derived dataset starts from: those of the dataset `from:` names, or of several in order, each row with the
// `dataset` it came from (combineRows).
function derivedRows(dataset: DatasetConfig, built: ReadonlyMap<string, readonly Row[]>): readonly Row[] {
  if (typeof dataset.from === 'string') return built.get(dataset.from) ?? [];
  return combineRows(fromKeys(dataset).map((key) => ({ key, rows: built.get(key) ?? [] })));
}

// `filter`: an expression over the row (`d`, and `v` for rows with a value); false drops the row.
function filtered(rows: readonly Row[], dataset: DatasetConfig, scope: ExpressionScope): readonly Row[] {
  if (!dataset.filter) return rows;
  const keep = compileRowFilter(dataset.filter, scope);
  return rows.filter((d) => keep(d, d['v']));
}
