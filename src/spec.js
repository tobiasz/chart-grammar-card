// Card config + fetched rows → a TanStack Charts definition. No DOM here, so it runs in tests.
//
// Mark entries are one-key objects `{markName: options}` passed 1:1 to the TanStack function of that name.
// A string starting with "=" is a JS expression: in channels it receives `d` (the row), in formats `v` (the value).

import * as tc from '@tanstack/charts';
import { d3AreaXCurve } from '@tanstack/charts/d3/area-x';
import { d3Curve } from '@tanstack/charts/d3/shape';
import { decorative } from '@tanstack/charts/mark/decorative';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scaleOrdinal } from '@tanstack/charts/scales/ordinal';
import { scalePoint } from '@tanstack/charts/scales/point';
import { scaleUtc } from '@tanstack/charts/scales/time';
import { tooltip } from '@tanstack/charts/tooltip';
import {
  curveBasis, curveCatmullRom, curveMonotoneX, curveMonotoneY, curveNatural, curveStep, curveStepAfter, curveStepBefore,
} from 'd3-shape';
import { createFormatter } from './format.js';

const own = (o, k) => o != null && typeof o === 'object' && Object.hasOwn(o, k);
const ownGet = (o, k) => (own(o, k) ? o[k] : undefined);
const dict = (entries) => Object.assign(Object.create(null), entries);
const isExpr = (v) => typeof v === 'string' && v.trimStart().startsWith('=');

// ---------------------------------------------------------------------------------------------------------------
// Local-time scale: the elapsed-time mapping of TanStack's compact scaleUtc (time-zone independent), with ticks
// and `nice` on the local calendar: hours aligned to local midnight, days at local midnight, weeks on Monday.
// (TanStack's scaleUtc follows the UTC calendar: in Warsaw a 24 h axis gets 01:00, 07:00… and never 00:00.)

const UNIT_MS = { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6 };
const TIME_INTERVALS = [
  ['second', 1], ['second', 5], ['second', 15], ['second', 30], ['minute', 1], ['minute', 5], ['minute', 15],
  ['minute', 30], ['hour', 1], ['hour', 3], ['hour', 6], ['hour', 12], ['day', 1], ['day', 2], ['week', 1],
  ['month', 1], ['month', 3], ['year', 1],
];

// 1, 2 or 5 × 10^k closest to x (the multiples TanStack and d3 use for numeric ticks).
function niceStep(x) {
  const e = 10 ** Math.floor(Math.log10(x));
  const m = x / e;
  return (m >= Math.sqrt(50) ? 10 : m >= Math.sqrt(10) ? 5 : m >= Math.sqrt(2) ? 2 : 1) * e;
}

function timeInterval(start, stop, count) {
  if (!(count > 0) || !Number.isFinite(count) || !(stop > start)) return undefined;
  const target = (stop - start) / count;
  if (target < 1e3) return ['millisecond', Math.max(1, niceStep(target))];
  if (target >= UNIT_MS.year) return ['year', Math.max(1, niceStep(target / UNIT_MS.year))];
  let previous = TIME_INTERVALS[0];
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
function startOf(d, unit) {
  const ms = d.getMilliseconds();
  switch (unit) {
    case 'year': d.setMonth(0, 1); d.setHours(0, 0, 0, 0); break;
    case 'month': d.setDate(1); d.setHours(0, 0, 0, 0); break;
    case 'week': d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); d.setHours(0, 0, 0, 0); break;
    case 'day': d.setHours(0, 0, 0, 0); break;
    case 'hour': d.setTime(d.getTime() - d.getMinutes() * 6e4 - d.getSeconds() * 1e3 - ms); break;
    case 'minute': d.setTime(d.getTime() - d.getSeconds() * 1e3 - ms); break;
    case 'second': d.setTime(d.getTime() - ms); break;
    default:
  }
  return d;
}

