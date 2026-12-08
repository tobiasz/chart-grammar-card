// `scales:` → TanStack position scales: x, y and named scales (`yScale: power` on a mark), each over the marks bound
// to it. Types are inferred from the data (dates: time, text or category marks: band, else linear); time axes span
// the window; linear domains may end at null (from the data) or at an expression over the data extent; axes over
// derived fields cover every slot of the window (a linear one over `hour`: 0–23).

import type { ChartAxisPresentationOptions, ChartAxisViewportOptions, ChartPositionScaleOptions, InferableScaleLike } from '@tanstack/charts';
import { scaleBand } from '@tanstack/charts/scales/band';
import { type LinearScale, scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { scaleUtc } from '@tanstack/charts/scales/time';
import {
  type DomainEnd, isDatalessMarkName, markEntry, type MarkOptionsConfig, type ScaleConfig, type ScaleType, scaleType,
} from '../../domain/config.ts';
import { isFetchedDataset } from '../../../core/domain/datasets.ts';
import { compileChartExpression, isExpression } from '../../../core/domain/expression.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import { type ChartWindow, nextPeriod, startOfPeriod } from '../../../core/domain/time.ts';
import type { ZoomWindow } from '../../domain/zoom.ts';
import type { Formatter } from '../../../core/adapters/format.ts';
import { asTanStackOptions, type CardContext, channel, formatOf } from './context.ts';
import { fieldName, fieldValue, markDatasetKey, markRows, rowAccessor } from './mark-data.ts';
import type { Layers } from './marks.ts';

// Default y tick spacing in px. TanStack's default (1 tick per 48 px, at least 2) leaves 2 ticks on the default
// 180 px card (120 px plot with a legend), and `nice` with 2 ticks can double the range (−1.7…6.1 → −10…10).
// With 1 tick per 30 px that plot gets 4 ticks and −2…8.
const Y_TICK_SPACING = 30;
// `nice` count when the y axis is hidden (sparklines): rounding independent of the plot size.
const HIDDEN_AXIS_NICE = 5;
// Cards lower than the default 180 px have plots of 2–3 ticks even at Y_TICK_SPACING: round with 4 instead.
const DEFAULT_HEIGHT = 180;
const SMALL_CARD_NICE = 4;
// A linear axis over the hour of day of fetched rows spans the whole day, whichever hours have data: 0–23, not
// rounded by `nice` (on a narrow facet cell with 2 ticks it would stretch 23 to 40).
const HOURS_OF_DAY: readonly number[] = [0, 23];
// Marks whose numeric x/y means categories (band scale) by default.
const CATEGORY_MARKS: readonly string[] = ['cell', 'barY', 'barX', 'bandX', 'bandY', 'tickX', 'tickY'];

// The loose boundary of scales: a domain from YAML goes to the scale its type names as written (the scales coerce
// what they read), so the card handles every scale instance as an erased TanStack scale.
type AnyScale = InferableScaleLike<any> & { padding?: (value: number) => AnyScale };
type ScaleFactory = () => AnyScale;

type PositionScale = ChartPositionScaleOptions | null;
export type PositionScales = { x: PositionScale; y: PositionScale } & Record<string, PositionScale>;

/**
 * Linear scale whose default tick labels follow the user's number format, with the decimals of the tick step. With
 * `decimals` (a format's precision) its ticks and `nice` step by at least 10^-decimals, so labels written with that
 * many decimals never repeat ("23, 23, 24" for ticks 22.5, 23, 23.5).
 */
export function scaleLinearLocale(fmt: Formatter, decimals?: number): () => LinearScale {
  const localized = (s: LinearScale): LinearScale => {
    const { copy, ticks, nice } = s;
    s.copy = () => localized(copy());
    if (decimals !== undefined) {
      s.ticks = (count = 10) => coarseTicks(ticks(count), s.domain(), decimals);
      s.nice = (count = 10) => {
        nice(count);
        if (tickStep(ticks(count)) < 10 ** -decimals) s.domain(coarseDomain(s.domain(), decimals));
        return s;
      };
    }
    s.tickFormat = (count = 10) => {
      const ticks = s.ticks(count);
      const step = ticks.length > 1 ? Math.abs(Number(ticks[1]) - Number(ticks[0])) : 0;
      if (!(step > 0)) return (v) => fmt.number(v, 6);
      const decimals = step < 1 ? Math.min(20, Math.max(0, -Math.floor(Math.log10(Number(step.toPrecision(12)))))) : 0;
      return (v) => fmt.fixed(v, decimals);
    };
    return s;
  };
  return () => localized(scaleLinear());
}

// The step between ticks (Infinity for fewer than two).
const tickStep = (ticks: readonly unknown[]): number => (ticks.length > 1 ? Math.abs(Number(ticks[1]) - Number(ticks[0])) : Number.POSITIVE_INFINITY);
// A tolerance for steps computed in floating point (0.30000000000000004 − 0.2).
const EPSILON = 1e-9;

// `ticks` when they step by at least 10^-decimals, else the multiples of 10^-decimals in the domain (fewer ticks,
// in the order of the domain).
function coarseTicks(ticks: number[], domain: readonly number[], decimals: number): number[] {
  const unit = 10 ** -decimals;
  if (tickStep(ticks) >= unit * (1 - EPSILON)) return ticks;
  const [a = 0, b = 0] = domain;
  const f = 10 ** decimals;
  const out: number[] = [];
  for (let k = Math.ceil(Math.min(a, b) * f - EPSILON); k <= Math.floor(Math.max(a, b) * f + EPSILON); k += 1) out.push(k / f);
  return a > b ? out.reverse() : out;
}

// The domain widened to multiples of 10^-decimals (in its own direction).
function coarseDomain(domain: readonly number[], decimals: number): [number, number] {
  const [a = 0, b = 0] = domain;
  const f = 10 ** decimals;
  const lo = Math.floor(Math.min(a, b) * f + EPSILON) / f;
  const hi = Math.ceil(Math.max(a, b) * f - EPSILON) / f;
  return a > b ? [hi, lo] : [lo, hi];
}

// The decimals a tick format writes at most: the precision of {unit, precision} (default 1), none for a time
// pattern or an expression.
function formatDecimals(s: ScaleConfig): number | undefined {
  const ticks = s.axis && typeof s.axis === 'object' && s.axis.ticks ? s.axis.ticks : undefined;
  const format = ticks?.format ?? s.format;
  if (!format || typeof format !== 'object') return undefined;
  const p = Math.round(Number(format.precision ?? 1));
  return Number.isFinite(p) ? Math.min(20, Math.max(0, p)) : 1;
}

function scaleFactory(ctx: CardContext, type: ScaleType, s: ScaleConfig): ScaleFactory {
  switch (type) {
    case 'time': return ctx.helpers.scaleTime;
    case 'utc': return scaleUtc;
    case 'linear': {
      const decimals = formatDecimals(s);
      return decimals === undefined ? ctx.scaleLinear : scaleLinearLocale(ctx.fmt, decimals);
    }
    case 'band': return scaleBand;
    case 'point': return scalePoint;
  }
}

/** A position scale: its id (x, y or a name) and the channel it lays out. */
interface ScaleTarget {
  id: string;
  channel: 'x' | 'y';
}

/** Values of an axis field from the first mark that has one: it picks the default scale type and categories. */
interface AxisSample {
  name: string;
  /** The field, or null for an "= …" channel. */
  field: string | null;
  values: unknown[];
  key: string | null;
}

// Marks with data bound to the scale (`xScale` / `yScale`, x and y by default), and their YAML options.
function dataMarks(ctx: CardContext, { id, channel }: ScaleTarget): [string, MarkOptionsConfig][] {
  const out: [string, MarkOptionsConfig][] = [];
  for (const entry of ctx.config.marks || []) {
    const [name = '', o] = markEntry(entry) ?? [];
    if (o && !isDatalessMarkName(name) && (o[`${channel}Scale`] ?? channel) === id) out.push([name, o]);
  }
  return out;
}

// Rows of a mark, or null when it has none (the mark reports why).
function rowsOrNull(ctx: CardContext, o: MarkOptionsConfig, data: Datasets): readonly unknown[] | null {
  try {
    return markRows(ctx, o, data);
  } catch {
    return null;
  }
}

const axisFields = (o: MarkOptionsConfig, axis: 'x' | 'y'): string[] => [o[axis], o[`${axis}1`], o[`${axis}2`]]
  .map(fieldName)
  .filter((f): f is string => Boolean(f));

// The axis a category mark lays its categories on: bars in barY sit on x, cells on both.
function isCategoryAxis(name: string, axis: 'x' | 'y'): boolean {
  if (name === 'cell') return true;
  if (name === 'barY' || name === 'bandX' || name === 'tickY') return axis === 'x';
  if (name === 'barX' || name === 'bandY' || name === 'tickX') return axis === 'y';
  return false;
}

function sample(ctx: CardContext, target: ScaleTarget, data: Datasets): AxisSample | null {
  const axis = target.channel;
  // A category mark on the axis decides first, wherever it is in the list: a band under bars must not turn the
  // bars' hour axis into a numeric one.
  const marks = dataMarks(ctx, target);
  const ordered = [...marks.filter(([name]) => isCategoryAxis(name, axis)), ...marks.filter(([name]) => !isCategoryAxis(name, axis))];
  for (const [name, o] of ordered) {
    const field = axisFields(o, axis)[0];
    if (!field) continue;
    const rows = rowsOrNull(ctx, o, data);
    if (!rows) continue;
    const values = rows.map((r) => (r ? fieldValue(r, field) : r)).filter((v) => v != null);
    if (values.length) return { name, field, values, key: markDatasetKey(ctx, o) };
  }
  // No mark names a field on the axis: the first "= …" channel on it decides (x: "= new Date(…)" is a time axis),
  // else the values of a rule on it (ruleX: {values: "= [new Date(range.now)]"} while the datasets are empty).
  for (const [name, o] of marks) {
    const read = rowAccessor(ctx, [o[axis], o[`${axis}1`], o[`${axis}2`]].find(isExpression));
    const rows = read && rowsOrNull(ctx, o, data);
    if (!read || !rows) continue;
    try {
      const values = rows.map(read).filter((v) => v != null);
      if (values.length) return { name, field: null, values, key: markDatasetKey(ctx, o) };
    } catch {
      // the mark reports it
    }
  }
  for (const [name, o] of marks) {
    if (!name.endsWith(axis.toUpperCase()) || axisFields(o, axis).length) continue;
    const values = (rowsOrNull(ctx, o, data) ?? []).filter((r) => r instanceof Date || typeof r === 'number');
    if (values.length) return { name, field: null, values, key: markDatasetKey(ctx, o) };
  }
  return null;
}

// Every number on a scale: the axis channels (fields and "= …" expressions) of the marks bound to it, and numeric
// `values` (thresholds) of rules on it.
function axisValues(ctx: CardContext, target: ScaleTarget, data: Datasets): number[] {
  const axis = target.channel;
  const out: number[] = [];
  const push = (v: unknown): void => {
    if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
  };
  for (const [name, o] of dataMarks(ctx, target)) {
    const rows = rowsOrNull(ctx, o, data);
    if (!rows) continue;
    const channels = [o[axis], o[`${axis}1`], o[`${axis}2`]];
    const fields = axisFields(o, axis);
    const expressions = channels.filter(isExpression).map((c) => rowAccessor(ctx, c)).filter((f) => f !== null);
    for (const r of rows) {
      if (typeof r === 'number' && fields.length === 0 && !expressions.length && name.endsWith(axis.toUpperCase())) push(r);
      else if (r && typeof r === 'object') {
        for (const f of fields) push(fieldValue(r, f));
        for (const read of expressions) {
          try {
            push(read(r));
          } catch {
            // the mark reports it
          }
        }
      }
    }
  }
  return out;
}

/** The slots of a category axis over a derived field, and the start of each day, month or year slot. */
interface DerivedSlots {
  values: unknown[];
  dates: ReadonlyMap<unknown, Date> | null;
}

// Full category domain for the derived fields of fetched rows (history / statistics): every hour, every weekday
// from Monday, every local day, month and year the window touches (a rolling 7 d window that does not start at
// midnight touches 8 days, a rolling 12 months 13 months), with or without data. Fields of `rows` / `values` /
// literal data are the user's own values.
function derivedSlots(ctx: CardContext, found: AxisSample | null): DerivedSlots | null {
  if (!found || !isFetchedDataset(ctx.config.data, found.key)) return null;
  const { field } = found;
  if (field === 'hour') return { values: [...Array(24).keys()], dates: null };
  if (field === 'weekday') {
    // 2024-01-01 was a Monday: weeks start on Monday.
    return { values: [...Array(7).keys()].map((i) => ctx.fmt.weekday(new Date(2024, 0, 1 + i, 12))), dates: null };
  }
  if (field === 'day') return periods(ctx.range, 'day', (d) => ctx.fmt.day(d));
  if (field === 'month') return periods(ctx.range, 'month', (d) => ctx.fmt.month(d));
  if (field === 'year') return periods(ctx.range, 'year', (d) => d.getFullYear());
  return null;
}

// A label per local period (day, month, year) the window touches, in order, with the period's start.
function periods({ start, end }: ChartWindow, unit: 'day' | 'month' | 'year', label: (d: Date) => unknown): DerivedSlots {
  const dates = new Map<unknown, Date>();
  for (let t = startOfPeriod(unit, start); t < end; t = nextPeriod(unit, t)) {
    const d = new Date(t);
    dates.set(label(d), d);
  }
  return { values: [...dates.keys()], dates };
}

// The derived `hour` of fetched rows (history / statistics) on the scale: the user's own rows keep their extent.
function isDerivedHour(ctx: CardContext, found: AxisSample | null): boolean {
  return found?.field === 'hour' && isFetchedDataset(ctx.config.data, found.key);
}

// `domain: [0, null]` (end from the data) or `["= min - 5", "= max + 5"]` (expressions over the data extent of the
// marks on the scale).
function resolveLinearDomain(ctx: CardContext, domain: readonly DomainEnd[], target: ScaleTarget, data: Datasets): unknown[] {
  const values = axisValues(ctx, target, data);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  return domain.map((d, i) => {
    if (d === null) return i === 0 ? min : max;
    if (typeof d === 'string') return Number(compileChartExpression<[min: number, max: number]>(d, ['min', 'max'])(min, max, ctx.num));
    return d;
  });
}

// The domain of a scale: from YAML, the window (time x), derived or seen categories, the hours of the day (linear
// over a derived `hour`), or the facet data (linear).
function axisDomain(
  ctx: CardContext,
  s: ScaleConfig,
  type: ScaleType,
  target: ScaleTarget,
  found: AxisSample | null,
  data: Datasets,
  faceted: boolean,
  derived: DerivedSlots | null,
): readonly unknown[] | undefined {
  let domain: readonly unknown[] | undefined = s.domain;
  const temporal = type === 'time' || type === 'utc';
  if (!domain && temporal && target.channel === 'x') domain = [new Date(ctx.range.start), new Date(ctx.range.end)];
  if (domain && temporal) domain = domain.map((d) => (d instanceof Date ? d : new Date(d as string | number)));
  if (s.domain && type === 'linear' && s.domain.some((d) => d === null || typeof d === 'string')) {
    domain = resolveLinearDomain(ctx, s.domain, target, data);
  }
  if (domain || !found) return domain;
  if (type === 'linear' && isDerivedHour(ctx, found)) return HOURS_OF_DAY;
  if (type === 'band' || type === 'point') {
    // Values outside the derived slots (should not happen) still get a slot rather than vanishing.
    if (derived) return [...derived.values, ...new Set(found.values.filter((v) => !derived.values.includes(v)))];
    // Numeric categories ascending, not in first-seen order.
    const unique = [...new Set(found.values)];
    return typeof unique[0] === 'number' ? unique.sort((a, b) => Number(a) - Number(b)) : unique;
  }
  if (faceted && type === 'linear') {
    // Every cell gets the same domain on each linear scale (x, y, named): the extent of the marks on it over the
    // whole data. A cell must not infer its own, or the shared outer axes differ (a facet by day with `x: hour`
    // would span only the hours of a partial first day).
    const values = axisValues(ctx, target, ctx.data);
    if (values.length) return [Math.min(...values), Math.max(...values)];
  }
  return undefined;
}

// A fixed domain or padding needs a configured instance: a bare factory tells TanStack to infer from the data.
function scaleInput(factory: ScaleFactory, domain: readonly unknown[] | undefined, padding: number | undefined): AnyScale | ScaleFactory {
  if (!domain && padding === undefined) return factory;
  let instance = factory();
  if (domain) instance = instance.domain(domain);
  if (padding !== undefined && instance.padding) instance = instance.padding(padding);
  return instance;
}

// x, y or a named scale over the marks bound to it. Named scales (`yScale: power`) are on the y channel unless
// `channel: x`; only y draws a grid by default (a second axis would draw a second one).
function positionScale(
  ctx: CardContext,
  target: ScaleTarget,
  yaml: ScaleConfig | null | false | undefined,
  data: Datasets,
  faceted: boolean,
): PositionScale {
  if (yaml === null || yaml === false) return null;
  const s: ScaleConfig = { ...(yaml || {}) };
  const axis = target.channel;
  const found = sample(ctx, target, data);
  const first = found?.values[0];
  const categories = found && (typeof first === 'string' || (CATEGORY_MARKS.includes(found.name) && typeof first === 'number'
    && !(axis === 'y' && found.name === 'barY') && !(axis === 'x' && found.name === 'barX')));
  const type = scaleType(s.type || (first instanceof Date ? 'time' : categories ? 'band' : 'linear'));
  const factory = scaleFactory(ctx, type, s);
  const derived = type === 'band' || type === 'point' ? derivedSlots(ctx, found) : null;
  const out: ChartPositionScaleOptions = { scale: scaleInput(factory, axisDomain(ctx, s, type, target, found, data, faceted, derived), s.padding) };
  out.axis = axisOptions(ctx, s, type, axis, derived?.dates ?? null);
  if (type === 'linear') out.nice = !s.domain && s.nice === undefined && isDerivedHour(ctx, found) ? false : niceOption(ctx, s, out.axis, axis);
  else if (s.nice !== undefined) out.nice = s.nice;
  if (target.id === 'y' && type === 'linear') out.grid = s.grid ?? true;
  else if (s.grid !== undefined) out.grid = s.grid;
  if (s.reverse !== undefined) out.reverse = s.reverse;
  if (s.side !== undefined) out.side = s.side;
  if (target.id !== 'x' && target.id !== 'y') out.channel = axis;
  // The card's zoom (interactions.zoom) on x, else the viewport as written.
  const viewport = target.id === 'x' && ctx.view.zoom !== undefined ? zoomViewport(ctx.view.zoom, type) : writtenViewport(s.viewport, type);
  if (viewport !== undefined && viewport !== null) out.viewport = asTanStackOptions(viewport);
  return out;
}

// A viewport as written in YAML: on a time axis its domain ends are times as the axis domain takes them (ISO text or
// epoch ms); everything else goes to TanStack as written.
function writtenViewport(v: unknown, type: ScaleType): unknown {
  if ((type !== 'time' && type !== 'utc') || !v || typeof v !== 'object') return v;
  const domain = (v as { domain?: unknown }).domain;
  if (!Array.isArray(domain)) return v;
  return { ...v, domain: domain.map((d: unknown) => (typeof d === 'string' || typeof d === 'number' ? new Date(d) : d)) };
}

// The zoom window as TanStack's axis viewport: dates on a time axis, numbers on a linear one; none on other axes.
function zoomViewport(w: ZoomWindow | null, type: ScaleType): ChartAxisViewportOptions | null {
  if (!w) return null;
  if (type === 'time' || type === 'utc') return { domain: [new Date(w[0]), new Date(w[1])] };
  return type === 'linear' ? { domain: [w[0], w[1]] } : null;
}

/** The position scales: x, y, the hidden 0–1 scales of full-size marks, and the named scales. */
export function buildScales(ctx: CardContext, data: Datasets, full: Layers['full'], faceted: boolean): PositionScales {
  const yaml = ctx.config.scales || {};
  const scales: PositionScales = {
    x: positionScale(ctx, { id: 'x', channel: 'x' }, yaml['x'], data, faceted),
    y: positionScale(ctx, { id: 'y', channel: 'y' }, yaml['y'], data, faceted),
  };
  if (full.x) scales['_full_x'] = { channel: 'x', scale: scaleLinear().domain([0, 1]), axis: false };
  if (full.y) scales['_full_y'] = { channel: 'y', scale: scaleLinear().domain([0, 1]), axis: false };
  for (const [name, s] of Object.entries(yaml)) {
    if (name === 'x' || name === 'y' || !s) continue;
    scales[name] = positionScale(ctx, { id: name, channel: s.channel === 'x' ? 'x' : 'y' }, s, data, faceted);
  }
  return scales;
}

// Tick policy from YAML: `ticks: 5` or `axis: {ticks: {count | spacing | values}}`.
function authoredTicks(s: ScaleConfig): boolean {
  const t = s.axis && typeof s.axis === 'object' ? s.axis.ticks : undefined;
  return typeof s.ticks === 'number'
    || Boolean(t && typeof t === 'object' && (t.count !== undefined || t.spacing !== undefined || t.values !== undefined));
}

// Default `nice` of a linear scale: on, rounded with the tick count of the axis (see Y_TICK_SPACING), so the
// domain ends on ticks. A hidden axis (sparkline) or a low card rounds with a fixed count instead: few ticks
// would round loosely (2 ticks can double the range).
function niceOption(ctx: CardContext, s: ScaleConfig, axis: ChartPositionScaleOptions['axis'], channelName: 'x' | 'y'): boolean | number {
  if (s.nice !== undefined && s.nice !== true) return s.nice;
  if (axis === false || ctx.config.guides === false) return HIDDEN_AXIS_NICE;
  if (channelName === 'y' && !authoredTicks(s) && (Number(ctx.config.height) || DEFAULT_HEIGHT) < DEFAULT_HEIGHT) return SMALL_CARD_NICE;
  return true;
}

// Axis presentation: the YAML `axis` with the card's tick options (count, format, y spacing), the label and "= …"
// tick label options. Time axes label their ticks through the local-time scale (it knows the tick unit); on a
// category axis over day, month or year slots, a time pattern formats the start of each slot (`MMM`: "Jan").
function axisOptions(
  ctx: CardContext,
  s: ScaleConfig,
  type: ScaleType,
  channelName: 'x' | 'y',
  slotDates: ReadonlyMap<unknown, Date> | null = null,
): ChartPositionScaleOptions['axis'] {
  if (s.axis === false) return false;
  const a: Record<string, unknown> = typeof s.axis === 'object' && s.axis ? { ...s.axis } : {};
  if (a['ticks'] === false) {
    if (s.label) a['label'] = s.label;
    return asTanStackOptions<ChartAxisPresentationOptions>(a);
  }
  const yamlTicks = s.axis && typeof s.axis === 'object' && s.axis.ticks ? s.axis.ticks : {};
  const ticks: Record<string, unknown> = { ...yamlTicks };
  if (typeof s.ticks === 'number') ticks['count'] = s.ticks;
  const format = formatOf(ctx, yamlTicks.format ?? s.format, null, slotDates);
  if (format) ticks['format'] = format;
  else delete ticks['format'];
  // Denser y ticks than TanStack's default, so `nice` rounds to a tight domain (see Y_TICK_SPACING).
  if (channelName === 'y' && type === 'linear' && (s.nice === undefined || s.nice === true) && !authoredTicks(s)) {
    ticks['spacing'] = Y_TICK_SPACING;
  }
  if (Object.keys(ticks).length) a['ticks'] = ticks;
  if (s.label) a['label'] = s.label;
  const tickLabels = a['tickLabels'];
  if (tickLabels && typeof tickLabels === 'object') {
    a['tickLabels'] = Object.fromEntries(Object.entries(tickLabels).map(([k, v]) => [k, channel(ctx, v)]));
  }
  return Object.keys(a).length ? asTanStackOptions<ChartAxisPresentationOptions>(a) : undefined;
}
