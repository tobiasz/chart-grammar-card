// State changes → intervals: the stretches of time an entity spent in matching states (a heater on, a heat pump
// defrosting), for bands and bars over time.

import type { TimedState } from './states.ts';

export type Interval = {
  start: Date;
  end: Date;
  /** The state as recorded (text, or an attribute value). */
  state: unknown;
};

/**
 * Intervals of `states` (sorted, from the dataset start) whose state, as text, is one of `matching`, up to `end`.
 * A change between two matching states (heat → cool) closes one interval and opens the next; an interval still
 * open at `end` ends there.
 */
export function intervalsOf(states: readonly TimedState[], matching: readonly string[], end: number): Interval[] {
  const out: Interval[] = [];
  const close = (from: TimedState, t: number): void => {
    if (t > from.t) out.push({ start: new Date(from.t), end: new Date(t), state: from.s });
  };
  let open: TimedState | null = null;
  for (const p of states) {
    if (p.t > end) break;
    const state = String(p.s);
    if (open && String(open.s) !== state) {
      close(open, p.t);
      open = null;
    }
    if (!open && matching.includes(state)) open = p;
  }
  if (open) close(open, end);
  return out;
}
