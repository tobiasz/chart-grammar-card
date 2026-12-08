// Durations, offsets, local calendar periods and the chart window. Everything is local time: a day starts at local
// midnight and lasts 23, 24 or 25 hours, so whole days are counted on the calendar, not in milliseconds; months and
// years too (a month has 28 to 31 days, a year 365 or 366).

/**
 * "15min", "24h", "7d", "12mo", "1y": a number and one of s, min (or m, minutes), h, d, w, mo (calendar months), y
 * (calendar years). Offsets may be signed: "-1d", "+2h", "-1y".
 */
export type Duration = string;

/**
 *   span: 24h                            the last 24 h up to now (default)
 *   span: 12mo                           the last 12 calendar months up to now
 *   span: {length: 30d, end: day}        up to the end of today
 *   span: {length: 1y, end: month}       the 12 months up to the end of this month
 *   span: {length: 24h, start: day}      from midnight
 *   span: {…, offset: -1d}               the whole window shifted
 */
export type SpanConfig = Duration | { length?: Duration; start?: PeriodUnit; end?: PeriodUnit; offset?: Duration };

/** The options of a card config that set its window: `span`, or `graph_span`, an alias of a plain `span`. */
export interface WindowConfig {
  span?: SpanConfig;
  graph_span?: Duration;
}

export const SECOND = 1e3;
export const MINUTE = 6e4;
export const HOUR = 36e5;
export const DAY = 864e5;
export const WEEK = 6048e5;

// `m` is minutes, as before 0.5 (`mo` is a month): `min` reads unambiguously.
const UNIT_MS: Readonly<Record<string, number>> = { s: SECOND, min: MINUTE, m: MINUTE, h: HOUR, d: DAY, w: WEEK };
const UNIT_MONTHS: Readonly<Record<string, number>> = { mo: 1, y: 12 };
const DURATION = /^\s*([+-])?\s*(\d+(?:\.\d+)?)\s*(s|min|mo|m|h|d|w|y)\s*$/;

/**
 * A length of time as the calendar counts it: whole months (`mo`, `y` = 12 months) or milliseconds (`s`, `min`,
 * `h`, and `d` / `w`, which addDuration moves by calendar days). One of the two is zero.
 */
export interface CalendarDuration {
  readonly months: number;
  readonly ms: number;
}

/** No time at all: the offset of a dataset without `offset`. */
export const NO_DURATION: CalendarDuration = { months: 0, ms: 0 };

// The parts of "-1.5h": its sign ('' when unsigned) and its length; null when the text does not parse (or gives a
// fraction of a month: "1.5mo"; "1.5y" is 18 months).
function durationParts(text: unknown): { sign: string; duration: CalendarDuration } | null {
  const m = DURATION.exec(String(text ?? ''));
  if (!m) return null;
  const [, sign = '', amount = '', unit = ''] = m;
  const perMonth = UNIT_MONTHS[unit];
  if (perMonth !== undefined) {
    const months = Number(amount) * perMonth;
    return Number.isInteger(months) ? { sign, duration: { months, ms: 0 } } : null;
  }
  return { sign, duration: { months: 0, ms: Number(amount) * (UNIT_MS[unit] ?? Number.NaN) } };
}

/**
 * "15min", "24h", "7d" → milliseconds; `fallback` when the text does not parse (a sign does not) or has no fixed
 * length (months, years).
 */
export function parseDuration<F>(text: unknown, fallback: F): number | F {
  const d = durationParts(text);
  return d && !d.sign && !d.duration.months ? d.duration.ms : fallback;
}

/** "15min", "7d", "12mo", "1y" → a calendar duration; `fallback` when the text does not parse (a sign does not). */
export function calendarDuration<F>(text: unknown, fallback: F): CalendarDuration | F {
  const d = durationParts(text);
  return d && !d.sign ? d.duration : fallback;
}

/** Signed duration: "-1d", "+2h", "-1y", "30min" → a calendar duration; none when missing or invalid. */
export function calendarOffset(text: unknown): CalendarDuration {
  const d = durationParts(text);
  if (!d) return NO_DURATION;
  // `|| 0`: no -0 for the unit not given.
  return d.sign === '-' ? { months: -d.duration.months || 0, ms: -d.duration.ms || 0 } : d.duration;
}

/** True for a duration of no time. */
export function isNoDuration(d: CalendarDuration): boolean {
  return !d.months && !d.ms;
}

