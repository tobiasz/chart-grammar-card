// Use case: the card's `data:` config and the chart window → rows per dataset.
//
//   data:
//     temp:   {history: sensor.x, resample: 15min, transform: "v / 1000", attribute: temperature}
//     rooms:  {history: [sensor.a, sensor.b], names: {sensor.a: Living room}}   # long rows with a `series` field
//     power:  {history: {pv: sensor.pv, house: sensor.house}, resample: 30min}  # wide rows {t, pv, house}
//     on:     {history: humidifier.x, as: intervals, when: "on"}                # intervals {start, end, state}
//     energy: {statistics: sensor.x, period: hour, stat: mean}                  # long-term statistics
//     fixed:  {rows: [{y: 24}]}                                                 # literal rows
//
// Datasets with the same `offset` share one history query; statistics are queried per dataset, all in parallel.
// The window end may lie in the future (`span: {end: day}`): data stops at now and the rest of the axis stays
// empty. Order per dataset: transform, then resample, then filter (once every dataset is built).

import { type DatasetConfig, type EntitySource, entitiesOf, historyAttribute, intervalStates, resampleOptions, transformOf } from '../domain/config.ts';
import { compileRowFilter, compileValueTransform, type TransformRow } from '../domain/expression.ts';
import { intervalsOf } from '../domain/intervals.ts';
import { ownValue } from '../domain/objects.ts';
import { resample } from '../domain/resample.ts';
import { type DateLabels, type Datasets, numberOrNull, type Row, sharedDates, valueRows, wideRows } from '../domain/rows.ts';
import { holdLastState, numericPoints, type Point, statesFrom, type TimedState } from '../domain/states.ts';
import { addDuration, type ChartWindow, parseDuration, parseOffset } from '../domain/time.ts';
import type { EntityInfo, HistorySource, RecordedState, StatisticPoint } from './ports.ts';

export interface LoadDatasetsDeps {
  source: HistorySource;
  entities: EntityInfo;
  /** Labels of the derived `day` and `weekday` fields. */
  labels: DateLabels;
}

type HistoryAnswer = Readonly<Record<string, readonly RecordedState[]>>;
type StatisticsAnswer = Readonly<Record<string, readonly StatisticPoint[]>>;

/** Where a dataset's data lies on the chart's time axis, and in recorded time. */
interface DatasetWindow {
  /** Recorded time = axis time + offset (`offset: -1d`: yesterday's data over today's axis). */
  offset: number;
  /** First instant on the axis: the window start, or later for a dataset `span`. */
  start: number;
  /** Last instant on the axis: the window end, or now when that comes first. */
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

function datasetWindow(dataset: DatasetConfig, { start, end, now }: ChartWindow): DatasetWindow {
  const offset = parseOffset(dataset.offset);
  const recordedEnd = Math.min(end + offset, now);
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

/** Fetches and builds every dataset of `datasets` for `window`. */
export async function loadDatasets(
  datasets: Readonly<Record<string, DatasetConfig>> | undefined,
  window: ChartWindow,
  deps: LoadDatasetsDeps,
): Promise<Datasets> {
  const planned: Planned[] = Object.entries(datasets || {})
    .map(([key, dataset]) => ({ key, dataset, window: datasetWindow(dataset, window) }));
  const [histories, statistics] = await Promise.all([queryHistory(planned, deps.source), queryStatistics(planned, deps.source)]);
  const dateOf = sharedDates();
  const out: Datasets = {};
  for (const p of planned) {
    const { rows, history, statistics: ids } = p.dataset;
    if (rows) out[p.key] = rows.map((r) => ({ ...r }));
    else if (history) out[p.key] = historyRows(p, history, histories.get(p.window.offset) ?? {}, deps, dateOf);
    else if (ids) out[p.key] = statisticsRows(p, ids, statistics.get(p.key), deps, dateOf);
    else out[p.key] = [];
  }
  for (const p of planned) out[p.key] = filtered(out[p.key] ?? [], p.dataset);
  return out;
}

// One history query per offset, covering every dataset with that offset (from the earliest dataset start).
// Every source call starts before the first await, so all queries run in parallel.
async function queryHistory(planned: readonly Planned[], source: HistorySource): Promise<Map<number, HistoryAnswer>> {
  const groups = new Map<number, { window: DatasetWindow; history: EntitySource; attribute?: string }[]>();
  for (const { dataset, window } of planned) {
    const { history } = dataset;
    if (history) groups.set(window.offset, [...(groups.get(window.offset) ?? []), { window, history, attribute: historyAttribute(dataset) }]);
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
    if (!d.statistics || d.rows || d.history || w.end <= w.start) return null;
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
  deps: LoadDatasetsDeps,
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
  deps: LoadDatasetsDeps,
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

// `filter`: an expression over the row (`d`, and `v` for rows with a value); false drops the row.
function filtered(rows: readonly Row[], dataset: DatasetConfig): readonly Row[] {
  if (!dataset.filter) return rows;
  const keep = compileRowFilter(dataset.filter);
  return rows.filter((d) => keep(d, d['v']));
}
