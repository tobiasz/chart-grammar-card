// The series of a chart as its text alternatives read them (the description and the table view): every value the
// tooltip would show, for every row at once, with the tooltip's labels, units and decimals (pointParts). One series
// per name: marks that give the same name (a line and its dots) fill one column.
//
// Which values: every mark the card built that is neither decorative nor an annotation (rules, text, arrows). Rows
// are keyed as the chart lays them out: by `x` (by `y` for X marks), bars on a time axis by their row's `t` (as their
// tooltip heading), bins by their range (x1–x2), heatmap cells by `y` with a column per `x` (a pivot).

import type { CardConfig } from '../../domain/config.ts';
import { type DatasetConfig, fromKeys } from '../../../core/domain/datasets.ts';
import { ownValue } from '../../../core/domain/objects.ts';
import type { SeriesEntry, TableKey } from '../../domain/table.ts';
import { calendarOffset, isNoDuration } from '../../../core/domain/time.ts';
import { type CardContext, formatOf } from './context.ts';
import { defaultDataset, fieldName, fieldValue, markDatasetKey, rowAccessor } from './mark-data.ts';
import type { MarkDescription } from './marks.ts';
import { hasValue, type PointPart, pointParts, type TooltipMarks, type TooltipPoint } from './tooltip.ts';

/** What the rows of a series are keyed by: times (ms), numbers, or categories. */
export type KeyKind = 'time' | 'number' | 'category';

export interface DataSeries {
  /** The series' name, as its tooltip line labels it. */
  label: string;
  /** Its unit (the column header, after the numbers of the description); undefined without one. */
  unit: string | undefined;
  /** A value as text, without the unit: numbers in the user's format, at the mark's precision. */
  format: (v: unknown) => string;
  /**
   * The value axis's `format` writes the values (with its unit): the series has no unit and no precision of its
   * own, so its tooltip line would show the bare number.
   */
  axisFormat: boolean;
  /** The axis of the row keys: `x`, or `y` for X marks and heatmap cells (whose columns are on `x`). */
  keyAxis: 'x' | 'y';
  keys: KeyKind;
  /** The field the rows are keyed by (`t`, `hour`, `day`, `x1`), if one. */
  keyField: string | null;
  /** Rows are ranges (histogram bins: x1–x2). */
  range: boolean;
  /** The field of the pivot columns (heatmap cells: the `x` field), or null for one column. */
  pivot: string | null;
  /** Step-wise values between its rows, as the grouped tooltip fills them in. */
  fill: boolean;
  /** Its data comes from a shifted window (`offset`): no value "now". */
  shifted: boolean;
  /** Its tooltip line is the mark's own expression (`tooltip: "= …"`), not the value as the table writes it. */
  customTooltip: boolean;
  entries: SeriesEntry[];
}

/** Marks that annotate rather than carry data: no series. */
const ANNOTATIONS: readonly string[] = ['ruleX', 'ruleY', 'text', 'frame', 'arrow', 'link', 'vector', 'crosshair'];
/** Series marks whose missing series the grouped tooltip fills in step-wise (tooltip.ts). */
const FILL_MARKS: readonly string[] = ['lineY', 'areaY', 'dot'];

const isDate = (v: unknown): v is Date => v instanceof Date;
const keyOf = (v: unknown): TableKey => (isDate(v) ? v.getTime() : typeof v === 'number' ? v : String(v));
const kindOf = (v: unknown): KeyKind => (isDate(v) ? 'time' : typeof v === 'number' ? 'number' : 'category');

// True when the dataset `key` (or one it derives from) has an offset.
function shiftedDataset(config: CardConfig, key: string | null, path: ReadonlySet<string> = new Set()): boolean {
  if (key === null || path.has(key)) return false;
  const dataset: DatasetConfig | undefined = ownValue(config.data, key);
  if (!dataset) return false;
  if (!isNoDuration(calendarOffset(dataset.offset))) return true;
  return fromKeys(dataset).some((k) => shiftedDataset(config, k, new Set([...path, key])));
}

/** How a mark's rows become row keys, and what a series of it is. */
interface MarkReading {
  key: (d: unknown) => { key: unknown; end?: unknown; column?: unknown } | null;
  keyAxis: 'x' | 'y';
  keyField: string | null;
  range: boolean;
  pivot: string | null;
}

// The key of a row: see the module comment; null for a mark whose rows have no key on the chart (full width).
function reading(desc: MarkDescription): MarkReading | null {
  const { o, name } = desc;
  const valueAxis = name.endsWith('X') ? 'x' : 'y';
  const keyAxis = valueAxis === 'x' ? 'y' : 'x';
  if (o[keyAxis] === 'full' || o[valueAxis] === 'full') return null;
  if (name === 'cell') {
    const row = desc.y;
    const column = desc.x;
    if (!row || !column) return null;
    // Rows by y, a column per x: the cells as they lie on the chart.
    return { key: (d) => ({ key: row(d), column: column(d) }), keyAxis: 'y', keyField: fieldName(o.y), range: false, pivot: fieldName(o.x) ?? 'x' };
  }
  const read = keyAxis === 'x' ? desc.x : desc.y;
  if (read) {
    // A bar on a time axis stands for its row's period: keyed by its start `t`, as its tooltip heading.
    const byStart = name === 'barY';
    return {
      key: (d) => {
        const k = read(d);
        const t = byStart ? fieldValue(d, 't') : undefined;
        return { key: isDate(k) && isDate(t) ? t : k };
      },
      keyAxis, keyField: fieldName(o[keyAxis]), range: false, pivot: null,
    };
  }
  const k1 = fieldName(o[`${keyAxis}1`]);
  const k2 = fieldName(o[`${keyAxis}2`]);
  if (!k1) return null;
  return { key: (d) => ({ key: fieldValue(d, k1), end: k2 ? fieldValue(d, k2) : undefined }), keyAxis, keyField: k1, range: Boolean(k2), pivot: null };
}