/** A text key per duration, for grouping by offset. */
export function durationKey(d: CalendarDuration): string {
  return `${d.months || 0}mo${d.ms || 0}`;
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

const daysInMonth = (y: number, month: number): number => new Date(Date.UTC(y, month, 0)).getUTCDate();

/**
 * `t` moved by `n` calendar months, at the same local time of day. A day the target month lacks is its last day:
 * 31 March − 1 month is 28 (or 29) February, 29 February + 1 year is 28 February.
 */
export function addMonths(t: number, n: number): number {
  if (!n) return t;
  const d = new Date(t);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, daysInMonth(d.getFullYear(), d.getMonth() + 1)));
  return d.getTime();
}

/** `t` moved by a calendar duration (`sign` −1: back): months by the calendar, days by addDuration. */
export function addCalendar(t: number, d: CalendarDuration, sign: 1 | -1 = 1): number {
  return addDuration(addMonths(t, sign * d.months), sign * d.ms);
}

// --- Times in data (list items, forecasts) ------------------------------------------------------------------------

// "2026-12-06", "2026-12-06T10:15", "2026-12-06 10:15:00.5", each time optionally with "Z" or an offset.
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

/** Local fields of a time: year, month (0–11), day, hour, minute, second, millisecond. */
type Fields = readonly [y: number, mo: number, d: number, h: number, mi: number, s: number, ms: number];

const offsetAt = (t: number): number => -new Date(t).getTimezoneOffset() * MINUTE;

function isWallTime(t: number, [y, mo, d, h, mi, s, ms]: Fields): boolean {
  const x = new Date(t);
  return x.getFullYear() === y && x.getMonth() === mo && x.getDate() === d && x.getHours() === h
    && x.getMinutes() === mi && x.getSeconds() === s && x.getMilliseconds() === ms;
}

// The instant of a local wall-clock time. A time skipped by DST moves forward by the change (02:30 → 03:30, as the
// Date constructor does). A time that happens twice is the first one, unless the previous time of the same list
// (`after`) is not before it: then the second one, so the list of a 25-hour day keeps ascending.
function localInstant(fields: Fields, after: number | undefined): number {
  const [y, mo, d, h, mi, s, ms] = fields;
  const first = new Date(y, mo, d, h, mi, s, ms).getTime();
  if (after === undefined || first > after) return first;
  const later = first + offsetAt(first) - offsetAt(first + DAY);
  return later > first && isWallTime(later, fields) ? later : first;
}

function parseTimeText(text: string, after: number | undefined): number | null {
  const m = DATE_TIME.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, frac, zone] = m.map((part) => part ?? '');
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h || 0);
  const minute = Number(mi || 0);
  const second = Number(s || 0);
  const ms = frac ? Number(frac.padEnd(3, '0').slice(0, 3)) : 0;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) || hour > 23 || minute > 59 || second > 59) return null;
  const fields: Fields = [year, month - 1, day, hour, minute, second, ms];
  if (!zone) return localInstant(fields, after);
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (zone.toUpperCase() === 'Z') return utc;
  const [, sign = '+', zh = '0', zm = '0'] = /^([+-])(\d{2}):?(\d{2})?$/.exec(zone) ?? [];
  if (Number(zh) > 23 || Number(zm) > 59) return null;
  return utc - (sign === '-' ? -1 : 1) * (Number(zh) * HOUR + Number(zm) * MINUTE);
}

/**
 * A time from data → ms, or null when it is none:
 *   - ISO 8601 with "Z" or an offset ("2026-12-06T10:00:00+01:00"): that instant;
 *   - a date ("2026-12-06"): local midnight;
 *   - a date and time without offset ("2026-12-06 10:15", "2026-12-06T10:15:00"): that local time (see
 *     localInstant for DST; `after` is the previous time of the same list);
 *   - a number: epoch seconds below 1e11, else milliseconds; a Date: its time.
 * Parsed here rather than by Date.parse, which reads offset-less times as UTC or (Safari) not at all.
 */
export function parseTime(value: unknown, after?: number): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.abs(value) < 1e11 ? value * SECOND : value;
  }
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  return typeof value === 'string' ? parseTimeText(value, after) : null;
}

/** The time range a chart shows; `now` splits it into data and the empty future part. */
export interface ChartWindow {
  start: number;
  end: number;
  now: number;
}

/**
 * The chart window from the card config (see SpanConfig); the default is the last 24 h. `graph_span` is an alias
 * of a plain `span`. Lengths and offsets of whole days, months and years move by the calendar (see addCalendar),
 * so `{length: 24h, start: day}` ends at the next midnight on a 23 or 25 h day too and `{length: 1y, end: month}`
 * starts on the 1st of a month.
 */
