// Local-time scale: the elapsed-time mapping of TanStack's compact scaleUtc (time-zone independent), with ticks
// and `nice` on the local calendar: hours aligned to local midnight, days at local midnight, weeks on Monday,
// months on the 1st. Tick labels know the unit the ticks step by, so month ticks read "gru 2026", not "1.12".
// (TanStack's scaleUtc follows the UTC calendar: in Warsaw a 24 h axis gets 01:00, 07:00… and never 00:00.)

import { scaleUtc, type UtcScale } from '@tanstack/charts/scales/time';
import { createFormatter } from '../../../core/adapters/format.ts';

export type TimeUnit = 'millisecond' | 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year';
/** A tick label: the tick, and the unit the axis ticks step by (undefined for a single tick). */
export type TimeTickLabel = (d: Date, unit?: TimeUnit) => string;
type CalendarUnit = Exclude<TimeUnit, 'millisecond'>;
/** A tick step: every `step` units. */
type TimeInterval = readonly [unit: TimeUnit, step: number];

const UNIT_MS: Readonly<Record<CalendarUnit, number>> = {
  second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6,
};
const TIME_INTERVALS: readonly (readonly [CalendarUnit, number])[] = [
  ['second', 1], ['second', 5], ['second', 15], ['second', 30], ['minute', 1], ['minute', 5], ['minute', 15],
  ['minute', 30], ['hour', 1], ['hour', 3], ['hour', 6], ['hour', 12], ['day', 1], ['day', 2], ['week', 1],
  ['month', 1], ['month', 3], ['year', 1],
];
// Past the last date a Date can hold: a safety stop for the calendar loops.
const MAX_TIME = 864e13;

// 1, 2 or 5 × 10^k closest to x (the multiples TanStack and d3 use for numeric ticks).
function niceStep(x: number): number {
  const e = 10 ** Math.floor(Math.log10(x));
  const m = x / e;
  return (m >= Math.sqrt(50) ? 10 : m >= Math.sqrt(10) ? 5 : m >= Math.sqrt(2) ? 2 : 1) * e;
}

// The tick step for about `count` ticks between start and stop.
function timeInterval(start: number, stop: number, count: number): TimeInterval | undefined {
  if (!(count > 0) || !Number.isFinite(count) || !(stop > start)) return undefined;
  const target = (stop - start) / count;
  if (target < 1e3) return ['millisecond', Math.max(1, niceStep(target))];
  if (target >= UNIT_MS.year) return ['year', Math.max(1, niceStep(target / UNIT_MS.year))];
  let previous: readonly [CalendarUnit, number] = ['second', 1];
  for (const next of TIME_INTERVALS.slice(1)) {
    const a = UNIT_MS[previous[0]] * previous[1];
    const b = UNIT_MS[next[0]] * next[1];
    if (target < b) return target / a < b / target ? previous : next;
    previous = next;
  }
  return previous;
}

// Start of the local unit containing d (mutates d). Units below a day subtract the local remainder instead of
// setting fields: setMinutes(0) on the repeated hour of a DST change would jump back an hour.
function startOf(d: Date, unit: CalendarUnit): Date {
  const ms = d.getMilliseconds();
  switch (unit) {
    case 'year': d.setMonth(0, 1); d.setHours(0, 0, 0, 0); break;
    case 'month': d.setDate(1); d.setHours(0, 0, 0, 0); break;
    case 'week': d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); d.setHours(0, 0, 0, 0); break;
    case 'day': d.setHours(0, 0, 0, 0); break;
    case 'hour': d.setTime(d.getTime() - d.getMinutes() * 6e4 - d.getSeconds() * 1e3 - ms); break;
    case 'minute': d.setTime(d.getTime() - d.getSeconds() * 1e3 - ms); break;
    case 'second': d.setTime(d.getTime() - ms); break;
  }
  return d;
}

// n local units later (calendar arithmetic for days and longer, so DST days stay aligned), then floored again.
function addUnits(d: Date, unit: CalendarUnit, n: number): Date {
  switch (unit) {
    case 'year': d.setFullYear(d.getFullYear() + n); break;
    case 'month': d.setMonth(d.getMonth() + n); break;
    case 'week': d.setDate(d.getDate() + 7 * n); break;
    case 'day': d.setDate(d.getDate() + n); break;
    default: d.setTime(d.getTime() + n * UNIT_MS[unit]);
  }
  return startOf(d, unit);
}

