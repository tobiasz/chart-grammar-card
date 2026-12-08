// The card's tooltip: a heading (the time, or `tooltip.title`) and one line per series, with labels, units and
// the user's number format. With grouped focus, series marks without a point at the hovered x (raw history of
// several entities changes at different times) add their value at that x, step-wise.

import type { ChartKey } from '@tanstack/charts';
import { tooltip } from '@tanstack/charts/tooltip';
import { interactionOptions, type TooltipConfig } from '../../domain/config.ts';
import { compileChartExpression } from '../../../core/domain/expression.ts';
import { hasOwn, ownValue } from '../../../core/domain/objects.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import type { CardContext } from './context.ts';
import { fieldName, fieldValue } from './mark-data.ts';
import type { MarkDescription } from './marks.ts';

// Series marks over x whose missing series the grouped tooltip fills in step-wise.
const FILL_MARKS: readonly string[] = ['lineY', 'areaY', 'dot'];

/** The parts of a TanStack point the tooltip reads; the step-wise fill makes points with just these. */
export interface TooltipPoint {
  markId: string;
  datum: unknown;
  xValue: unknown;
  yValue: unknown;
  group?: ChartKey | null;
  groupLabel?: string;
  /** Made by the step-wise fill, not hovered. */
  synthetic?: boolean;
}

export interface CardTooltip {
  use: typeof tooltip;
  formatGroup: (points: readonly TooltipPoint[]) => string;
  format: (point: TooltipPoint) => string;
  /** `interactions.pin: false`: activating a point does not pin its tooltip. */
  sticky?: false;
}

/** What a tooltip describes: the marks the card built, in config order. */
export interface TooltipMarks {
  descriptions: Readonly<Record<string, MarkDescription>>;
  order: readonly string[];
}

/**
 * The description of the mark a point belongs to. Points of composite marks carry a suffixed markId: "m0:primary"
 * (difference), "facet-0:…:m0" (facet).
 */
export function markDescription({ descriptions }: TooltipMarks, markId: string): MarkDescription | undefined {
  const k = [markId, markId.split(':').pop(), markId.split(':')[0]].find((id) => hasOwn(descriptions, id));
  return k === undefined ? undefined : descriptions[k];
}

/** `at('dataset', 'field')` in tooltip titles. */
export type AtLookup = (key: string, field?: string) => unknown;

const isDate = (v: unknown): v is Date => v instanceof Date;
const timeOf = (x: unknown): unknown => (isDate(x) ? x.getTime() : x);

/**
 * at('dataset', 'field') at time x: the dataset's value (last row with t <= x); for intervals (`as: intervals`)
 * the interval row containing x, or null.
 */
export function atLookup(data: Datasets, x: unknown): AtLookup {
  return (key, field = 'v') => {
    const rows = ownValue(data, key) || [];
    const t = Number(x);
    if (rows.length && isDate(rows[0]?.['start'])) {
      return rows.find((r) => isDate(r['start']) && isDate(r['end']) && r['start'].getTime() <= t && t < r['end'].getTime()) || null;
    }
    let last: Readonly<Record<string, unknown>> | null = null;
    for (const r of rows) {
      const rt = r?.['t'];
      if (!isDate(rt) || rt.getTime() > t) break;
      last = r;
    }
    return last ? ownValue(last, field) ?? null : null;
  };
}

type SeriesRows = Map<unknown, { t: number; d: unknown }[]>;
const seriesRowsCache = new WeakMap<MarkDescription, SeriesRows>();

// Rows of a series mark per series (z value, first-seen order), sorted by x: for the step-wise lookup.
function seriesRows(desc: MarkDescription): SeriesRows {
  const cached = seriesRowsCache.get(desc);
  if (cached) return cached;
  const groups: SeriesRows = new Map();
  for (const d of desc.rows) {
    if (!d || typeof d !== 'object') continue;
    const t = timeOf(desc.x ? desc.x(d) : undefined);
    if (typeof t !== 'number' || !Number.isFinite(t)) continue;
    const k = desc.z ? desc.z(d) : null;
    pushTo(groups, k, { t, d });
  }
  for (const list of groups.values()) list.sort((a, b) => a.t - b.t);
  seriesRowsCache.set(desc, groups);
  return groups;
}

