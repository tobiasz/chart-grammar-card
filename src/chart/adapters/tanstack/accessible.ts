// The chart's text alternatives, from its series (data-series.ts): the accessible description ("Last 24 hours.
// humidity: 38 to 50 %, now 47 %.") and the model of the table view (caption, headers, rows as text), in the user's
// language and number format. The window in words comes from the domain (windowWords), the grid from tableGrid.

import { seriesSummary, type TableKey, tableGrid } from '../../domain/table.ts';
import { startOfPeriod, windowWords } from '../../../core/domain/time.ts';
import { durationText, type Texts } from '../texts.ts';
import { type CardContext, formatOf } from './context.ts';
import type { DataSeries } from './data-series.ts';

/** At most this many series are described one by one; "and N more" after them. */
export const DESCRIBED_SERIES = 5;
/** The table view shows the latest this many rows. */
export const TABLE_ROWS = 500;

/** The table view as text: what ui/table-view.ts draws. */
export interface TableModel {
  /** The card name and the window (and a heatmap's series), and the cap when rows are left out. */
  caption: string;
  /** Column headers, the header of the row headers first. */
  columns: string[];
  /** Each row: its header (the time, category or range) and one text per value column ('' for none). */
  rows: { header: string; cells: string[] }[];
  /** Rows before the cap. */
  total: number;
}

/** The chart window in words: "Last 24 hours", "Today and tomorrow", "From 1.12 to 31.12". */
export function windowText(ctx: CardContext, texts: Texts): string {
  const w = windowWords(ctx.config, ctx.range);
  switch (w.kind) {
    case 'last': return texts.last(durationText(ctx.fmt.language, w.amount, w.unit), w.amount, w.unit);
    case 'today': return texts.today;
    case 'yesterday': return texts.yesterday;
    case 'today-tomorrow': return texts.todayTomorrow;
    case 'yesterday-today': return texts.yesterdayToday;
    case 'this-week': return texts.thisWeek;
    case 'last-week': return texts.lastWeek;
    case 'this-month': return texts.thisMonth;
    case 'last-month': return texts.lastMonth;
    case 'this-year': return texts.thisYear;
    case 'last-year': return texts.lastYear;
    case 'range':
      // Whole days: the last day is the one before the (exclusive) end.
      if (w.days) return texts.range(ctx.fmt.day(new Date(w.start)), ctx.fmt.day(new Date(w.end - 1)));
      return texts.range(ctx.fmt.dateTime(new Date(w.start)), ctx.fmt.dateTime(new Date(w.end)));
  }
}

const unitSuffix = (ctx: CardContext, unit: string | undefined): string => (unit ? `${ctx.fmt.unitSpace(unit)}${unit}` : '');

/**
 * The description: the window, then per series its name, the lowest and highest value with the unit and, for
 * series over time whose window holds now (and not shifted by an `offset`), the value now.
 */
export function describeChart(ctx: CardContext, series: readonly DataSeries[], texts: Texts): string {
  const { start, end, now } = ctx.range;
  const parts = series.slice(0, DESCRIBED_SERIES).map((s) => {
    const atNow = s.keys === 'time' && !s.shifted && now >= start && now <= end ? now : null;
    const summary = seriesSummary(s.entries, atNow);
    if (!summary) return texts.single(s.label, texts.noData);
    const unit = unitSuffix(ctx, s.unit);
    const extent = summary.min === summary.max
      ? texts.single(s.label, `${s.format(summary.min)}${unit}`)
      : texts.extent(s.label, s.format(summary.min), s.format(summary.max), unit);
    return summary.current === null ? extent : `${extent}, ${texts.now(`${s.format(summary.current)}${unit}`)}`;
  });
  if (series.length > DESCRIBED_SERIES) parts.push(texts.more(ctx.fmt.number(series.length - DESCRIBED_SERIES, 0)));
  return [windowText(ctx, texts), ...parts].map((p) => `${p}.`).join(' ');
}

const isMidnight = (t: number): boolean => startOfPeriod('day', t) === t;
const isMonthStart = (t: number): boolean => startOfPeriod('month', t) === t;

