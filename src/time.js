// Durations, offsets and the chart window.

const UNIT_MS = { s: 1e3, min: 6e4, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
const DAY = 864e5;

/** "15min", "24h", "7d" → milliseconds; `fallback` when the text does not parse. */
export function parseDuration(text, fallback) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(s|min|m|h|d|w)\s*$/.exec(String(text ?? ''));
  return m ? Number(m[1]) * UNIT_MS[m[2]] : fallback;
}

/** Signed duration: "-1d", "+2h", "30min" → milliseconds; 0 when missing or invalid. */
export function parseOffset(text) {
  const m = /^\s*([+-])?\s*(\d+(?:\.\d+)?)\s*(s|min|m|h|d|w)\s*$/.exec(String(text ?? ''));
  return m ? (m[1] === '-' ? -1 : 1) * Number(m[2]) * UNIT_MS[m[3]] : 0;
}

const UNITS = ['minute', 'hour', 'day', 'week', 'month', 'year'];

/** Start of the local period containing `t`. Weeks start on Monday. */
export function startOfPeriod(unit, t) {
  const d = new Date(t);
  switch (unit) {
    case 'minute': d.setSeconds(0, 0); break;
    case 'hour': d.setMinutes(0, 0, 0); break;
    case 'day': d.setHours(0, 0, 0, 0); break;
    case 'week': d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); break;
    case 'month': d.setHours(0, 0, 0, 0); d.setDate(1); break;
    case 'year': d.setHours(0, 0, 0, 0); d.setMonth(0, 1); break;
    default: throw new Error(`unknown period "${unit}" (${UNITS.join(', ')})`);
  }
  return d.getTime();
}

/** Start of the local period after the one containing `t`. */
export function nextPeriod(unit, t) {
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
 * time stays the same across a DST change (a local day can be 23 or 25 h). Shorter or fractional durations are
 * plain milliseconds.
 */
export function addDuration(t, ms) {
  const days = ms / DAY;
  if (!Number.isInteger(days) || days === 0) return t + ms;
  const d = new Date(t);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/**
 * Chart window {start, end, now} from the card config.
 *   span: 24h                            last 24 h up to now (default)
 *   span: {length: 30d, end: day}        up to the end of today (the future part of the axis stays empty)
 *   span: {length: 24h, start: day}      from midnight
 *   span: {…, offset: -1d}               shifts the whole window
 * `graph_span` is accepted as an alias of a plain `span`. A length or offset of whole days moves by calendar days
 * (see addDuration): `{length: 24h, start: day}` ends at the next midnight on a 23 or 25 h day too.
 */
export function chartWindow(config, now = Date.now()) {
  const span = config.span ?? config.graph_span;
  const o = span && typeof span === 'object' ? span : { length: span };
  const length = parseDuration(o.length ?? config.graph_span, DAY);
  let start;
  let end;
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
