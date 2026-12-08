// State history as Home Assistant records it: a state holds from its time until the next one. A dataset reads it
// from its own start on, as numbers (resampled or raw) or as intervals (see intervals.ts).

import { numberOrNull } from './rows.ts';

/** From time `t` (ms) on, the entity had state `s` (the state text, or an attribute value). */
export interface TimedState {
  t: number;
  s: unknown;
}

/** A numeric point: time (ms) and value; null is a gap (unavailable, or a transform returning null). */
export type Point = readonly [t: number, v: number | null];

/**
 * The states from `start` on, sorted by time: the state at `start` (the last one at or before it, moved to
 * `start`), then every later one. A shared history query may start earlier than this dataset.
 */
export function statesFrom(states: readonly TimedState[], start: number): TimedState[] {
  const later = states.findIndex((p) => p.t > start);
  const first = Math.max(0, (later < 0 ? states.length : later) - 1);
  return states.slice(first).map((p) => (p.t < start ? { ...p, t: start } : p));
}

/**
 * Numeric points of a state history: non-numeric states (unavailable, unknown) are gaps, `transform` maps the
 * other values (and may return null for a gap).
 */
export function numericPoints(states: readonly TimedState[], transform?: (v: number) => unknown): Point[] {
  const points = states.map((p): Point => [p.t, numberOrNull(parseFloat(String(p.s)))]);
  if (!transform) return points;
  return points.map(([t, v]): Point => [t, v === null ? null : numberOrNull(transform(v))]);
}

/** Raw history up to `end`: the last state holds until then, unless it is a gap (resample does the same). */
export function holdLastState(points: readonly Point[], end: number): Point[] {
  const last = points.at(-1);
  return last && last[0] < end && last[1] !== null ? [...points, [end, last[1]]] : [...points];
}
