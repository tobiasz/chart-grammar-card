// Data layer: the card's `data:` config → plain rows for TanStack Charts marks.
//
//   data:
//     temp:   {history: sensor.x, resample: 15min, transform: "v / 1000", attribute: temperature}
//     rooms:  {history: [sensor.a, sensor.b], names: {sensor.a: Living room}}   # long rows with a `series` field
//     power:  {history: {pv: sensor.pv, house: sensor.house}, resample: 30min}  # wide rows {t, pv, house}
//     on:     {history: humidifier.x, as: intervals, when: "on"}                # intervals {start, end, state}
//     energy: {statistics: sensor.x, period: hour, stat: mean}                  # long-term statistics
//     fixed:  {rows: [{y: 24}]}                                                 # literal rows
//   Shared: transform ("v / 1000" or {column: expression}), filter ("v < 20"), names, units, span (only the last
//   part of the data, ending at now or the window end), offset ("-1d": data from a day earlier laid over the
//   current window).
//   History states hold until they change: raw series end with the last state at the data end, wide rows carry
//   each column's last state, and resample buckets (aligned to the local clock) carry a bucket's last state.
//
// Rows with a time `t` also get derived fields: `hour` (0–23), `day` (localized "6.12"), `weekday` (localized
// short name), `date` (local midnight).

import { createFormatter } from './format.js';
import { addDuration, parseDuration, parseOffset } from './time.js';

function expression(text) {
  if (text == null) return null;
  // eslint-disable-next-line no-new-func
  return new Function('v', 'row', `return (${String(text).replace(/^\s*=/, '')});`);
}

// Finite number or null (null, undefined, '' and NaN are gaps; Number(null) would give 0).
function numberOrNull(x) {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

// Loops, not Math.min(...a): spreading ~125k values overflows the call stack.
function extreme(a, better) {
  let m = a[0];
  for (let i = 1; i < a.length; i += 1) if (better(a[i], m)) m = a[i];
  return m;
}
const sum = (a) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i];
  return s;
};

const REDUCERS = {
  avg: (a) => sum(a) / a.length,
  mean: (a) => sum(a) / a.length,
  min: (a) => extreme(a, (x, m) => x < m),
  max: (a) => extreme(a, (x, m) => x > m),
  sum,
  first: (a) => a[0],
  last: (a) => a[a.length - 1],
};

const HOUR = 36e5;
const DAY = 864e5;
const mod = (a, n) => ((a % n) + n) % n;

