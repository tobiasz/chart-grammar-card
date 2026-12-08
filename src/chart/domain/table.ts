// The grid behind the card's table view and the numbers of its description: the values of every series merged into
// rows by key (a time, a number or a category), without formatting. adapters/tanstack/accessible.ts says what the
// series are (the marks' rows, as the tooltip shows them) and writes the grid as text.

/** A row key: a time in ms, a number, or a category. */
export type TableKey = number | string;

/** One value of a series: its row, the end of the row's range (histogram bins), its pivot column (heatmap cells). */
export interface SeriesEntry {
  key: TableKey;
  end?: TableKey | undefined;
  column?: TableKey | undefined;
  /** The time of the entry's row (ms), if it has one: category rows are ordered by it. */
  at?: number | undefined;
  /** The value; null is a gap. */
  value: unknown;
}

export interface GridSeries {
  entries: readonly SeriesEntry[];
  /**
   * A state holds until it changes: rows of other series between this series' rows get its last value (from its
   * first row up to its last, or up to now), as the grouped tooltip fills them in.
   */
  fill: boolean;
}

/** A column of the grid: a series, and its pivot value when the series has several columns. */
export interface GridColumn {
  series: number;
  column: TableKey | undefined;
}

export interface GridRow {
  key: TableKey;
  end: TableKey | undefined;
  /** One per column: the value, null for a gap, undefined for none. */
  cells: unknown[];
}

export interface TableGrid {
  columns: GridColumn[];
  /** The last `cap` rows. */
  rows: GridRow[];
  /** Rows before the cap. */
  total: number;
}

const numeric = (k: TableKey): k is number => typeof k === 'number';

/**
 * The rows of every key of every series: ascending when all keys are numbers (times included), categories by the
 * earliest time of their rows when all have one (months, days: as on their axis, whichever series brought them
 * first), else in first-seen order; one column per series (and pivot value), in first-seen order. When two
 * entries share a row and column, the later one counts. Only the last `cap` rows are kept.
 */
export function tableGrid(series: readonly GridSeries[], { cap, now }: { cap: number; now: number }): TableGrid {
  const columns: GridColumn[] = [];
  const columnIndex = new Map<string, number>();
  const keys: TableKey[] = [];
  const ends = new Map<TableKey, TableKey | undefined>();
  const times = new Map<TableKey, number>();
  const columnOf = (s: number, column: TableKey | undefined): number => {
    const k = `${s}\u0000${typeof column}\u0000${String(column ?? '')}`;
    let i = columnIndex.get(k);
    if (i === undefined) {
      i = columns.length;
      columnIndex.set(k, i);
      columns.push({ series: s, column });
    }
    return i;
  };
  series.forEach((s, i) => {
    for (const e of s.entries) {
      columnOf(i, e.column);
      if (!ends.has(e.key)) {
        keys.push(e.key);
        ends.set(e.key, e.end);
      }
      if (e.at !== undefined && Number.isFinite(e.at)) times.set(e.key, Math.min(e.at, times.get(e.key) ?? Infinity));
    }
  });
  let ordered = keys;
  if (keys.every(numeric)) ordered = [...keys].sort((a, b) => a - b);
  else if (keys.every((k) => times.has(k))) ordered = [...keys].sort((a, b) => (times.get(a) ?? 0) - (times.get(b) ?? 0));
  const cells = new Map<TableKey, unknown[]>(ordered.map((k) => [k, columns.map(() => undefined)]));
  series.forEach((s, i) => {
    for (const e of s.entries) {
      const row = cells.get(e.key);
      if (row) row[columnOf(i, e.column)] = e.value;
    }
  });
  if (keys.every(numeric)) fillSteps(series, columns, ordered as number[], cells, now);
  const kept = ordered.slice(Math.max(0, ordered.length - Math.max(0, cap)));
  return {
    columns,
    rows: kept.map((key) => ({ key, end: ends.get(key), cells: cells.get(key) ?? [] })),
    total: ordered.length,
  };
}

// Step-wise values in the columns of `fill` series: after the series' first row, up to its last row or now.
function fillSteps(
  series: readonly GridSeries[],
  columns: readonly GridColumn[],
  keys: readonly number[],
  cells: ReadonlyMap<TableKey, unknown[]>,
  now: number,
): void {
  columns.forEach((column, c) => {
    const s = series[column.series];
    if (!s?.fill) return;
    const own = s.entries.filter((e) => e.column === column.column).map((e) => Number(e.key));
    if (!own.length) return;
    const first = Math.min(...own);
    const last = Math.max(...own);
    let carry: unknown;
    for (const k of keys) {
      const row = cells.get(k);
      if (!row) continue;
      if (row[c] !== undefined) carry = row[c];
      else if (k > first && (k <= last || k <= now)) row[c] = carry;
    }
  });
}

/** The extent of a series' numbers and its value at `now` (the last at or before it; null without `now`). */
export interface SeriesSummary {
  min: number;
  max: number;
  current: number | null;
}

/**
 * min and max of the finite numbers of `entries` (null without any). With `now` (keys in ms), `current` is the value
 * of the last entry at or before it, when that is a number (a gap now is no current value).
 */
export function seriesSummary(entries: readonly SeriesEntry[], now: number | null): SeriesSummary | null {
  let min = Infinity;
  let max = -Infinity;
  let latest: SeriesEntry | undefined;
  for (const e of entries) {
    if (now !== null && numeric(e.key) && e.key <= now && (!latest || e.key >= Number(latest.key))) latest = e;
    const v = e.value;
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  if (!(min <= max)) return null;
  const v = latest?.value;
  return { min, max, current: typeof v === 'number' && Number.isFinite(v) ? v : null };
}