/** The card's tooltip over the described marks; `fill` adds missing series step-wise (grouped focus). */
export function cardTooltip(ctx: CardContext, { descriptions, order }: TooltipMarks, { fill }: { fill: boolean }): CardTooltip {
  const options: TooltipConfig = typeof ctx.config.tooltip === 'object' && ctx.config.tooltip ? ctx.config.tooltip : {};
  type TitleArgs = [x: unknown, points: readonly TooltipPoint[], hass: unknown, data: Datasets, at: AtLookup];
  const title = options.title ? compileChartExpression<TitleArgs>(options.title, ['x', 'points', 'hass', 'data', 'at']) : null;
  const marks = [...order];
  // Points of composite marks carry a suffixed markId: "m0:primary" (difference), "facet-0:…:m0" (facet).
  const descId = (id: string): string | undefined => [id, id.split(':').pop(), id.split(':')[0]].find((k) => hasOwn(descriptions, k));
  const describe = (id: string): MarkDescription | undefined => {
    const k = descId(id);
    return k === undefined ? undefined : descriptions[k];
  };

  const heading = (points: readonly TooltipPoint[]): string => {
    const p0 = points[0];
    if (!p0) return '';
    if (title) return String(title(p0.xValue, points, ctx.hass, ctx.data, atLookup(ctx.data, p0.xValue), ctx.num));
    const desc = describe(String(p0.markId));
    if (desc && (desc.name === 'cell' || desc.name === 'rect')) {
      const t = fieldValue(p0.datum || {}, 't');
      if (isDate(t)) return ctx.fmt.dateTime(t);
    }
    // A bar on a time axis stands for its row's period (an hourly price): headed by its start `t`, not its middle.
    const t = desc?.name === 'barY' ? fieldValue(p0.datum || {}, 't') : undefined;
    const x = isDate(p0.xValue) && isDate(t) ? t : p0.xValue;
    if (isDate(x)) return ctx.longWindow ? ctx.fmt.dateTime(x) : ctx.fmt.time(x);
    return x == null ? '' : String(x);
  };

  const line = (p: TooltipPoint): string | null => {
    const desc = describe(String(p.markId));
    return desc ? markLine(ctx, desc, p) : genericLine(ctx, p);
  };

  const formatGroup = (points: readonly TooltipPoint[]): string => {
    const pointsOf = new Map<string, TooltipPoint[]>();
    for (const p of points) pushTo(pointsOf, descId(String(p.markId)) ?? `\0${p.markId}`, p);
    const x0 = points[0]?.xValue;
    const x = isDate(x0) ? x0.getTime() : typeof x0 === 'number' ? x0 : null;
    // Mark order of the config, then points of marks the card did not build.
    const ordered: TooltipPoint[] = [];
    for (const id of [...marks, ...[...pointsOf.keys()].filter((k) => !marks.includes(k))]) {
      const focused = pointsOf.get(id) || [];
      const desc = hasOwn(descriptions, id) ? descriptions[id] : undefined;
      if (fill && x !== null && desc && fills(desc)) ordered.push(...filledSeries(ctx, id, desc, focused, x));
      else ordered.push(...focused);
    }
    const lines = new Set<string>();
    for (const p of ordered) {
      const l = line(p);
      if (l) lines.add(l);
    }
    return [heading(points), ...lines].filter(Boolean).join('\n');
  };

  const pin = interactionOptions(ctx.config).pin;
  return { use: tooltip, formatGroup, format: (p) => formatGroup([p]), ...(pin ? {} : { sticky: false as const }) };
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// A series mark over x with tooltip lines: its series missing at the hovered x are filled in.
const fills = (desc: MarkDescription): boolean =>
  FILL_MARKS.includes(desc.name) && desc.tip !== false && !desc.o.decorative && Boolean(desc.x);

// Every series of the mark in its first-seen order: its focused points, or its value at x (step-wise).
function filledSeries(
  ctx: CardContext,
  id: string,
  desc: MarkDescription,
  focusedPoints: readonly TooltipPoint[],
  x: number,
): TooltipPoint[] {
  const groups = seriesRows(desc);
  const focused = new Map<unknown, TooltipPoint[]>();
  for (const p of focusedPoints) pushTo(focused, desc.z ? desc.z(p.datum) : null, p);
  const out: TooltipPoint[] = [];
  for (const [k, list] of groups) {
    const own = focused.get(k);
    if (own) out.push(...own);
    else {
      const p = stepPoint(ctx, id, desc, list, x);
      if (p) out.push(p);
    }
  }
  for (const [k, ps] of focused) if (!groups.has(k)) out.push(...ps);
  return out;
}

// Value of one series at x, step-wise; nothing before its first row, or after its last row once x is past `now`
// (the future part of the window has no data yet).
function stepPoint(
  ctx: CardContext,
  id: string,
  desc: MarkDescription,
  list: readonly { t: number; d: unknown }[],
  x: number,
): TooltipPoint | null {
  const found = lastAtOrBefore(list, x);
  if (!found) return null;
  const last = list.at(-1)?.t ?? -Infinity;
  if (x > last && x > ctx.range.now) return null;
  const { d } = found;
  return { markId: id, datum: d, xValue: new Date(x), yValue: desc.y ? desc.y(d) : undefined, synthetic: true };
}

// The last entry with t <= x (binary search over entries sorted by t).
function lastAtOrBefore<T extends { t: number }>(list: readonly T[], x: number): T | undefined {
  let lo = 0;
  let hi = list.length - 1;
  let found: T | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const entry = list[mid];
    if (entry && entry.t <= x) {
      found = entry;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

// A point of a mark the card did not build (the `definition` escape hatch): its group and value.
function genericLine(ctx: CardContext, p: TooltipPoint): string | null {
  const v = typeof p.yValue === 'number' ? p.yValue : typeof p.xValue === 'number' ? p.xValue : p.yValue;
  if (v == null || typeof v === 'object') return null;
  const value = typeof v === 'number' ? ctx.num(v, 1) : String(v);
  // Without `z` a point has no group, and its groupLabel is just the mark id.
  const g = p.group != null ? p.groupLabel ?? p.group : null;
  return g != null && g !== '' ? `${g}: ${value}` : value;
}

const tooltipLines = new WeakMap<MarkDescription, (d: unknown, p: TooltipPoint, hass: unknown, fmt: CardContext['num']) => unknown>();

// A mark's `tooltip: "= …"` line, compiled on first use.
function customLine(desc: MarkDescription, code: string): (d: unknown, p: TooltipPoint, hass: unknown, fmt: CardContext['num']) => unknown {
  let f = tooltipLines.get(desc);
  if (!f) {
    f = compileChartExpression<[d: unknown, p: TooltipPoint, hass: unknown]>(code, ['d', 'p', 'hass']);
    tooltipLines.set(desc, f);
  }
  return f;
}

/** What a point of a mark the card built shows: one line of its tooltip, one cell of the table view. */
export interface PointPart {
  /** The line's label ("humidity", "Living room"), or null for a value alone. */
  label: string | null;
  /** The field the value comes from; null for a channel expression or the point's position. */
  field: string | null;
  /** The value; null or undefined for none (a gap), an object for none either. */
  value: unknown;
  /**
   * The mark's `unit`, else the dataset's unit of the field (`units`, a column's entity), else for `v` the dataset's
   * `unit` or the entity's, for any other field (one a pipeline adds) the dataset's `unit` only.
   */
  unit: string | undefined;
  /** Decimals: the mark's `precision` (per series or label), default 1. */
  precision: unknown;
}

/** Where a point is, for values without a field: the hovered point's position (tooltips) or none (rows). */
export type PointPosition = Pick<TooltipPoint, 'xValue' | 'yValue' | 'group' | 'groupLabel'>;

// The unit of a value of `field` in a mark (see PointPart.unit).
function partUnit(desc: MarkDescription, field: string | null | undefined): string | undefined {
  const { meta } = desc;
  return desc.unit ?? (field != null ? meta.units[field] : undefined) ?? (field === 'v' ? meta.unit : meta.datasetUnit);
}

/**
 * The parts a datum of `desc` shows: both ends of a difference, else its value (a cell's or rect's color field,
 * else the value channel `y` / `y2`, or `x` / `x2` for X marks), labelled by its series; a missing value is a part
 * too (see hasValue). `p` is the hovered point: without a field the value is its position, without a series its
 * group; without `p` (rows of the table view) the channels are read from the datum.
 */
export function pointParts(desc: MarkDescription, d: unknown, p: PointPosition | null): PointPart[] {
  const { o, meta } = desc;
  const series = fieldValue(d, 'series');
  // `precision: {bought: 0, sold: 2}`: decimals per series (by `series` or label).
  const precision = typeof desc.precision === 'object' && desc.precision !== null
    ? ownValue(desc.precision, d ? series : d) ?? ownValue(desc.precision, desc.label) ?? 1
    : desc.precision ?? 1;
  const fields = (names: readonly string[]): string[] => names.filter((n) => fieldName(o[n]));
  if (desc.name === 'differenceY' || desc.name === 'differenceX') {
    const ends = desc.name === 'differenceY' ? ['y2', 'y1'] : ['x2', 'x1'];
    return fields(ends).map((n) => {
      const f = String(o[n]);
      return { label: meta.labels[f] || f, field: f, value: fieldValue(d, f), unit: partUnit(desc, f), precision };
    });
  }
  const axis = desc.name.endsWith('X') ? 'x' : 'y';
  const valueChannel = fields([axis, `${axis}2`])[0];
  const colorField = (desc.name === 'cell' || desc.name === 'rect') ? fieldName(o.color) : null;
  const field = colorField || (valueChannel ? String(o[valueChannel]) : null);
  let v: unknown;
  if (field) v = d ? fieldValue(d, field) : d;
  else if (p) v = axis === 'x' ? p.xValue : p.yValue;
  else v = (axis === 'x' ? desc.x : desc.y)?.(d);
  const rowSeries = d && series != null && series !== '' ? series : undefined;
  let label: unknown;
  if (desc.seriesName) label = desc.seriesName(d);
  // A label on a mark with several entities (e.g. `z: series`): "label · series", or the lines look alike.
  else if (desc.label != null) {
    label = desc.several && rowSeries !== undefined ? `${String(desc.label)} · ${String(rowSeries)}` : desc.label;
  }
  else label = rowSeries ?? (field && meta.labels[field]) ?? (p && p.group != null ? p.groupLabel : undefined);
  const text = label != null && label !== '' && String(label) !== 'null' ? String(label) : null;
  return [{ label: text, field, value: v, unit: partUnit(desc, field), precision }];
}

/** A part's value is one to show: a number or a text (not a gap, not an object). */
export function hasValue(part: PointPart): boolean {
  return part.value != null && typeof part.value !== 'object';
}

// The line of a point of a mark the card built: "label: value unit", a custom line, or nothing.
function markLine(ctx: CardContext, desc: MarkDescription, p: TooltipPoint): string | null {
  if (desc.tip === false) return null;
  const d = p.datum;
  if (typeof desc.tip === 'string') return String(customLine(desc, desc.tip)(d, p, ctx.hass, ctx.num));
  const all = pointParts(desc, d, p);
  // Both ends of a difference ("–" for a missing one); another mark's point only with a value.
  const parts = desc.name === 'differenceY' || desc.name === 'differenceX' ? all : all.filter(hasValue);
  if (!parts.length) return null;
  return parts.map(({ label, value, unit, precision }) => {
    // Difference ends without a value read "–"; other values that are not numbers as they are ("on").
    const text = typeof value === 'string' || typeof value === 'boolean' ? String(value) : ctx.fmt.withUnit(ctx.num(value, precision), unit);
    return label !== null ? `${label}: ${text}` : text;
  }).join('\n');
}