// The local calendar field a step counts in: every 3 hours = local hours 0, 3, 6…; every 2 days = days 1, 3, 5…
function field(d: Date, unit: CalendarUnit): number {
  switch (unit) {
    case 'second': return d.getSeconds();
    case 'minute': return d.getMinutes();
    case 'hour': return d.getHours();
    case 'day': return d.getDate() - 1;
    case 'month': return d.getMonth();
    case 'year': return d.getFullYear();
    default: return 0;
  }
}

/** About `count` ticks between start and stop (ms) on the local calendar. */
export function localTimeTicks(start: number, stop: number, count: number): Date[] {
  const interval = timeInterval(start, stop, count);
  if (!interval) return start === stop && Number.isFinite(start) ? [new Date(start)] : [];
  const [unit, step] = interval;
  const out: Date[] = [];
  if (unit === 'millisecond') {
    for (let t = Math.ceil(start / step) * step; t <= stop; t += step) out.push(new Date(t));
    return out;
  }
  const d = startOf(new Date(start), unit);
  if (d.getTime() < start) addUnits(d, unit, 1);
  for (let guard = 0; d.getTime() <= stop && guard < 10000; guard += 1) {
    if (field(d, unit) % step === 0) out.push(new Date(d.getTime()));
    const before = d.getTime();
    addUnits(d, unit, 1);
    if (!(d.getTime() > before)) break;
  }
  return out;
}

function floorTime(t: number, [unit, step]: TimeInterval): number {
  if (unit === 'millisecond') return Math.floor(t / step) * step;
  const d = startOf(new Date(t), unit);
  for (let guard = 0; field(d, unit) % step && guard < 10000; guard += 1) addUnits(d, unit, -1);
  return d.getTime();
}

function ceilTime(t: number, interval: TimeInterval): number {
  const floor = floorTime(t, interval);
  if (floor >= t) return floor;
  const [unit, step] = interval;
  if (unit === 'millisecond') return floor + step;
  const d = new Date(floor);
  do addUnits(d, unit, 1); while (field(d, unit) % step && d.getTime() < MAX_TIME);
  return d.getTime();
}

export const isMidnight = (d: Date): boolean => d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;

// The default tick label without a card (English): the month or year on such ticks, the date at midnight, else
// the time.
function defaultLabel(d: Date, unit?: TimeUnit): string {
  const f = createFormatter();
  if (unit === 'year') return String(d.getFullYear());
  if (unit === 'month') return f.month(d);
  return isMidnight(d) ? f.day(d) : f.time(d);
}

/** A scale factory: TanStack infers the domain from the data when given a factory rather than an instance. */
export type TimeScaleFactory = () => UtcScale;

// scaleUtc with local ticks, local `nice` and `label` as its tick labels; copies keep all three.
function localScale(s: UtcScale, label: TimeTickLabel): UtcScale {
  const copy = s.copy;
  const extent = (): [lo: number, hi: number, reversed: boolean] => {
    const [from, to] = s.domain();
    const a = Number(from);
    const b = Number(to);
    return [Math.min(a, b), Math.max(a, b), b < a];
  };
  return Object.assign(s, {
    ticks(count = 10): Date[] {
      const [lo, hi, reversed] = extent();
      const ticks = localTimeTicks(lo, hi, count);
      return reversed ? ticks.reverse() : ticks;
    },
    nice(count = 10): UtcScale {
      const [lo, hi, reversed] = extent();
      const interval = timeInterval(lo, hi, count);
      if (!interval) return s;
      const a = floorTime(lo, interval);
      const b = ceilTime(hi, interval);
      s.domain(reversed ? [b, a] : [a, b]);
      return s;
    },
    tickFormat(count = 10): (d: Date) => string {
      const [lo, hi] = extent();
      const unit = timeInterval(lo, hi, count)?.[0];
      return (d) => label(d, unit);
    },
    copy: () => localScale(copy(), label),
  });
}

/** The local-time scale factory (TanStack scale contract); `format` labels its ticks. */
export function scaleTime(format?: TimeTickLabel): TimeScaleFactory {
  const label = format || defaultLabel;
  return () => localScale(scaleUtc(), label);
}