// The header of the row headers: the axis label, else what the keys are.
function keyHeader(ctx: CardContext, s: DataSeries | undefined, keys: readonly TableKey[], texts: Texts): string {
  if (!s) return texts.value;
  const label = ctx.config.scales?.[s.keyAxis];
  if (label && typeof label === 'object' && typeof label.label === 'string' && label.label) return label.label;
  if (s.range) return texts.binRange;
  if (s.keys === 'time') return keys.every((k) => typeof k === 'number' && isMidnight(k)) ? texts.date : texts.time;
  const words: Readonly<Record<string, string>> = {
    hour: texts.hour, day: texts.day, weekday: texts.weekday, month: texts.month, year: texts.year, date: texts.date,
  };
  return (s.keyField && Object.hasOwn(words, s.keyField) ? words[s.keyField] : s.keyField) || texts.value;
}

// Text of a key on an axis: the axis format, a local time of day for hours, else the number or category.
function keyText(ctx: CardContext, axis: 'x' | 'y', field: string | null): (k: TableKey) => string {
  const scale = ctx.config.scales?.[axis];
  const format = formatOf(ctx, scale && typeof scale === 'object' ? scale.format : undefined, null);
  if (format) return format;
  if (field === 'hour') return (k) => (typeof k === 'number' ? ctx.fmt.time(new Date(2000, 0, 1, k)) : String(k));
  return (k) => (typeof k === 'number' ? ctx.fmt.number(k, 6) : String(k));
}

// Text of a time key: a month at month starts, a day at midnights, a time on one day, else day and time.
function timeText(ctx: CardContext, keys: readonly TableKey[]): (k: TableKey) => string {
  const times = keys.filter((k): k is number => typeof k === 'number');
  if (times.every(isMonthStart) && times.length > 1) return (k) => ctx.fmt.month(new Date(Number(k)));
  if (times.every(isMidnight)) return (k) => ctx.fmt.day(new Date(Number(k)));
  const days = new Set(times.map((t) => startOfPeriod('day', t)));
  return days.size > 1 ? (k) => ctx.fmt.dateTime(new Date(Number(k))) : (k) => ctx.fmt.time(new Date(Number(k)));
}

/**
 * The table view of the series: a row per key (the latest TABLE_ROWS), a column per series (per series and `x`
 * category for heatmap cells), the unit in the column header, values as the tooltip writes them.
 */
export function tableModel(ctx: CardContext, series: readonly DataSeries[], texts: Texts): TableModel {
  const grid = tableGrid(series.map((s) => ({ entries: s.entries, fill: s.fill })), { cap: TABLE_ROWS, now: ctx.range.now });
  const first = series[0];
  const keys = grid.rows.map((r) => r.key);
  const pivots = series.filter((s) => s.pivot).length;
  const columns = grid.columns.map(({ series: i, column }) => {
    const s = series[i];
    if (!s) return '';
    if (s.pivot && column !== undefined) {
      const text = keyText(ctx, s.keyAxis === 'x' ? 'y' : 'x', s.pivot)(column);
      return pivots > 1 ? `${s.label} · ${text}` : text;
    }
    return s.unit ? `${s.label} (${s.unit})` : s.label;
  });
  const one = first?.keys === 'time' ? timeText(ctx, keys) : keyText(ctx, first?.keyAxis ?? 'x', first?.keyField ?? null);
  const header = (key: TableKey, end: TableKey | undefined): string => (end === undefined ? one(key) : `${one(key)} – ${one(end)}`);
  // A heatmap's columns are its x categories: the caption names its series and unit.
  const pivoted = pivots === 1 ? series.find((s) => s.pivot) : undefined;
  const values = pivoted ? (pivoted.unit ? `${pivoted.label} (${pivoted.unit})` : pivoted.label) : null;
  const caption = [ctx.config.name, windowText(ctx, texts), values].filter(Boolean).join(' · ');
  const capped = grid.total > grid.rows.length;
  return {
    caption: capped ? `${caption} · ${texts.shown(ctx.fmt.number(grid.rows.length, 0), ctx.fmt.number(grid.total, 0))}` : caption,
    columns: [keyHeader(ctx, first, keys, texts), ...columns],
    rows: grid.rows.map((r) => ({
      header: header(r.key, r.end),
      cells: r.cells.map((v, c) => {
        const s = series[grid.columns[c]?.series ?? -1];
        return v == null || !s ? '' : s.format(v);
      }),
    })),
    total: grid.total,
  };
}
