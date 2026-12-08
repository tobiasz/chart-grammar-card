// Resampling: numeric points into buckets on the local clock (hours on :00, days at local midnight, weeks from
// Monday, months on the 1st), with states held across buckets that have no changes.

import type { FillMode, ReducerName } from './datasets.ts';
import type { Point } from './states.ts';
import { type CalendarDuration, DAY, HOUR } from './time.ts';

// Loops, not Math.min(...a): spreading ~125k values overflows the call stack.
function extreme(a: readonly number[], better: (x: number, m: number) => boolean): number | undefined {
  let m = a[0];
  for (const x of a) if (m === undefined || better(x, m)) m = x;
  return m;
}

function sum(a: readonly number[]): number {
  let s = 0;
  for (const x of a) s += x;
  return s;
}

const REDUCERS: Readonly<Record<ReducerName, (a: readonly number[]) => number | undefined>> = {
  avg: (a) => sum(a) / a.length,
  mean: (a) => sum(a) / a.length,
  min: (a) => extreme(a, (x, m) => x < m),
  max: (a) => extreme(a, (x, m) => x > m),
  sum,
  first: (a) => a[0],
  last: (a) => a.at(-1),
};

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Bucket boundaries: `floor(t)` starts the bucket at or before t, `next(k)` the bucket after the one at k (> k). */
export interface BucketGrid {
  floor(t: number): number;
  next(k: number): number;
}

/**
 * Bucket boundaries on the local clock for a bucket length `step`:
 *   - calendar months: the 1st of every month, or of every n-th month counted from January (3mo: quarters, 1y:
 *     years);
 *   - whole days: local midnights by the calendar (a day can be 23 or 25 h), counted from 1970-01-01; whole weeks
 *     start on Monday;
 *   - steps that divide an hour (1min, 15min, 1h): a fixed grid aligned to the local clock (a time zone at +5:30
 *     still gets hours on :00), which DST shifts of whole hours leave intact;
 *   - other steps under a day (2h, 6h, 90min): local wall-clock times that are multiples of the step from
 *     midnight, restarting every day (6h on a DST day is 00:00, 06:00, 12:00, 18:00, one bucket being 5 or 7 h);
 *   - anything else (36h): a fixed grid aligned to local time.
 */
export function bucketGrid({ months, ms: step }: CalendarDuration): BucketGrid {
  if (months > 0) return monthGrid(months);
  if (step % DAY === 0) return dayGrid(step / DAY);
  if (step >= DAY || HOUR % step === 0) return fixedGrid(step);
  return wallClockGrid(step);
}

function dayGrid(days: number): BucketGrid {
  const monday = days % 7 === 0 ? 4 : 0; // 1970-01-05, day 4, was a Monday
  return {
    floor(t) {
      const d = new Date(t);
      const n = Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY) - monday;
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() - mod(n, days)).getTime();
    },
    next(k) {
      const d = new Date(k);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
    },
  };
}

function monthGrid(months: number): BucketGrid {
  return {
    floor(t) {
      const d = new Date(t);
      const index = d.getFullYear() * 12 + d.getMonth();
      const first = index - mod(index, months);
      return new Date(Math.floor(first / 12), mod(first, 12), 1).getTime();
    },
    next(k) {
      const d = new Date(k);
      return new Date(d.getFullYear(), d.getMonth() + months, 1).getTime();
    },
  };
}

function fixedGrid(step: number): BucketGrid {
  const offset = (t: number): number => -new Date(t).getTimezoneOffset() * 6e4;
  return { floor: (t) => t - mod(t + offset(t), step), next: (k) => k + step };
}

function wallClockGrid(step: number): BucketGrid {
  const wall = (d: Date): number => ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1e3 + d.getMilliseconds();
  // The instant of wall-clock time `w` (ms after midnight) on the day of `d`; a time skipped by DST moves forward.
  const at = (d: Date, w: number): number => (w >= DAY
    ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
    : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, w)).getTime();
  return {
    floor(t) {
      const d = new Date(t);
      let w = Math.floor(wall(d) / step) * step;
      while (w > 0 && at(d, w) > t) w -= step;
      return at(d, Math.max(0, w));
    },
    next(k) {
      const d = new Date(k);
      for (let w = Math.floor(wall(d) / step) * step + step; ; w += step) {
        const t = at(d, w);
        if (t > k) return t;
      }
    },
  };
}

export interface ResampleWindow {
  start: number;
  end: number;
  fill: FillMode;
  /** The data ends at now, so the bucket starting exactly at `end` holds the current state. */
  live: boolean;
}

/**
 * Points (sorted by time) into buckets of `step` aligned to local periods (see bucketGrid), from the bucket
 * containing `start` up to `end` (exclusive unless `live`). A bucket's value is `func` over its numbers; a bucket
 * with only nulls is null. A bucket without points takes the state at the end of the previous one (fill: last,
 * because in Home Assistant history no change means unchanged), or null / 0 (fill: null / zero).
 */
export function resample(points: readonly Point[], step: CalendarDuration, func: ReducerName, { start, end, fill, live }: ResampleWindow): Point[] {
  const reduce = REDUCERS[func];
  const grid = bucketGrid(step);
  const out: Point[] = [];
  let carried: number | null | undefined = points[0]?.[1];
  let i = 0;
  for (let k = grid.floor(start); live ? k <= end : k < end;) {
    const next = grid.next(k);
    const values: (number | null)[] = [];
    for (; i < points.length; i += 1) {
      const p = points[i];
      if (!p || p[0] >= next) break;
      if (p[0] >= k) values.push(p[1]);
    }
    let v: number | null | undefined;
    if (values.length) {
      const numbers = values.filter((x): x is number => x !== null);
      v = numbers.length ? reduce(numbers) : null;
      // What carries into the next bucket is the state at the end of this one (the last raw value), not the
      // bucket's aggregate: a washer at 2 kW that stops within the bucket carries 0 W, not its average.
      carried = values.at(-1);
    } else if (fill === 'null') v = null;
    else if (fill === 'zero') v = 0;
    else v = carried;
    if (v !== undefined) out.push([k, v]);
    k = next;
  }
  return out;
}