/**
 * The series of the marks the card built (in config order). `fill`: the chart groups its tooltip by x, so series
 * marks fill in step-wise. In a facet, a series of the faceted dataset is named with its cell ("am · outdoor")
 * unless its name has the cell already ("Living room").
 */
export function dataSeries(ctx: CardContext, { descriptions, order }: TooltipMarks, { fill }: { fill: boolean }): DataSeries[] {
  const c = ctx.config;
  const facetKey = c.facet ? rowAccessor(ctx, c.facet.by ?? 'series') : null;
  const facetData = c.facet ? String(c.facet.data ?? defaultDataset(c)) : null;
  const out = new Map<string, DataSeries>();
  for (const id of order) {
    const desc = ownValue(descriptions, id);
    if (!desc || desc.o.decorative || ANNOTATIONS.includes(desc.name)) continue;
    const read = reading(desc);
    if (!read) continue;
    const dataset = markDatasetKey(ctx, desc.o);
    const shifted = shiftedDataset(c, dataset);
    const fills = fill && FILL_MARKS.includes(desc.name) && desc.tip !== false && Boolean(desc.x);
    const valueAxis = read.keyAxis === 'x' ? 'y' : 'x';
    const scale = String(desc.o[`${valueAxis}Scale`] ?? valueAxis);
    const scaleConfig = ownValue(c.scales, scale);
    const axisFormat = desc.name === 'cell' ? null : formatOf(ctx, scaleConfig ? scaleConfig.format : undefined, null);
    const seriesOf = (part: PointPart, d: unknown): DataSeries => {
      let label = part.label ?? dataset ?? part.field ?? id;
      if (facetKey && dataset === facetData) {
        const cell = String(facetKey(d));
        if (!label.includes(cell)) label = `${cell} · ${label}`;
      }
      const byAxis = Boolean(axisFormat) && part.unit === undefined && desc.precision === undefined;
      const key = `${label}\u0000${byAxis ? '' : part.unit ?? ''}\u0000${read.pivot ?? ''}`;
      let s = out.get(key);
      if (!s) {
        const precision = part.precision;
        s = {
          label,
          unit: byAxis ? undefined : part.unit,
          format: byAxis && axisFormat ? axisFormat : (v) => (typeof v === 'number' ? ctx.num(v, precision) : String(v)),
          axisFormat: byAxis,
          keyAxis: read.keyAxis,
          keys: 'category',
          keyField: read.keyField,
          range: read.range,
          pivot: read.pivot,
          fill: fills,
          shifted,
          customTooltip: typeof desc.tip === 'string',
          entries: [],
        };
        out.set(key, s);
      }
      return s;
    };
    for (const d of desc.rows) {
      if (!d || typeof d !== 'object') continue;
      const k = read.key(d);
      if (!k || k.key == null || (typeof k.key === 'number' && !Number.isFinite(k.key))) continue;
      const t = fieldValue(d, 't');
      for (const part of pointParts(desc, d, null)) {
        const s = seriesOf(part, d);
        if (!s.entries.length) s.keys = kindOf(k.key);
        s.entries.push({
          key: keyOf(k.key),
          end: k.end == null ? undefined : keyOf(k.end),
          column: k.column == null ? undefined : keyOf(k.column),
          at: isDate(t) ? t.getTime() : undefined,
          value: hasValue(part) ? part.value : null,
        });
      }
    }
  }
  return [...out.values()];
}

// The field of a datum holding `value` (the definition's points: `{day, hours}` for x 'day', y 'hours').
function fieldHolding(d: unknown, value: unknown): string | null {
  if (!d || typeof d !== 'object') return null;
  return Object.keys(d).find((k) => fieldValue(d, k) === value) ?? null;
}

/**
 * The series of a `definition` chart, whose marks the card did not build: its scene's points by group (else by the
 * field holding y, else `unnamed`), keyed by x, valued by y.
 */
export function pointSeries(ctx: CardContext, points: readonly TooltipPoint[], unnamed: string): DataSeries[] {
  const out = new Map<string, DataSeries>();
  for (const p of points) {
    const x = p.xValue;
    if (x == null || typeof x === 'object' && !isDate(x)) continue;
    const label = p.group != null ? String(p.groupLabel ?? p.group) : fieldHolding(p.datum, p.yValue) ?? unnamed;
    let s = out.get(label);
    if (!s) {
      s = {
        label, unit: undefined, format: (v) => (typeof v === 'number' ? ctx.num(v, 1) : String(v)), axisFormat: false,
        keyAxis: 'x', keys: kindOf(x), keyField: fieldHolding(p.datum, x), range: false, pivot: null, fill: false,
        shifted: false, customTooltip: false, entries: [],
      };
      out.set(label, s);
    }
    const y = p.yValue;
    const t = fieldValue(p.datum, 't');
    s.entries.push({ key: keyOf(x), at: isDate(t) ? t.getTime() : undefined, value: y != null && typeof y !== 'object' ? y : null });
  }
  return [...out.values()];
}
