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
//     avg:    {from: temp, pipeline: [{rollingWindow: {size: 24h, outputs: {…}}}]}   # derived from `temp`
//
// Two steps, so the card can rebuild without querying: fetchRecorded asks the recorder (datasets with the same
// `offset` share one history query; statistics per dataset; all in parallel), buildDatasets turns its answers and
// what is known now (list attributes, the latest forecasts) into rows. The window end may lie in the future
// (`span: {end: day}`): recorded data stops at now and the rest of the axis stays empty, lists and forecasts fill it.
// Order per dataset: transform, then resample, then filter, then pipeline; a derived dataset (`from:`) starts from
// the final rows of its base and has only filter and pipeline.

import {
  attributesOf, type DatasetConfig, datasetOrder, type EntitySource, entitiesOf, type ForecastType, forecastType,
  historyAttribute, intervalStates, resampleOptions, sourceOf, transformOf,
} from '../domain/config.ts';
import { compileRowFilter, compileValueTransform, type TransformRow } from '../domain/expression.ts';
import { intervalsOf } from '../domain/intervals.ts';
import { attributeItems, compileFields, type FieldsConfig, type Item, itemRows } from '../domain/lists.ts';
import { isRecord, ownValue } from '../domain/objects.ts';
import { resample } from '../domain/resample.ts';
import { type DateLabels, type Datasets, numberOrNull, type Row, sharedDates, valueRows, wideRows } from '../domain/rows.ts';
import { holdLastState, numericPoints, type Point, statesFrom, type TimedState } from '../domain/states.ts';
import { addDuration, type ChartWindow, parseDuration, parseOffset } from '../domain/time.ts';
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
}

export interface LoadDatasetsDeps extends BuildDeps {
  source: HistorySource;
}

type HistoryAnswer = Readonly<Record<string, readonly RecordedState[]>>;
type StatisticsAnswer = Readonly<Record<string, readonly StatisticPoint[]>>;

/** What the recorder answered for a window: history per offset, statistics per dataset. */
export interface Recorded {
  readonly window: ChartWindow;
  readonly histories: ReadonlyMap<number, HistoryAnswer>;
  readonly statistics: ReadonlyMap<string, StatisticsAnswer>;
}