// n local units later (calendar arithmetic for days and longer, so DST days stay aligned), then floored again.
function addUnits(d, unit, n) {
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
function field(d, unit) {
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

export function localTimeTicks(start, stop, count) {
  const interval = timeInterval(start, stop, count);
  if (!interval) return start === stop && Number.isFinite(start) ? [new Date(start)] : [];
  const [unit, step] = interval;
  const out = [];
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

function floorTime(t, [unit, step]) {
  if (unit === 'millisecond') return Math.floor(t / step) * step;
  const d = startOf(new Date(t), unit);
  for (let guard = 0; field(d, unit) % step && guard < 10000; guard += 1) addUnits(d, unit, -1);
  return d.getTime();
}

function ceilTime(t, interval) {
  const floor = floorTime(t, interval);
  if (floor >= t) return floor;
  const [unit, step] = interval;
  if (unit === 'millisecond') return floor + step;
  const d = new Date(floor);
  do addUnits(d, unit, 1); while (field(d, unit) % step && d.getTime() < 864e13);
  return d.getTime();
}

/** Local-time scale factory (TanStack scale contract). `format` is its default tick label. */
export function scaleTime(format) {
  const label = format || ((d) => {
    const midnight = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
    const f = createFormatter();
    return midnight ? f.day(d) : f.time(d);
  });
  const wrap = (s) => {
    const copy = s.copy;
    const extent = () => {
      const [a, b] = s.domain().map(Number);
      return [Math.min(a, b), Math.max(a, b), b < a];
    };
    return Object.assign(s, {
      ticks(count = 10) {
        const [lo, hi, reversed] = extent();
        const ticks = localTimeTicks(lo, hi, count);
        return reversed ? ticks.reverse() : ticks;
      },
      nice(count = 10) {
        const [lo, hi, reversed] = extent();
        const interval = timeInterval(lo, hi, count);
        if (!interval) return s;
        const a = floorTime(lo, interval);
        const b = ceilTime(hi, interval);
        s.domain(reversed ? [b, a] : [a, b]);
        return s;
      },
      tickFormat: () => label,
      copy: () => wrap(copy()),
    });
  };
  // A factory (no `copy`), so TanStack infers the domain from the data.
  return () => wrap(scaleUtc());
}

// Linear scale whose default tick labels follow the Home Assistant number format ("0,5 1,0 1,5" in Polish), with
// the decimals of the tick step, like TanStack's own toFixed labels.
export function scaleLinearLocale(fmt = createFormatter()) {
  const wrap = (s) => {
    const copy = s.copy;
    s.copy = () => wrap(copy());
    s.tickFormat = (count = 10) => {
      const ticks = s.ticks(count);
      const step = ticks.length > 1 ? Math.abs(Number(ticks[1]) - Number(ticks[0])) : 0;
      if (!(step > 0)) return (v) => fmt.number(v, 6);
      const decimals = step < 1 ? Math.min(20, Math.max(0, -Math.floor(Math.log10(Number(step.toPrecision(12)))))) : 0;
      return (v) => fmt.fixed(v, decimals);
    };
    return s;
  };
  return () => wrap(scaleLinear());
}

export const HELPERS = {
  decorative, d3AreaXCurve, d3Curve, scaleBand, scaleLinear, scaleOrdinal, scalePoint, scaleTime: scaleTime(), scaleUtc,
  tooltip,
};

export const DEFAULT_THEME = {
  foreground: '#6b7280',
  muted: '#9ca3af',
  grid: 'rgba(127, 127, 127, 0.18)',
  background: 'transparent',
  palette: tc.defaultChartTheme.palette,
};

const CURVES = dict({
  linear: undefined, smooth: curveMonotoneX, monotone: curveMonotoneX, 'monotone-x': curveMonotoneX,
  'monotone-y': curveMonotoneY, step: curveStepAfter, 'step-after': curveStepAfter, 'step-before': curveStepBefore,
  'step-middle': curveStep, basis: curveBasis, natural: curveNatural, 'catmull-rom': curveCatmullRom,
});
// Marks whose TanStack options take a curve, and the adapter their curve type needs (see the mark .d.ts files).
const CURVE_MARKS = dict({
  lineY: d3Curve, lineX: d3Curve, areaY: d3Curve, link: d3Curve, ridgelineY: d3Curve, ridgelineX: d3Curve,
  violinX: d3Curve, areaX: d3AreaXCurve, violinY: d3AreaXCurve,
});

const SCALE_TYPES = ['time', 'utc', 'linear', 'band', 'point'];
// Default y tick spacing in px. TanStack's default (1 tick per 48 px, at least 2) leaves 2 ticks on the default
// 180 px card (120 px plot with a legend), and `nice` with 2 ticks can double the range (−1.7…6.1 → −10…10).
// With 1 tick per 30 px that plot gets 4 ticks and −2…8.
const Y_TICK_SPACING = 30;
// `nice` count when the y axis is hidden (sparklines): rounding independent of the plot size.
const HIDDEN_AXIS_NICE = 5;
// Cards lower than the default 180 px have plots of 2–3 ticks even at Y_TICK_SPACING: round with 4 instead.
const SMALL_CARD_HEIGHT = 180;
const SMALL_CARD_NICE = 4;

// Marks available from YAML: TanStack functions taking (rows, options). `crosshair` and `frame` take no data.
export const MARKS = [
  'areaX', 'areaY', 'arrow', 'bandX', 'bandY', 'barX', 'barY', 'boxX', 'boxY', 'cell', 'differenceX', 'differenceY',
  'dodgeX', 'dodgeY', 'dot', 'hexagon', 'lineX', 'lineY', 'linearRegressionX', 'linearRegressionY', 'link', 'rect',
  'ridgelineX', 'ridgelineY', 'ruleX', 'ruleY', 'text', 'tickX', 'tickY', 'vector', 'violinX', 'violinY', 'waffleX',
  'waffleY',
];
const DATALESS = ['crosshair', 'frame'];
// Marks that would merge in the grouped tooltip without a `z` (group null): they get one automatically.
const SERIES_MARKS = ['lineY', 'lineX', 'areaY', 'areaX', 'dot', 'differenceY', 'differenceX'];
// Series marks over x whose missing series the grouped tooltip fills in step-wise (see _tooltip).
const FILL_MARKS = ['lineY', 'areaY', 'dot'];
// Marks that never join the color scale through `label`.
const NO_LABEL_COLOR = ['ruleX', 'ruleY', 'tickX', 'tickY', 'text', 'frame'];
// Card options TanStack does not know: removed before the mark is created.
const CARD_OPTIONS = ['data', 'values', 'curve', 'gradient', 'decorative', 'unit', 'precision', 'label', 'tooltip'];
// Marks whose numeric x/y means categories (band scale) by default.
const CATEGORY_MARKS = ['cell', 'barY', 'barX', 'bandX', 'bandY', 'tickX', 'tickY'];

// `layout: group` / `{group: {padding: 0.2}}` / `{stack: {…}}` → TanStack group() / stack().
function layout(v) {
  if (v === 'group' || v === 'stack') return tc[v]();
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const [name, options] = Object.entries(v)[0] || [];
    if (name === 'group' || name === 'stack') return tc[name](options || {});
  }
  return v;
}

function hexToRgb(hex) {
  const x = hex.replace('#', '');
  const parts = x.length === 3 ? x.split('').map((c) => c + c) : [x.slice(0, 2), x.slice(2, 4), x.slice(4, 6)];
  return parts.map((c) => parseInt(c, 16));
}

// Continuous color scale without d3-scale: linear RGB interpolation between the `range` stops (hex colors).
export function continuousColor(range, domain) {
  const stops = range.map(hexToRgb);
  return {
    id: 'continuous',
    resolve({ values }) {
      const numbers = values.map(Number).filter(Number.isFinite);
      // Magnitude starts at zero (like a bar axis) unless `domain` says otherwise.
      const [min, max] = domain || [Math.min(0, ...numbers), Math.max(...numbers)];
      const map = (v) => {
        const n = Number(v);
        if (v == null || !Number.isFinite(n)) return 'transparent';
        const t = max > min ? Math.min(1, Math.max(0, (n - min) / (max - min))) : 0;
        const pos = t * (stops.length - 1);
        const i = Math.min(stops.length - 2, Math.floor(pos));
        const u = pos - i;
        const a = stops[i];
        const b = stops[i + 1] || a;
        return `rgb(${a.map((c, k) => Math.round(c + (b[k] - c) * u)).join(', ')})`;
      };
      return { type: 'linear', kind: 'continuous', domain: [min, max], range, map };
    },
  };
}

export class ChartBuilder {
  /**
   * @param {object} o
   * @param {object} o.config   card config
   * @param {object} o.data     rows per dataset (from fetchData)
   * @param {object} o.range    window {start, end, now}
   * @param {object} o.hass     Home Assistant object (states, locale)
   * @param {object} [o.theme]  TanStack theme tokens (the card reads them from CSS variables)
   * @param {object} [o.customMarks] name → (rows, options, ctx) => mark
   */
  constructor({ config, data, range, hass, theme = DEFAULT_THEME, customMarks = {} }) {
    this.config = config;
    this.data = data || {};
    this.range = range;
    this.hass = hass || { states: {} };
    this.fmt = createFormatter(this.hass.locale);
    this.num = (v, p) => this.fmt.number(v, p);
    this.theme = { ...theme, ...(config.theme || {}) };
    this.customMarks = customMarks || {};
    this.descriptions = dict();
    this.order = [];
    this.focus = undefined;
    // Time tick labels: times; in windows over 2 days the date at midnight ("4.12 12:00 5.12", not "4.12 4.12").
    const midnight = (d) => d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
    this.timeTick = (d) => (midnight(d) && this._longWindow() ? this.fmt.day(d) : this.fmt.time(d));
    // Local time ticks labelled like the card's axis; numeric ticks in the user's number format.
    this.scaleTime = scaleTime(this.timeTick);
    this.scaleLinear = scaleLinearLocale(this.fmt);
    this.helpers = { ...HELPERS, scaleTime: this.scaleTime };
  }

  _scaleFactory(type) {
    switch (type) {
      case 'time': return this.scaleTime;
      case 'utc': return scaleUtc;
      case 'linear': return this.scaleLinear;
      case 'band': return scaleBand;
      case 'point': return scalePoint;
      default: throw new Error(`unknown scale type "${type}" (${SCALE_TYPES.join(', ')})`);
    }
  }

  /** The TanStack definition for the whole card. */
  build() {
    const c = this.config;
    if (c.definition) return this._jsDefinition();
    if (c.facet) return this._facet();
    return tc.defineChart(this._spec(this.data));
  }

  _expr(text, args) {
    const code = String(text).replace(/^\s*=/, '');
    try {
      // eslint-disable-next-line no-new-func
      return new Function(...args, 'fmt', `return (${code});`);
    } catch (e) {
      throw new Error(`invalid expression "${code}": ${e.message}`);
    }
  }

  // "= expression" → channel accessor (d, ctx); anything else unchanged.
  _channel(v) {
    if (typeof v !== 'string' || !v.trimStart().startsWith('=')) return v;
    const f = this._expr(v, ['d', 'ctx', 'hass']);
    return (d, ctx) => f(d, ctx, this.hass, this.num);
  }

  // Axis / legend format: "= expression" with `v`, a time pattern ("HH:mm"), or {unit, precision}.
  _format(v, fallback) {
    if (v == null) return fallback;
    if (typeof v === 'string' && v.trimStart().startsWith('=')) {
      const f = this._expr(v, ['v']);
      return (x) => String(f(x, this.num));
    }
    if (typeof v === 'string') return this.fmt.pattern(v);
    if (typeof v === 'object') return (x) => `${this.num(x, v.precision ?? 1)}${v.unit ? ` ${v.unit}` : ''}`;
    return fallback;
  }

  _defaultDataset() {
    return Object.keys(this.config.data || {})[0];
  }

  _longWindow() {
    return this.range && this.range.end - this.range.start > 2 * 864e5;
  }

  // Rows for a mark: a dataset name, literal rows, or `values` (e.g. thresholds for ruleY).
  _rows(o, data) {
    // `values: "= [Number(hass.states['input_number.x'].state)]"`: rows computed from current states.
    if (typeof o.values === 'string' && o.values.trimStart().startsWith('=')) {
      return [].concat(this._expr(o.values, ['hass', 'range'])(this.hass, this.range, this.num));
    }
    if (o.values !== undefined) return [].concat(o.values);
    if (Array.isArray(o.data)) return o.data;
    const key = o.data ?? this._defaultDataset();
    if (!own(data, key)) throw new Error(`no dataset "${key}" in data:`);
    return data[key];
  }

  // Dataset name of a mark (null for literal rows and `values`).
  _datasetKey(o) {
    if (typeof o.data === 'string') return o.data;
    return o.values === undefined && !Array.isArray(o.data) ? this._defaultDataset() ?? null : null;
  }

  // True for datasets fetched from Home Assistant (history / statistics), whose rows carry derived fields.
  _fetched(key) {
    const spec = key == null ? undefined : ownGet(this.config.data, key);
    return Boolean(spec && (spec.history || spec.statistics));
  }

  // Field labels and units of a dataset (for the tooltip), from the config and entity attributes.
  _datasetMeta(key) {
    const spec = ownGet(this.config.data, key) || {};
    const source = spec.history || spec.statistics;
    const state = (e) => ownGet(this.hass.states, e);
    const meta = { labels: dict(), units: dict(), unit: spec.unit };
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [column, e] of Object.entries(source)) {
        meta.labels[column] = ownGet(spec.names, column) || column;
        meta.units[column] = ownGet(spec.units, column) ?? spec.unit ?? state(e)?.attributes?.unit_of_measurement;
      }
    } else if (source) {
      const e = [].concat(source)[0];
      meta.unit = spec.unit ?? (spec.attribute ? undefined : state(e)?.attributes?.unit_of_measurement);
    }
    return meta;
  }

  // Field name of a channel given as plain text (not an expression, not `full`), else null.
  static _field(v) {
    return typeof v === 'string' && v !== 'full' && !isExpr(v) ? v : null;
  }

  // Channel value of a row: a field, an "=" expression or a function.
  _accessor(v) {
    const fieldName = ChartBuilder._field(v);
    if (fieldName) return (d) => (d == null ? undefined : d[fieldName]);
    if (isExpr(v)) {
      const f = this._channel(v);
      return (d) => f(d, {});
    }
    if (typeof v === 'function') return (d) => v(d, {});
    return null;
  }

  // Automatic series names for marks without `z` (see _spec). A name used by two datasets is suffixed with the
  // dataset ("Outdoor · today", "Outdoor · yesterday"), so their lines get their own color and tooltip line.
  _autoNamer(entries, data) {
    const owners = new Map();
    const marks = [];
    entries.forEach((entry, i) => {
      const [name, raw] = Object.entries(entry || {})[0] || [];
      if (!SERIES_MARKS.includes(name) || !raw || raw.z !== undefined) return;
      let rows;
      try { rows = this._rows(raw, data); } catch { return; }
      const id = raw.id || `m${i}`;
      const key = this._datasetKey(raw);
      const meta = key ? this._datasetMeta(key) : { labels: dict() };
      const valueField = ChartBuilder._field(raw[name.endsWith('X') ? 'x' : 'y']);
      const fallback = String((valueField && meta.labels[valueField]) ?? key ?? id);
      const series = [...new Set(rows.map((r) => r && r.series).filter((s) => s != null && s !== ''))].map(String);
      const owner = key ?? `#${id}`;
      marks.push({ id, label: raw.label, series, fallback, owner });
      if (raw.label !== undefined) return;
      for (const s of series.length ? series : [fallback]) {
        if (!owners.has(s)) owners.set(s, new Set());
        owners.get(s).add(owner);
      }
    });
    const byId = new Map(marks.map((m) => [m.id, m]));
    const seriesOf = (d) => (d && d.series != null && d.series !== '' ? String(d.series) : null);
    return (id) => {
      const m = byId.get(id);
      if (!m) return null;
      if (m.label !== undefined) {
        const label = String(m.label);
        if (m.series.length < 2) return () => label;
        return (d) => (seriesOf(d) ? `${label} · ${seriesOf(d)}` : label);
      }
      const unique = (s) => (owners.get(s)?.size > 1 ? `${s} · ${m.owner.replace(/^#/, '')}` : s);
      const base = unique(m.series.length === 1 ? m.series[0] : m.fallback);
      return (d) => (seriesOf(d) ? unique(seriesOf(d)) : base);
    };
  }

  _spec(data, { faceted } = {}) {
    const c = this.config;
    const gradients = [];
    const marks = [];
    const full = { x: false, y: false };
    this.descriptions = dict();
    this.order = [];
    const entries = c.marks || [];
    const autoName = this._autoNamer(entries, data);
    entries.forEach((entry, i) => {
      const [name, raw] = Object.entries(entry || {})[0] || [];
      if (!name) return;
      const o = { ...(raw || {}) };
      const id = o.id || `m${i}`;
      o.id = id;
      if (DATALESS.includes(name)) {
        marks.push(tc[name](this._markOptions(o)));
        return;
      }
      const registered = ownGet(this.customMarks, name);
      const custom = typeof registered === 'function' ? registered : undefined;
      if (!custom && !MARKS.includes(name)) throw new Error(`unknown mark "${name}"`);
      const rows = this._rows(o, data);
      const key = this._datasetKey(o);
      const meta = key ? this._datasetMeta(key) : { labels: dict(), units: dict() };

      // Full height / width: a rect or band across the whole plot on a hidden 0–1 scale.
      for (const axis of ['x', 'y']) {
        if (o[axis] === 'full') {
          delete o[axis];
          o[`${axis}1`] = () => 0;
          o[`${axis}2`] = () => 1;
          o[`${axis}Scale`] = `_full_${axis}`;
          full[axis] = true;
        }
      }
      if (o.curve !== undefined) {
        const adapter = custom ? d3Curve : ownGet(CURVE_MARKS, name);
        if (!adapter) {
          throw new Error(`mark "${name}" has no curve option; curve works on ${Object.keys(CURVE_MARKS).join(', ')}`);
        }
        if (typeof o.curve === 'string' && !own(CURVES, o.curve)) {
          throw new Error(`unknown curve "${o.curve}" (${Object.keys(CURVES).join(', ')})`);
        }
        const curve = typeof o.curve === 'string' ? CURVES[o.curve] : o.curve;
        o._curve = curve ? adapter(curve) : undefined;
      }
      // Automatic `z` (series identity: color, legend entry and tooltip line), see _autoNamer: the label, or the
      // entity name (`series`), or the field / dataset name; with several entities "label · series".
      let seriesName = null;
      if (SERIES_MARKS.includes(name) && o.z === undefined) {
        seriesName = autoName(id);
        if (seriesName) o.z = seriesName;
      } else if (o.label !== undefined && o.z === undefined && o.color === undefined && !NO_LABEL_COLOR.includes(name)) {
        // A label without a color channel puts the mark in the color scale (and legend) under that label.
        const label = o.label;
        o.z = () => label;
      }
      if (o.gradient && (name === 'areaY' || name === 'areaX')) {
        const g = o.gradient;
        const [from, to] = Array.isArray(g) ? g : typeof g === 'object' ? [g.from ?? 0.45, g.to ?? 0.02] : [0.45, 0.02];
        const color = (typeof o.fill === 'string' && !o.fill.startsWith('url(') && o.fill) || o.stroke
          || this.theme.palette[i % this.theme.palette.length];
        const gid = `g_${id}`;
        const stops = [{ offset: 0, color, opacity: to }, { offset: 1, color, opacity: from }];
        gradients.push(name === 'areaY' ? { id: gid, y1: 1, y2: 0, stops } : { id: gid, x1: 0, x2: 1, stops });
        o.fill = `url(#${gid})`;
        o.fillOpacity = 1;
      }
      const entities = new Set(rows.map((r) => r && r.series).filter((s) => s != null && s !== ''));
      this.descriptions[id] = {
        name, o: raw || {}, meta, label: o.label, unit: o.unit, precision: o.precision, tip: o.tooltip, seriesName,
        several: entities.size > 1,
        rows, x: this._accessor(o.x), y: this._accessor(o.y), z: o.z === undefined ? null : this._accessor(o.z),
      };
      if (!this.order.includes(id)) this.order.push(id);
      const options = this._markOptions(o);
      let mark = custom ? custom(rows, options, { tc, helpers: this.helpers, hass: this.hass }) : tc[name](rows, options);
      if (o.decorative) mark = decorative(mark);
      marks.push(mark);
    });

    const grouped = !faceted && c.focus !== 'nearest' && entries.some((e) => SERIES_MARKS.includes(Object.keys(e || {})[0]));
    const spec = {
      marks,
      gradients,
      clip: c.clip ?? true,
      theme: this.theme,
      scales: this._scales(data, full, faceted),
      ...(c.guides === false ? { guides: false } : {}),
      ...(c.margin !== undefined ? { margin: c.margin } : {}),
    };
    if (c.color) spec.color = this._color(c.color);
    this.focus = faceted ? undefined : c.focus ?? (grouped ? 'group-x' : undefined);
    if (c.tooltip !== false && !faceted) {
      if (this.focus) spec.focus = this.focus;
      if (this.focus === 'group-x') spec.maxFocusDistance = Number.POSITIVE_INFINITY;
      spec.tooltip = this._tooltip();
    }
    return spec;
  }

  // Mark options for TanStack: without card options, with "=" channels turned into functions.
  _markOptions(o) {
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      if (CARD_OPTIONS.includes(k) || k === '_curve') continue;
      out[k] = k === 'layout' ? layout(v) : this._channel(v);
    }
    if (o._curve) out.curve = o._curve;
    return out;
  }

  // Sample of the axis field from the first mark that uses it: picks the default scale.
  _sample(axis, data) {
    for (const entry of this.config.marks || []) {
      const [name, o] = Object.entries(entry || {})[0] || [];
      if (!o || DATALESS.includes(name)) continue;
      const field = [o[axis], o[`${axis}1`], o[`${axis}2`]].map(ChartBuilder._field).find(Boolean);
      if (!field) continue;
      let rows;
      try { rows = this._rows(o, data); } catch { continue; }
      const values = rows.map((r) => r && r[field]).filter((v) => v != null);
      if (values.length) return { name, field, values, key: this._datasetKey(o) };
    }
    return null;
  }

  // Every number on an axis: the axis fields of all marks and numeric `values` (thresholds).
  _axisValues(axis, data) {
    const out = [];
    for (const entry of this.config.marks || []) {
      const [name, o] = Object.entries(entry || {})[0] || [];
      if (!o || DATALESS.includes(name)) continue;
      let rows;
      try { rows = this._rows(o, data); } catch { continue; }
      const fields = [o[axis], o[`${axis}1`], o[`${axis}2`]].map(ChartBuilder._field).filter(Boolean);
      for (const r of rows) {
        if (typeof r === 'number' && fields.length === 0 && name.endsWith(axis.toUpperCase())) out.push(r);
        else if (r && typeof r === 'object') for (const f of fields) if (Number.isFinite(r[f])) out.push(r[f]);
      }
    }
    return out;
  }

  // Full category domain for the derived fields of fetched rows (history / statistics): every hour, every weekday
  // from Monday, every local day the window touches (a rolling 7 d window that does not start at midnight touches
  // 8 days), with or without data. Fields of `rows` / `values` / literal data are the user's own values.
  _derivedDomain(sample) {
    if (!this._fetched(sample.key)) return null;
    const { field } = sample;
    if (field === 'hour') return [...Array(24).keys()];
    if (field === 'weekday') {
      // 2024-01-01 was a Monday: weeks start on Monday.
      return [...Array(7).keys()].map((i) => this.fmt.weekday(new Date(2024, 0, 1 + i, 12)));
    }
    if (field === 'day' && this.range) {
      const out = [];
      const d = new Date(this.range.start);
      d.setHours(0, 0, 0, 0);
      for (; d.getTime() < this.range.end; d.setDate(d.getDate() + 1)) out.push(this.fmt.day(d));
      return out;
    }
    return null;
  }

  _scales(data, full, faceted) {
    const c = this.config;
    const yaml = c.scales || {};
    const scale = (axis) => {
      const y = yaml[axis];
      if (y === null || y === false) return null;
      const s = { ...(y || {}) };
      const sample = this._sample(axis, data);
      const first = sample && sample.values[0];
      const categories = sample && (typeof first === 'string' || (CATEGORY_MARKS.includes(sample.name) && typeof first === 'number'
        && !(axis === 'y' && sample.name === 'barY') && !(axis === 'x' && sample.name === 'barX')));
      const type = s.type || (first instanceof Date ? 'time' : categories ? 'band' : 'linear');
      const factory = this._scaleFactory(type);
      const temporal = type === 'time' || type === 'utc';
      let domain = s.domain;
      if (!domain && temporal && this.range && axis === 'x') domain = [new Date(this.range.start), new Date(this.range.end)];
      if (domain && temporal) domain = domain.map((d) => (d instanceof Date ? d : new Date(d)));
      // `domain: [0, null]` (end from the data) or `["= min - 5", "= max + 5"]` (expressions over the data extent).
      if (domain && type === 'linear' && domain.some((d) => d === null || typeof d === 'string')) {
        const values = this._axisValues(axis, data);
        const min = values.length ? Math.min(...values) : 0;
        const max = values.length ? Math.max(...values) : 1;
        domain = domain.map((d, i) => {
          if (d === null) return i === 0 ? min : max;
          if (typeof d === 'string') return Number(this._expr(d, ['min', 'max'])(min, max, this.num));
          return d;
        });
      }
      if (!domain && (type === 'band' || type === 'point') && sample) {
        const derived = this._derivedDomain(sample);
        // Values outside the derived slots (should not happen) still get a slot rather than vanishing.
        if (derived) domain = [...derived, ...new Set(sample.values.filter((v) => !derived.includes(v)))];
      }
      // Numeric categories ascending, not in first-seen order.
      if (!domain && (type === 'band' || type === 'point') && sample) {
        const unique = [...new Set(sample.values)];
        domain = typeof unique[0] === 'number' ? unique.sort((a, b) => a - b) : unique;
      }
      if (!domain && faceted && axis === 'y' && sample && type === 'linear') {
        const rows = ownGet(this.data, c.facet.data ?? this._defaultDataset()) || [];
        const values = rows.map((r) => r[sample.field]).filter(Number.isFinite);
        if (values.length) domain = [Math.min(...values), Math.max(...values)];
      }
      // A fixed domain needs a configured scale instance: a bare factory tells TanStack to infer from the data.
      let instance = null;
      if (domain || s.padding !== undefined) {
        instance = factory();
        if (domain) instance = instance.domain(domain);
        if (s.padding !== undefined && instance.padding) instance = instance.padding(s.padding);
      }
      const out = { scale: instance || factory };
      out.axis = this._axis(s, type, axis);
      if (type === 'linear') out.nice = this._nice(s, out.axis, axis);
      else if (s.nice !== undefined) out.nice = s.nice;
      if (axis === 'y' && type === 'linear') out.grid = s.grid ?? true;
      else if (s.grid !== undefined) out.grid = s.grid;
      for (const k of ['reverse', 'side', 'channel', 'viewport']) if (s[k] !== undefined) out[k] = s[k];
      return out;
    };
    const scales = { x: scale('x'), y: scale('y') };
    if (full.x) scales._full_x = { channel: 'x', scale: scaleLinear().domain([0, 1]), axis: false };
    if (full.y) scales._full_y = { channel: 'y', scale: scaleLinear().domain([0, 1]), axis: false };
    for (const [name, s] of Object.entries(yaml)) {
      if (name === 'x' || name === 'y' || !s) continue;
      const type = s.type || 'linear';
      const factory = this._scaleFactory(type);
      const channel = s.channel || 'y';
      const axis = this._axis(s, type, channel);
      scales[name] = {
        channel,
        scale: s.domain ? factory().domain(s.domain) : factory,
        axis,
        ...(s.side ? { side: s.side } : {}),
        ...(type === 'linear' ? { nice: this._nice(s, axis, channel) } : {}),
      };
    }
    return scales;
  }

  // Tick policy from YAML: `ticks: 5` or `axis: {ticks: {count | spacing | values}}`.
  static _authoredTicks(s) {
    const t = s.axis && typeof s.axis === 'object' ? s.axis.ticks : undefined;
    return typeof s.ticks === 'number'
      || Boolean(t && typeof t === 'object' && (t.count !== undefined || t.spacing !== undefined || t.values !== undefined));
  }

  // Default `nice` of a linear scale: on, rounded with the tick count of the axis (see Y_TICK_SPACING), so the
  // domain ends on ticks. A hidden axis (sparkline) or a low card rounds with a fixed count instead: few ticks
  // would round loosely (2 ticks can double the range).
  _nice(s, axis, channel) {
    if (s.nice !== undefined && s.nice !== true) return s.nice;
    if (axis === false || this.config.guides === false) return HIDDEN_AXIS_NICE;
    if (channel === 'y' && !ChartBuilder._authoredTicks(s) && (Number(this.config.height) || 180) < SMALL_CARD_HEIGHT) {
      return SMALL_CARD_NICE;
    }
    return true;
  }

  _axis(s, type, channel) {
    if (s.axis === false) return false;
    const a = typeof s.axis === 'object' && s.axis ? { ...s.axis } : {};
    if (a.ticks === false) {
      if (s.label) a.label = s.label;
      return a;
    }
    const ticks = { ...(a.ticks || {}) };
    if (typeof s.ticks === 'number') ticks.count = s.ticks;
    const format = this._format(ticks.format ?? s.format, null);
    if (format) ticks.format = format;
    else delete ticks.format;
    if (type === 'time' && !ticks.format) ticks.format = this.timeTick;
    // Denser y ticks than TanStack's default, so `nice` rounds to a tight domain (see Y_TICK_SPACING).
    if (channel === 'y' && type === 'linear' && (s.nice === undefined || s.nice === true) && !ChartBuilder._authoredTicks(s)) {
      ticks.spacing = Y_TICK_SPACING;
    }
    if (Object.keys(ticks).length) a.ticks = ticks;
    if (s.label) a.label = s.label;
    if (a.tickLabels && typeof a.tickLabels === 'object') {
      a.tickLabels = Object.fromEntries(Object.entries(a.tickLabels).map(([k, v]) => [k, this._channel(v)]));
    }
    return Object.keys(a).length ? a : undefined;
  }

  _color(k) {
    const out = {};
    const continuous = k.type === 'continuous' || k.type === 'sequential';
    if (continuous) out.resolver = continuousColor(k.range || ['#1e1b4b', '#8b7cf6', '#fbbf24'], k.domain);
    else {
      if (k.domain) out.domain = k.domain;
      if (k.range) out.range = k.range;
    }
    if (k.legend) {
      const l = typeof k.legend === 'object' ? { ...k.legend } : {};
      l.format = this._format(l.format, undefined) || ((v) => this.num(v, k.precision ?? 1));
      out.legend = continuous ? tc.colorGradientLegend(l) : tc.colorLegend(l);
    }
    return out;
  }

  // at('dataset', 'field'): the dataset's value at time x (last row with t <= x); for intervals (`as: intervals`)
  // the interval row containing x, or null.
  _at(x) {
    return (key, field = 'v') => {
      const rows = ownGet(this.data, key) || [];
      const t = x instanceof Date ? x.getTime() : x;
      if (rows.length && rows[0] && rows[0].start instanceof Date) {
        return rows.find((r) => r.start.getTime() <= t && t < r.end.getTime()) || null;
      }
      let last = null;
      for (const r of rows) {
        if (!r || !(r.t instanceof Date) || r.t.getTime() > t) break;
        last = r;
      }
      return last ? ownGet(last, field) ?? null : null;
    };
  }

  // Rows of a series mark per series (z value, first-seen order), sorted by x: for the step-wise tooltip lookup.
  static _seriesRows(desc) {
    if (desc.groups) return desc.groups;
    const groups = new Map();
    for (const d of desc.rows || []) {
      if (!d || typeof d !== 'object') continue;
      const x = desc.x ? desc.x(d) : undefined;
      const t = x instanceof Date ? x.getTime() : x;
      if (typeof t !== 'number' || !Number.isFinite(t)) continue;
      const k = desc.z ? desc.z(d) : null;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push({ t, d });
    }
    for (const list of groups.values()) list.sort((a, b) => a.t - b.t);
    desc.groups = groups;
    return groups;
  }

  /**
   * The card's tooltip: a heading (time, or `tooltip.title`) and one line per series.
   * With `fill` (grouped focus), series marks that have no point at the hovered x (raw history of several
   * entities changes at different times) add their value at that x, step-wise: the last row with x <= hovered x.
   */
  _tooltip({ fill = this.focus === 'group-x' } = {}) {
    const c = this.config;
    const options = typeof c.tooltip === 'object' && c.tooltip ? c.tooltip : {};
    const title = options.title ? this._expr(options.title, ['x', 'points', 'hass', 'data', 'at']) : null;
    const descriptions = this.descriptions;
    const order = [...this.order];
    // Points of composite marks carry a suffixed markId: "m0:primary" (difference), "facet-0:…:m0" (facet).
    const descId = (id) => [String(id), String(id).split(':').pop(), String(id).split(':')[0]].find((k) => own(descriptions, k));
    const describe = (id) => {
      const k = descId(id);
      return k === undefined ? undefined : descriptions[k];
    };
    // A point of a mark the card did not build (the `definition` escape hatch): its group and value.
    const generic = (p) => {
      const v = typeof p.yValue === 'number' ? p.yValue : typeof p.xValue === 'number' ? p.xValue : p.yValue;
      if (v == null || typeof v === 'object') return null;
      const value = typeof v === 'number' ? this.num(v, 1) : String(v);
      // Without `z` a point has no group, and its groupLabel is just the mark id.
      const g = p.group != null ? p.groupLabel ?? p.group : null;
      return g != null && g !== '' ? `${g}: ${value}` : value;
    };
    const line = (p) => {
      const desc = describe(p.markId);
      if (!desc) return generic(p);
      if (desc.tip === false) return null;
      const d = p.datum;
      if (typeof desc.tip === 'string') return String(this._expr(desc.tip, ['d', 'p', 'hass'])(d, p, this.hass, this.num));
      const { o, meta } = desc;
      // `precision: {bought: 0, sold: 2}`: decimals per series (by `series` or label).
      const precision = typeof desc.precision === 'object' && desc.precision !== null
        ? ownGet(desc.precision, d && d.series) ?? ownGet(desc.precision, desc.label) ?? 1
        : desc.precision ?? 1;
      const fields = (names) => names.filter((n) => ChartBuilder._field(o[n]));
      const withUnit = (field, v) => {
        const unit = desc.unit ?? (field != null ? meta.units[field] : undefined) ?? meta.unit;
        return `${this.num(v, precision)}${unit ? ` ${unit}` : ''}`;
      };
      if (desc.name === 'differenceY' || desc.name === 'differenceX') {
        const [a, b] = desc.name === 'differenceY' ? ['y2', 'y1'] : ['x2', 'x1'];
        return fields([a, b]).map((n) => `${meta.labels[o[n]] || o[n]}: ${withUnit(o[n], d[o[n]])}`).join('\n');
      }
      const axis = desc.name.endsWith('X') ? 'x' : 'y';
      const channel = fields([axis, `${axis}2`])[0];
      const field = (desc.name === 'cell' || desc.name === 'rect') && ChartBuilder._field(o.color) ? o.color : channel && o[channel];
      const v = field ? d && d[field] : axis === 'x' ? p.xValue : p.yValue;
      if (v == null || typeof v === 'object') return null;
      const series = d && d.series != null && d.series !== '' ? d.series : undefined;
      let label;
      if (desc.seriesName) label = desc.seriesName(d);
      // A label on a mark with several entities (e.g. `z: series`): "label · series", or the lines look alike.
      else if (desc.label != null) label = desc.several && series !== undefined ? `${desc.label} · ${series}` : desc.label;
      else label = series ?? (field && meta.labels[field]) ?? (p.group != null ? p.groupLabel : undefined);
      const value = typeof v === 'number' ? withUnit(field, v) : String(v);
      return label != null && label !== '' && String(label) !== 'null' ? `${label}: ${value}` : value;
    };
    const heading = (points) => {
      const p0 = points[0];
      if (!p0) return '';
      if (title) return String(title(p0.xValue, points, this.hass, this.data, this._at(p0.xValue), this.num));
      const desc = describe(p0.markId);
      if (desc && (desc.name === 'cell' || desc.name === 'rect')) {
        const d = p0.datum || {};
        if (d.t instanceof Date) return this.fmt.dateTime(d.t);
      }
      const x = p0.xValue;
      if (x instanceof Date) return this._longWindow() ? this.fmt.dateTime(x) : this.fmt.time(x);
      return x == null ? '' : String(x);
    };
    // Value of one series at x, step-wise; nothing before its first row, or after its last row once x is past
    // `now` (the future part of the window has no data yet).
    const stepPoint = (id, desc, list, x) => {
      let lo = 0;
      let hi = list.length - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].t <= x) { found = mid; lo = mid + 1; } else hi = mid - 1;
      }
      if (found < 0) return null;
      const last = list[list.length - 1].t;
      if (x > last && this.range && x > this.range.now) return null;
      const { d } = list[found];
      return { markId: id, datum: d, xValue: new Date(x), yValue: desc.y ? desc.y(d) : undefined, synthetic: true };
    };
    const formatGroup = (points) => {
      const pointsOf = new Map();
      for (const p of points) {
        const k = descId(p.markId) ?? `\0${p.markId}`;
        if (!pointsOf.has(k)) pointsOf.set(k, []);
        pointsOf.get(k).push(p);
      }
      const x0 = points[0] && points[0].xValue;
      const x = x0 instanceof Date ? x0.getTime() : typeof x0 === 'number' ? x0 : null;
      const ordered = [];
      for (const id of [...order, ...[...pointsOf.keys()].filter((k) => !order.includes(k))]) {
        const focusedPoints = pointsOf.get(id) || [];
        const desc = own(descriptions, id) ? descriptions[id] : null;
        if (!fill || x === null || !desc || !FILL_MARKS.includes(desc.name) || desc.tip === false || desc.o.decorative || !desc.x) {
          ordered.push(...focusedPoints);
          continue;
        }
        // Every series of the mark in its first-seen order: the focused point, or the value at x.
        const groups = ChartBuilder._seriesRows(desc);
        const focused = new Map();
        for (const p of focusedPoints) {
          const k = desc.z ? desc.z(p.datum) : null;
          if (!focused.has(k)) focused.set(k, []);
          focused.get(k).push(p);
        }
        for (const [k, list] of groups) {
          if (focused.has(k)) ordered.push(...focused.get(k));
          else {
            const p = stepPoint(id, desc, list, x);
            if (p) ordered.push(p);
          }
        }
        for (const [k, ps] of focused) if (!groups.has(k)) ordered.push(...ps);
      }
      const seen = new Set();
      const lines = [];
      for (const p of ordered) {
        const l = line(p);
        if (!l || seen.has(l)) continue;
        seen.add(l);
        lines.push(l);
      }
      return [heading(points), ...lines].filter(Boolean).join('\n');
    };
    return { use: tooltip, formatGroup, format: (p) => formatGroup([p]) };
  }

  _facet() {
    const c = this.config;
    const f = { ...c.facet };
    const key = f.data ?? this._defaultDataset();
    const rows = ownGet(this.data, key) || [];
    const by = this._channel(f.by ?? 'series');
    const label = f.label === false ? false : typeof f.label === 'string' ? this._expr(f.label, ['key']) : true;
    const shared = this._spec(this.data, { faceted: true });
    const { descriptions, order } = this;
    const facet = tc.facet(rows, {
      by,
      ...(f.columns ? { columns: f.columns } : {}),
      ...(f.minWidth ? { minWidth: f.minWidth } : {}),
      ...(f.gap !== undefined ? { gap: f.gap } : {}),
      ...(f.axes ? { axes: f.axes } : {}),
      label: typeof label === 'function' ? (k) => String(label(k, this.num)) : label,
      chart: (group) => {
        const spec = this._spec({ ...this.data, [key]: group }, { faceted: true });
        // Cells may be built later (during layout): keep the tooltip on the descriptions of the whole dataset.
        this.descriptions = descriptions;
        this.order = order;
        // The same scales (same domain) in every cell, or the shared outer axes do not match.
        spec.scales = shared.scales;
        delete spec.margin;
        return spec;
      },
    });
    this.descriptions = descriptions;
    this.order = order;
    // Like facetChart, but with the theme (cell labels) and a nearest-point tooltip.
    return tc.defineChart({
      marks: [facet],
      margin: 0,
      theme: this.theme,
      scales: { x: null, y: null },
      ...(c.tooltip !== false ? { tooltip: this._tooltip() } : {}),
    });
  }

  // Escape hatch: `definition` is a JS function body with the data and all of TanStack; returns a spec or definition.
  // A spec without `tooltip` gets the card's tooltip (time heading, "group: value" lines); `tooltip: false` has none.
  _jsDefinition() {
    // eslint-disable-next-line no-new-func
    const f = new Function('api', `const {data, tc, helpers, hass, range, fmt, theme} = api;\n${this.config.definition}`);
    this.descriptions = dict();
    this.order = [];
    const result = f({ data: this.data, tc, helpers: this.helpers, hass: this.hass, range: this.range, fmt: this.num, theme: this.theme });
    if (!result || !result.marks) return result;
    const spec = { theme: this.theme, ...result };
    if (spec.tooltip === undefined && this.config.tooltip !== false) spec.tooltip = this._tooltip();
    return tc.defineChart(spec);
  }
}
