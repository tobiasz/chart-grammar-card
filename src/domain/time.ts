// Durations, offsets, local calendar periods and the chart window. Everything is local time: a day starts at local
// midnight and lasts 23, 24 or 25 hours, so whole days are counted on the calendar, not in milliseconds.

import type { CardConfig } from './config.ts';

export const SECOND = 1e3;
export const MINUTE = 6e4;
export const HOUR = 36e5;
export const DAY = 864e5;
export const WEEK = 6048e5;

const UNIT_MS: Readonly<Record<string, number>> = { s: SECOND, min: MINUTE, m: MINUTE, h: HOUR, d: DAY, w: WEEK };
const DURATION = /^\s*([+-])?\s*(\d+(?:\.\d+)?)\s*(s|min|m|h|d|w)\s*$/;

// The parts of "-1.5h": its sign ('' when unsigned) and its length in ms; null when the text does not parse.
function durationParts(text: unknown): { sign: string; ms: number } | null {
  const m = DURATION.exec(String(text ?? ''));
  if (!m) return null;
  const [, sign = '', amount = '', unit = ''] = m;
  return { sign, ms: Number(amount) * (UNIT_MS[unit] ?? Number.NaN) };
}

/** "15min", "24h", "7d" → milliseconds; `fallback` when the text does not parse (a sign does not). */
export function parseDuration<F>(text: unknown, fallback: F): number | F {
  const d = durationParts(text);
  return d && !d.sign ? d.ms : fallback;
}

/** Signed duration: "-1d", "+2h", "30min" → milliseconds; 0 when missing or invalid. */
export function parseOffset(text: unknown): number {
  const d = durationParts(text);
  if (!d) return 0;
  return (d.sign === '-' ? -1 : 1) * d.ms;
}

export const PERIOD_UNITS = ['minute', 'hour', 'day', 'week', 'month', 'year'] as const;
/** A local calendar period. Weeks start on Monday. */
export type PeriodUnit = (typeof PERIOD_UNITS)[number];

/** Start of the local period containing `t`. */
export function startOfPeriod(unit: string, t: number): number {
  const d = new Date(t);
  switch (unit) {
    case 'minute': d.setSeconds(0, 0); break;
    case 'hour': d.setMinutes(0, 0, 0); break;
    case 'day': d.setHours(0, 0, 0, 0); break;
    case 'week': d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); break;
    case 'month': d.setHours(0, 0, 0, 0); d.setDate(1); break;
    case 'year': d.setHours(0, 0, 0, 0); d.setMonth(0, 1); break;
    default: throw new Error(`unknown period "${unit}" (${PERIOD_UNITS.join(', ')})`);
  }
  return d.getTime();
}

/** Start of the local period after the one containing `t`. */
export function nextPeriod(unit: string, t: number): number {
  const d = new Date(startOfPeriod(unit, t));
  switch (unit) {
    case 'minute': d.setMinutes(d.getMinutes() + 1); break;
    case 'hour': d.setHours(d.getHours() + 1); break;
    case 'day': d.setDate(d.getDate() + 1); break;
    case 'week': d.setDate(d.getDate() + 7); break;
    case 'month': d.setMonth(d.getMonth() + 1); break;
    default: d.setFullYear(d.getFullYear() + 1);
  }
  return d.getTime();
}

/**
 * `t` moved by a signed duration in ms. Whole days (24h, 1d, 7d, 2w) count calendar days: the local wall-clock
 * time stays the same across a DST change. Shorter or fractional durations are plain milliseconds.
 */
export function addDuration(t: number, ms: number): number {
  const days = ms / DAY;
  if (!Number.isInteger(days) || days === 0) return t + ms;
  const d = new Date(t);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** The time range a chart shows; `now` splits it into data and the empty future part. */
export interface ChartWindow {
  start: number;
  end: number;
  now: number;
}

/**
 * The chart window from the card config (see SpanConfig); the default is the last 24 h. `graph_span` is an alias
 * of a plain `span`. Lengths and offsets of whole days move by calendar days (see addDuration), so
 * `{length: 24h, start: day}` ends at the next midnight on a 23 or 25 h day too.
 */
export function chartWindow(config: Pick<CardConfig, 'span' | 'graph_span'>, now: number = Date.now()): ChartWindow {
  const span = config.span ?? config.graph_span;
  const o = span && typeof span === 'object' ? span : { length: span, start: undefined, end: undefined, offset: undefined };
  const length = parseDuration(o.length ?? config.graph_span, DAY);
  let start: number;
  let end: number;
  if (o.start) {
    start = startOfPeriod(o.start, now);
    end = addDuration(start, length);
  } else if (o.end) {
    end = nextPeriod(o.end, now);
    start = addDuration(end, -length);
  } else {
    end = now;
    start = addDuration(end, -length);
  }
  const shift = parseOffset(o.offset);
  return { start: addDuration(start, shift), end: addDuration(end, shift), now };
}