/** Where a dataset's data lies on the chart's time axis, and in recorded time. */
interface DatasetWindow {
  /** Recorded time = axis time + offset (`offset: -1d`: yesterday's data over today's axis). */
  offset: number;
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
function datasetWindow(dataset: DatasetConfig, { start, end, now }: ChartWindow): DatasetWindow {
  const offset = parseOffset(dataset.offset);
  const kind = sourceOf(dataset);
  const recordedEnd = kind === 'list' || kind === 'forecast' ? end + offset : Math.min(end + offset, now);
  // A dataset `span` is the last part of the data: it ends where the data ends (now, or the window end).
  const span = dataset.span ? parseDuration(dataset.span, null) : null;
  return {
    offset,
    start: span ? Math.max(start, addDuration(recordedEnd - offset, -span)) : start,
    end: recordedEnd - offset,
    recordedEnd,
    live: now <= end + offset,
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
 * Rows of every dataset: from the recorder's answers, the entities' attributes and the latest forecasts, in
 * dependency order (`from:`), each with its filter and pipeline. Keys follow the config.
 */
export function buildDatasets(datasets: DatasetsConfig, recorded: Recorded, deps: BuildDeps): Datasets {
  const planned = new Map(plan(datasets, recorded.window).map((p) => [p.key, p]));
  const dateOf = sharedDates();
  const built = new Map<string, readonly Row[]>();
  for (const key of datasetOrder(datasets)) {
    const p = planned.get(key);
    if (!p) continue;
    const rows = filtered(sourceRows(p, recorded, deps, dateOf, built), p.dataset);
    built.set(key, runPipeline(rows, p.dataset.pipeline, { datasets, key, runner: deps.transforms, dateOf, labels: deps.labels }));
  }
  const out: Datasets = {};
  for (const key of planned.keys()) out[key] = built.get(key) ?? [];
  return out;
}

/** Fetches and builds every dataset of `datasets` for `window`. */
export async function loadDatasets(datasets: DatasetsConfig, window: ChartWindow, deps: LoadDatasetsDeps): Promise<Datasets> {
  return buildDatasets(datasets, await fetchRecorded(datasets, window, deps.source), deps);
}

function sourceRows(
  p: Planned,
  recorded: Recorded,
  deps: BuildDeps,
  dateOf: (t: number) => Date,
  built: ReadonlyMap<string, readonly Row[]>,
): readonly Row[] {
  const d = p.dataset;
  switch (sourceOf(d)) {
    case 'rows': return (d.rows ?? []).map((r) => ({ ...r }));
    case 'history': return d.history ? historyRows(p, d.history, recorded.histories.get(p.window.offset) ?? {}, deps, dateOf) : [];
    case 'statistics': return d.statistics ? statisticsRows(p, d.statistics, recorded.statistics.get(p.key), deps, dateOf) : [];
    case 'list': return listRows(p, deps, dateOf);
    case 'forecast': return forecastRows(p, deps, dateOf);
    case 'from': return built.get(String(d.from)) ?? [];
    case null: return [];
  }
}

// One history query per offset, covering every dataset with that offset (from the earliest dataset start).
// Every source call starts before the first await, so all queries run in parallel.
async function queryHistory(planned: readonly Planned[], source: HistorySource): Promise<Map<number, HistoryAnswer>> {
  const groups = new Map<number, { window: DatasetWindow; history: EntitySource; attribute?: string }[]>();
  for (const { dataset, window } of planned) {
    const { history } = dataset;
    if (history && dataset.from === undefined) groups.set(window.offset, [...(groups.get(window.offset) ?? []), { window, history, attribute: historyAttribute(dataset) }]);
  }
  const answers = await Promise.all([...groups].map(async ([offset, group]): Promise<[number, HistoryAnswer]> => {
    const entities = [...new Set(group.flatMap((d) => entitiesOf(d.history).list))];
    const start = Math.min(...group.map((d) => d.window.start)) + offset;
    const end = Math.max(...group.map((d) => d.window.recordedEnd));
    if (!entities.length || end <= start) return [offset, {}];
    const attributes = group.some((d) => d.attribute);
    return [offset, await source.history({ entities, start, end, attributes })];
  }));
  return new Map(answers);
}

// Statistics per dataset (rows or history win when a dataset has them too), skipped when its window is empty.
async function queryStatistics(planned: readonly Planned[], source: HistorySource): Promise<Map<string, StatisticsAnswer>> {
  const answers = await Promise.all(planned.map(async ({ key, dataset: d, window: w }): Promise<[string, StatisticsAnswer] | null> => {
    if (!d.statistics || sourceOf(d) !== 'statistics' || w.end <= w.start) return null;
    return [key, await source.statistics({
      ids: entitiesOf(d.statistics).list,
      start: w.start + w.offset,
      end: w.end + w.offset,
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
function transforms(dataset: DatasetConfig): (column?: string) => Transform | null {
  const compiled = new Map<string | undefined, Transform | null>();
  return (column) => {
    let transform = compiled.get(column);
    if (transform === undefined) {
      const text = transformOf(dataset, column);
      transform = text == null ? null : compileValueTransform(text);
      compiled.set(column, transform);
    }
    return transform;
  };
}

function historyRows(
  { dataset, window: w }: Planned,
  source: EntitySource,
  history: HistoryAnswer,
  deps: BuildDeps,
  dateOf: (t: number) => Date,
): readonly Row[] {
  const { list, columns } = entitiesOf(source);
  const series = seriesNamer(dataset, deps.entities);
  const attribute = historyAttribute(dataset);
  // States on the axis (recorded time − offset) from the dataset start: the state, or the attribute's value.
  const states = (entity: string): TimedState[] => statesFrom(
    (ownValue(history, entity) ?? []).map((r) => ({ t: r.time - w.offset, s: attribute ? ownValue(r.attributes, attribute) : r.state })),
    w.start,
  );

  if (dataset.as === 'intervals') {
    const matching = intervalStates(dataset.when);
    return list.flatMap((entity) => intervalsOf(states(entity), matching, w.end).map((i) => ({ ...i, entity, series: series(entity) })));
  }

  const transformFor = transforms(dataset);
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

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function statisticsRows(
  { dataset, window: w }: Planned,
  ids: EntitySource,
  answer: StatisticsAnswer | undefined,
  deps: BuildDeps,
  dateOf: (t: number) => Date,
): readonly Row[] {
  const { list, columns } = entitiesOf(ids);
  if (!answer) return [];
  const series = seriesNamer(dataset, deps.entities);
  const transformFor = transforms(dataset);
  // Periods on the axis with a finite value; null from `transform` drops the period.
  const points = (entity: string, column?: string): Point[] => {
    const transform = transformFor(column);
    const out: Point[] = [];
    for (const p of ownValue(answer, entity) ?? []) {
      const t = p.start - w.offset;
      if (!Number.isFinite(t) || !isFiniteNumber(p.value)) continue;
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
function valueTransform(dataset: DatasetConfig): Transform | null {
  const text = transformOf(dataset);
  return text == null ? null : compileValueTransform(text);
}

// Rows of a list in the entities' attributes now (`attribute:` one or several, concatenated in order).
function listRows({ dataset, window: w }: Planned, deps: BuildDeps, dateOf: (t: number) => Date): Row[] {
  const fields = compileFields(dataset.fields);
  const attributes = attributesOf(dataset);
  return itemSourceRows(dataset, w, deps, dateOf, fields, (entity) => attributes.flatMap((a) => attributeItems(deps.entities.attribute(entity, a))));
}

// The forecast's own `datetime` is `t`, unless `fields:` maps `t` otherwise.
const FORECAST_FIELDS: FieldsConfig = { t: 'datetime' };

// Rows of the latest forecast of each entity (none until the first one arrives).
function forecastRows({ dataset, window: w }: Planned, deps: BuildDeps, dateOf: (t: number) => Date): Row[] {
  const type = forecastType(dataset);
  const fields = compileFields(dataset.fields, FORECAST_FIELDS);
  return itemSourceRows(dataset, w, deps, dateOf, fields, (entity) => (deps.forecasts?.(entity, type) ?? []).filter(isRecord));
}

function itemSourceRows(
  dataset: DatasetConfig,
  w: DatasetWindow,
  deps: BuildDeps,
  dateOf: (t: number) => Date,
  fields: ReturnType<typeof compileFields>,
  itemsOf: (entity: string) => readonly Item[],
): Row[] {
  const source = dataset.list ?? dataset.forecast;
  if (source === undefined) return [];
  const series = seriesNamer(dataset, deps.entities);
  const transform = valueTransform(dataset);
  return entitiesOf(source).list.flatMap((entity) => itemRows(itemsOf(entity), {
    fields,
    bounds: { start: w.start, end: w.end, offset: w.offset },
    entity,
    series: series(entity),
    transform: transform && ((v) => transform(v, { entity })),
    dateOf,
    labels: deps.labels,
  }));
}

// `filter`: an expression over the row (`d`, and `v` for rows with a value); false drops the row.
function filtered(rows: readonly Row[], dataset: DatasetConfig): readonly Row[] {
  if (!dataset.filter) return rows;
  const keep = compileRowFilter(dataset.filter);
  return rows.filter((d) => keep(d, d['v']));
}