export function chartWindow(config: WindowConfig, now: number = Date.now()): ChartWindow {
  const span = config.span ?? config.graph_span;
  const o = span && typeof span === 'object' ? span : { length: span, start: undefined, end: undefined, offset: undefined };
  const length = calendarDuration(o.length ?? config.graph_span, null) ?? { months: 0, ms: DAY };
  let start: number;
  let end: number;
  if (o.start) {
    start = startOfPeriod(o.start, now);
    end = addCalendar(start, length);
  } else if (o.end) {
    end = nextPeriod(o.end, now);
    start = addCalendar(end, length, -1);
  } else {
    end = now;
    start = addCalendar(end, length, -1);
  }
  const shift = calendarOffset(o.offset);
  return { start: addCalendar(start, shift), end: addCalendar(end, shift), now };
}

// --- The window in words ------------------------------------------------------------------------------------------

/** Units of "the last N …" (adapters/texts.ts writes them in the user's language). */
export type DurationUnit = 'second' | 'minute' | 'hour' | 'day' | 'month';

/** Windows that have a name of their own. */
export const NAMED_WINDOWS = [
  'today', 'yesterday', 'today-tomorrow', 'yesterday-today', 'this-week', 'last-week', 'this-month', 'last-month',
  'this-year', 'last-year',
] as const;
export type NamedWindow = (typeof NAMED_WINDOWS)[number];

/**
 * A chart window as words describe it: "the last 24 hours" (a window ending now or at the end of a period), a named
 * window ("today", "last month") or, for any other, its start and end (`days`: both at local midnight).
 */
export type WindowWords =
  | { kind: 'last'; amount: number; unit: DurationUnit }
  | { kind: NamedWindow }
  | { kind: 'range'; start: number; end: number; days: boolean };

// Named windows by the period they start at: [length, offset, name] (offsets of the whole window, as configured).
const NAMED: Readonly<Record<string, readonly (readonly [length: CalendarDuration, offset: CalendarDuration, name: NamedWindow])[]>> = {
  day: [
    [{ months: 0, ms: DAY }, NO_DURATION, 'today'],
    [{ months: 0, ms: 2 * DAY }, NO_DURATION, 'today-tomorrow'],
    [{ months: 0, ms: DAY }, { months: 0, ms: -DAY }, 'yesterday'],
    [{ months: 0, ms: 2 * DAY }, { months: 0, ms: -DAY }, 'yesterday-today'],
  ],
  week: [
    [{ months: 0, ms: WEEK }, NO_DURATION, 'this-week'],
    [{ months: 0, ms: WEEK }, { months: 0, ms: -WEEK }, 'last-week'],
  ],
  month: [
    [{ months: 1, ms: 0 }, NO_DURATION, 'this-month'],
    [{ months: 1, ms: 0 }, { months: -1, ms: 0 }, 'last-month'],
  ],
  year: [
    [{ months: 12, ms: 0 }, NO_DURATION, 'this-year'],
    [{ months: 12, ms: 0 }, { months: -12, ms: 0 }, 'last-year'],
  ],
};

const sameDuration = (a: CalendarDuration, b: CalendarDuration): boolean => a.months === b.months && a.ms === b.ms;

// A length as "N units": months, else the largest of days, hours, minutes, seconds that counts it whole and at least
// twice (24h is 24 hours, not 1 day; 1h is 60 minutes); null for a length without whole seconds.
function lastAmount(length: CalendarDuration): { amount: number; unit: DurationUnit } | null {
  if (length.months > 0) return { amount: length.months, unit: 'month' };
  const units: readonly (readonly [DurationUnit, number])[] = [['day', DAY], ['hour', HOUR], ['minute', MINUTE], ['second', SECOND]];
  for (const [unit, size] of units) {
    if (length.ms % size === 0 && length.ms >= 2 * size) return { amount: length.ms / size, unit };
  }
  return length.ms === SECOND ? { amount: 1, unit: 'second' } : null;
}

/**
 * The chart window of `config` in words. From the configured span, not the window's milliseconds: `span: 24h` is
 * "24 hours" on a daylight-saving day too, `12mo` is "12 months" whatever their days.
 */
export function windowWords(config: WindowConfig, range: ChartWindow): WindowWords {
  const span = config.span ?? config.graph_span;
  const o = span && typeof span === 'object' ? span : { length: span, start: undefined, offset: undefined };
  const length = calendarDuration(o.length ?? config.graph_span, null) ?? { months: 0, ms: DAY };
  const offset = calendarOffset(o.offset);
  if (o.start) {
    const named = (NAMED[o.start] ?? []).find(([l, off]) => sameDuration(l, length) && sameDuration(off, offset));
    if (named) return { kind: named[2] };
  } else if (isNoDuration(offset)) {
    const last = lastAmount(length);
    if (last) return { kind: 'last', ...last };
  }
  const midnight = (t: number): boolean => startOfPeriod('day', t) === t;
  return { kind: 'range', start: range.start, end: range.end, days: midnight(range.start) && midnight(range.end) };
}