// Bucket boundaries on the local clock: `floor(t)` is the start of a bucket at or before t, `next(k)` the start of
// the bucket after the one starting at k (always > k).
//   - whole days: local midnights by the calendar (a day can be 23 or 25 h), counted from 1970-01-01; whole weeks
//     start on Monday;
//   - steps that divide an hour (1min, 15min, 1h): a fixed grid aligned to the local clock (a time zone at +5:30
//     still gets hours on :00), which DST shifts of whole hours leave intact;
//   - other steps under a day (2h, 6h, 90min): local wall-clock times that are multiples of the step from midnight,
//     restarting every day (6h on a DST day is 00:00, 06:00, 12:00, 18:00, one bucket being 5 or 7 h long);
//   - anything else (36h): a fixed grid aligned to local time.
function bucketGrid(step) {
  if (step % DAY === 0) {
    const days = step / DAY;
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
  const offset = (t) => -new Date(t).getTimezoneOffset() * 6e4;
  if (step >= DAY || HOUR % step === 0) return { floor: (t) => t - mod(t + offset(t), step), next: (k) => k + step };
  const wall = (d) => ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1e3 + d.getMilliseconds();
  // The instant of wall-clock time `w` (ms after midnight) on the day of `d`; a time skipped by DST moves forward.
  const at = (d, w) => (w >= DAY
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

// Buckets aligned to whole local periods (see bucketGrid), from the bucket containing `start` up to `end`: the
// bucket starting exactly at `end` is outside the window, unless `live` (the data ends at now, so that bucket holds
// the current state). null (an "unavailable" state, a transform returning null) is a gap: a bucket with only nulls
// is null. A bucket without state changes takes the state at the end of the previous one (`fill: last`, the
// default, because in HA history no change means "unchanged"), or null / 0 (`fill: null` / `fill: zero`).
function resample(points, step, func, start, end, { fill = 'last', live = false } = {}) {
  const reduce = REDUCERS[func] || REDUCERS.avg;
  const grid = bucketGrid(step);
  const out = [];
  let carried;
  if (points.length) carried = points[0][1];
  let i = 0;
  for (let k = grid.floor(start); live ? k <= end : k < end;) {
    const next = grid.next(k);
    const values = [];
    for (; i < points.length && points[i][0] < next; i += 1) if (points[i][0] >= k) values.push(points[i][1]);
    let v;
    if (values.length) {
      const numbers = values.filter((x) => x !== null);
      v = numbers.length ? reduce(numbers) : null;
      // What carries into the next bucket is the state at the end of this one (the last raw value), not the
      // bucket's aggregate: a washer at 2 kW that stops within the bucket carries 0 W, not its average.
      carried = values[values.length - 1];
    } else if (fill === 'null' || fill === null) v = null;
    else if (fill === 'zero') v = 0;
    else v = carried;
    if (v !== undefined) out.push([k, v]);
    k = next;
  }
  return out;
}

function entitiesOf(source) {
  if (typeof source === 'string') return { list: [source], columns: null };
  if (Array.isArray(source)) return { list: source, columns: null };
  return { list: Object.values(source), columns: source };
}

function seriesName(hass, spec, entity) {
  return (spec.names && spec.names[entity]) || hass.states?.[entity]?.attributes.friendly_name || entity;
}

// One Date object per instant across all datasets: TanStack's grouped tooltip groups points by x value.
function dateFactory() {
  const dates = new Map();
  return (t) => {
    if (!dates.has(t)) dates.set(t, new Date(t));
    return dates.get(t);
  };
}

// Wide rows {t, a, b} from points per column. With `carry` every row holds the last known value of each column
// (a state holds until it changes), so a line over one column does not break at the other columns' times.
function wideRows(columns, carry, dateOf, derived) {
  const times = [...new Set(columns.flatMap(([, points]) => points.map(([t]) => t)))].sort((a, b) => a - b);
  const next = columns.map(() => 0);
  return times.map((t) => {
    const row = { t: dateOf(t) };
    columns.forEach(([column, points], c) => {
      let i = next[c];
      while (i < points.length && points[i][0] <= t) i += 1;
      next[c] = i;
      if (i > 0 && (carry || points[i - 1][0] === t)) row[column] = points[i - 1][1];
    });
    return derived(row);
  });
}

/**
 * Fetches every dataset of `data` for the window {start, end, now}. The window end may lie in the future
 * (`span: {end: day}`): data stops at `now` and the rest of the axis stays empty.
 */
export async function fetchData(hass, data, { start, end, now = Date.now() }, fmt = createFormatter(hass.locale)) {
  const derived = (row) => {
    const d = row.t;
    if (!(d instanceof Date)) return row;
    return {
      ...row,
      hour: d.getHours(),
      day: fmt.day(d),
      weekday: fmt.weekday(d),
      date: new Date(d.getFullYear(), d.getMonth(), d.getDate()),
    };
  };
  const out = {};
  const dateOf = dateFactory();
  const specs = Object.entries(data || {});
  const offsetOf = (s) => parseOffset(s.offset);
  // End of the data in the dataset's own time (before shifting back): never after now.
  const dataEnd = (s) => Math.min(end + offsetOf(s), now);
  // The data ends at now rather than at the window end: the bucket containing now is the latest data.
  const live = (s) => now <= end + offsetOf(s);
  // A dataset `span` is the last part of the data: it ends where the data ends (now, or the window end).
  const windowStart = (s) => {
    const span = s.span ? parseDuration(s.span, null) : null;
    return span ? Math.max(start, addDuration(dataEnd(s) - offsetOf(s), -span)) : start;
  };

  // One history query per offset, covering every dataset with that offset; statistics in parallel with them.
  const groups = new Map();
  for (const [, s] of specs.filter(([, x]) => x.history)) {
    const o = offsetOf(s);
    if (!groups.has(o)) groups.set(o, []);
    groups.get(o).push(s);
  }
  const histories = new Map();
  const statistics = new Map();
  await Promise.all([
    ...[...groups].map(async ([o, group]) => {
      const entityIds = [...new Set(group.flatMap((s) => entitiesOf(s.history).list))];
      const withAttributes = group.some((s) => s.attribute);
      const from = Math.min(...group.map(windowStart)) + o;
      const to = Math.max(...group.map(dataEnd));
      if (!entityIds.length || to <= from) return histories.set(o, {});
      histories.set(o, await hass.callWS({
        type: 'history/history_during_period',
        start_time: new Date(from).toISOString(),
        end_time: new Date(to).toISOString(),
        entity_ids: entityIds,
        minimal_response: !withAttributes,
        no_attributes: !withAttributes,
        significant_changes_only: false,
      }));
    }),
    ...specs.filter(([, s]) => s.statistics && !s.rows && !s.history).map(async ([key, s]) => {
      const s0 = windowStart(s);
      const o = offsetOf(s);
      const e0 = dataEnd(s) - o;
      if (e0 <= s0) return;
      statistics.set(key, await hass.callWS({
        type: 'recorder/statistics_during_period',
        start_time: new Date(s0 + o).toISOString(),
        end_time: new Date(e0 + o).toISOString(),
        statistic_ids: entitiesOf(s.statistics).list,
        period: s.period || 'hour',
        types: [s.stat || 'mean'],
      }));
    }),
  ]);

  for (const [key, spec] of specs) {
    const s0 = windowStart(spec);
    const o = offsetOf(spec);
    const history = histories.get(o) || {};
    // End of the data on the chart's time axis (after shifting back).
    const e0 = dataEnd(spec) - o;
    // `transform`: one expression for all columns, or a map {column: expression}.
    const perColumn = spec.transform && typeof spec.transform === 'object' ? spec.transform : null;
    const transformFor = (column) => expression(perColumn ? perColumn[column] : spec.transform);

    if (spec.rows) {
      out[key] = spec.rows.map((r) => ({ ...r }));
    } else if (spec.history) {
      const { list, columns } = entitiesOf(spec.history);
      // Compressed websocket format: `lu` in seconds, `s` state, `a` attributes. Axis time = time − offset.
      // The query may start earlier than this dataset (another one in the group has a longer span): states before
      // s0 are dropped except the last one, which is the state at s0.
      const raw = (e) => {
        const rows = (history[e] || [])
          .map((p) => ({ t: Math.round((p.lu ?? p.lc) * 1000) - o, s: spec.attribute ? p.a?.[spec.attribute] : p.s }))
          .filter((p) => Number.isFinite(p.t))
          .sort((a, b) => a.t - b.t);
        let first = 0;
        while (first + 1 < rows.length && rows[first + 1].t <= s0) first += 1;
        return rows.slice(first).map((p) => (p.t < s0 ? { ...p, t: s0 } : p));
      };

      if (spec.as === 'intervals') {
        // `when: on` unquoted is a boolean in a YAML-mode dashboard (YAML 1.1).
        const matching = [].concat(spec.when ?? 'on').map((w) => (w === true ? 'on' : w === false ? 'off' : String(w)));
        const rows = [];
        for (const e of list) {
          let open = null;
          const close = (t) => {
            if (t > open.start) rows.push({ start: new Date(open.start), end: new Date(t), state: open.state, entity: e, series: seriesName(hass, spec, e) });
            open = null;
          };
          for (const p of raw(e)) {
            if (p.t > e0) break;
            const state = String(p.s);
            // A change between two matching states (heat → cool) closes one interval and opens the next.
            if (open && String(open.state) !== state) close(p.t);
            if (!open && matching.includes(state)) open = { start: p.t, state: p.s };
          }
          if (open) close(e0);
        }
        out[key] = rows;
        continue;
      }

      const numeric = (e, column) => {
        const fn = transformFor(column);
        // Non-numeric states (unavailable, unknown) and null from `transform` stay null: a gap in the line.
        let points = raw(e).map((p) => [p.t, numberOrNull(parseFloat(p.s))]);
        if (fn) points = points.map(([t, v]) => [t, v === null ? null : numberOrNull(fn(v, { entity: e }))]);
        const r = spec.resample;
        if (r) {
          const every = typeof r === 'object' ? r.every : r;
          const func = typeof r === 'object' ? r.func : 'avg';
          const fill = typeof r === 'object' && 'fill' in r ? r.fill : 'last';
          const step = parseDuration(every, 9e5);
          return resample(points, step > 0 ? step : 9e5, func, s0, e0, { fill, live: live(spec) });
        }
        // Raw history: the last state holds until the data end (now, or the window end), like `resample` does.
        const last = points.at(-1);
        if (last && last[0] < e0 && last[1] !== null) points.push([e0, last[1]]);
        return points;
      };
      if (columns) {
        out[key] = wideRows(Object.entries(columns).map(([column, e]) => [column, numeric(e, column)]), true, dateOf, derived);
      } else {
        out[key] = list.flatMap((e) => numeric(e).map(([t, v]) => derived({ t: dateOf(t), v, entity: e, series: seriesName(hass, spec, e) })));
      }
    } else if (spec.statistics) {
      const { list, columns } = entitiesOf(spec.statistics);
      const stat = spec.stat || 'mean';
      const res = statistics.get(key);
      if (!res) { out[key] = []; continue; }
      const points = (e, column) => {
        const fn = transformFor(column);
        return (res[e] || [])
          .map((p) => [(typeof p.start === 'number' ? p.start : Date.parse(p.start)) - o, p[stat]])
          .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v))
          .map(([t, v]) => [t, fn ? numberOrNull(fn(v, { entity: e })) : v])
          .filter(([, v]) => v !== null);
      };
      if (columns) {
        // Statistics periods line up across entities; a missing period is missing data, not an unchanged state.
        out[key] = wideRows(Object.entries(columns).map(([column, e]) => [column, points(e, column)]), false, dateOf, derived);
      } else {
        out[key] = list.flatMap((e) => points(e).map(([t, v]) => derived({ t: dateOf(t), v, entity: e, series: seriesName(hass, spec, e) })));
      }
    } else {
      out[key] = [];
    }
  }

  // `filter`: an expression over the row (`d`, and `v` for rows with a value); false drops the row.
  for (const [key, spec] of specs) {
    if (!spec.filter || !out[key]) continue;
    // eslint-disable-next-line no-new-func
    const keep = new Function('d', 'v', `return (${String(spec.filter).replace(/^\s*=/, '')});`);
    out[key] = out[key].filter((d) => keep(d, d.v));
  }
  return out;
}
