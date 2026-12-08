// Rows: what marks draw. History and statistics give value rows {t, v, entity, series} (long), wide rows
// {t, column…} (one column per entity) or interval rows {start, end, state}; rows with a time `t` also carry
// derived fields for category axes (hour, day, weekday, month, year, date).

import type { Point } from './states.ts';

/** Any row: literal rows from YAML are the user's own objects. */
export type Row = Readonly<Record<string, unknown>>;

/** Rows per dataset name. */
export type Datasets = Record<string, readonly Row[]>;

/** Localized labels for derived fields ("6.12", "sob.", "gru 2026"): the card's formatter. */
export interface DateLabels {
  day(d: Date): string;
  weekday(d: Date): string;
  /** The month and its year, short: "gru 2026", "Dec 2026". */
  month(d: Date): string;
}

// Row shapes are type aliases, not interfaces: only those are assignable to Row (an index signature).

/** Fields derived from `t`: local hour (0–23), localized day, weekday and month, the year, local midnight. */
export type TimeFields = {
  hour: number;
  day: string;
  weekday: string;
  month: string;
  year: number;
  date: Date;
};

export type ValueRow = TimeFields & {
  t: Date;
  v: number | null;
  entity: string;
  series: string;
};

export type WideRow = TimeFields & { t: Date } & Record<string, unknown>;

export type IntervalRow = {
  start: Date;
  end: Date;
  state: unknown;
  entity: string;
  series: string;
};

/** Finite number or null: null, undefined, '' and NaN are gaps (Number(null) would give 0). */
export function numberOrNull(x: unknown): number | null {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

/** The fields derived from a time. */
export function timeFields(d: Date, labels: DateLabels): TimeFields {
  return {
    hour: d.getHours(),
    day: labels.day(d),
    weekday: labels.weekday(d),
    month: labels.month(d),
    year: d.getFullYear(),
    date: new Date(d.getFullYear(), d.getMonth(), d.getDate()),
  };
}

/** `row` with the fields derived from its time `t`. */
export function withTimeFields<R extends { t: Date }>(row: R, labels: DateLabels): R & TimeFields {
  return { ...row, ...timeFields(row.t, labels) };
}

/** One Date object per instant, across all datasets: TanStack's grouped tooltip groups points by x value. */
export function sharedDates(): (t: number) => Date {
  const dates = new Map<number, Date>();
  return (t) => {
    let date = dates.get(t);
    if (!date) {
      date = new Date(t);
      dates.set(t, date);
    }
    return date;
  };
}

/** Long rows of one entity: a row per point. */
export function valueRows(
  points: readonly Point[],
  entity: string,
  series: string,
  dateOf: (t: number) => Date,
  labels: DateLabels,
): ValueRow[] {
  return points.map(([t, v]) => withTimeFields({ t: dateOf(t), v, entity, series }, labels));
}

const atOrBefore = (p: Point | undefined, t: number): boolean => p !== undefined && p[0] <= t;

/**
 * Wide rows {t, a, b} from points per column, one row per instant of any column. With `carry` every row holds the
 * last known value of each column (a state holds until it changes), so a line over one column does not break at
 * the other columns' times; without it a column has a value only at its own instants (statistics periods).
 */
export function wideRows(
  columns: readonly (readonly [column: string, points: readonly Point[]])[],
  carry: boolean,
  dateOf: (t: number) => Date,
  labels: DateLabels,
): WideRow[] {
  const times = [...new Set(columns.flatMap(([, points]) => points.map(([t]) => t)))].sort((a, b) => a - b);
  const next = columns.map(() => 0);
  return times.map((t) => {
    const row: Record<string, unknown> & { t: Date } = { t: dateOf(t) };
    columns.forEach(([column, points], c) => {
      let i = next[c] ?? 0;
      while (atOrBefore(points[i], t)) i += 1;
      next[c] = i;
      const last = points[i - 1];
      if (last && (carry || last[0] === t)) row[column] = last[1];
    });
    return withTimeFields(row, labels);
  });
}

/** The `series` of a row as text, or null when it has none. */
function seriesName(row: Row): string | null {
  const s = row['series'];
  return s != null && s !== '' ? String(s) : null;
}

/**
 * The rows of several datasets as one (`from: [a, b]`), in order, each with the `dataset` it came from. A series
 * that two of them share (the same entity, once with `offset: -1d`) gets the dataset appended ("Energy · yesterday"),
 * so the two stay apart, as their lines do when each dataset has its own mark. The rows are copies: the datasets
 * keep theirs.
 */
export function combineRows(parts: readonly { key: string; rows: readonly Row[] }[]): Row[] {
  const owners = new Map<string, Set<string>>();
  for (const { key, rows } of parts) {
    for (const row of rows) {
      const s = seriesName(row);
      if (s === null) continue;
      const set = owners.get(s) ?? new Set<string>();
      set.add(key);
      owners.set(s, set);
    }
  }
  return parts.flatMap(({ key, rows }) => rows.map((row): Row => {
    const s = seriesName(row);
    const shared = s !== null && (owners.get(s)?.size ?? 0) > 1;
    return { ...row, dataset: key, ...(shared ? { series: `${s} · ${key}` } : {}) };
  }));
}
