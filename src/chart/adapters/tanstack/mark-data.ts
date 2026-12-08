// The rows a mark draws (a dataset, literal rows or `values`), what the card knows about them (labels and units
// for the tooltip) and how the card reads a channel of a row.

import { type CardConfig, type MarkOptionsConfig, noDataset } from '../../domain/config.ts';
import { entitiesOf } from '../../../core/domain/datasets.ts';
import { compileChartExpression, isExpression } from '../../../core/domain/expression.ts';
import { dictionary, hasOwn, ownValue } from '../../../core/domain/objects.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import { type Accessor, type CardContext, expressionChannel } from './context.ts';

/** The first dataset: marks without `data:` use it. */
export function defaultDataset(config: CardConfig): string | undefined {
  return Object.keys(config.data || {})[0];
}

// [].concat(x): an array's items, or x alone.
const listOf = (x: unknown): unknown[] => (Array.isArray(x) ? [...x] : [x]);

/** Rows of a mark: `values` (literal, or an expression over `hass` and `range`), literal `data`, or a dataset. */
export function markRows(ctx: CardContext, o: MarkOptionsConfig, data: Datasets): readonly unknown[] {
  if (isExpression(o.values)) {
    // `values: "= [Number(hass.states['input_number.x'].state)]"`: rows computed from current states.
    const values = compileChartExpression<[hass: unknown, range: unknown]>(o.values, ['hass', 'range']);
    return listOf(values(ctx.hass, ctx.range, ctx.num));
  }
  if (o.values !== undefined) return listOf(o.values);
  if (Array.isArray(o.data)) return o.data;
  const key = o.data ?? defaultDataset(ctx.config);
  if (!hasOwn(data, key)) throw noDataset(key);
  return data[String(key)] ?? [];
}

/** The dataset a mark draws, or null for literal rows and `values`. */
export function markDatasetKey(ctx: CardContext, o: MarkOptionsConfig): string | null {
  if (typeof o.data === 'string') return o.data;
  return o.values === undefined && !Array.isArray(o.data) ? defaultDataset(ctx.config) ?? null : null;
}

/** Labels and units of a dataset's values, for the tooltip. */
export interface DatasetMeta {
  /** Column labels of wide rows (`names`, else the column), field labels of other datasets without entities. */
  labels: Record<string, string>;
  /** Column units of wide rows (`units`, else the dataset `unit`, else the entity's unit), or field units (`units`). */
  units: Record<string, string | undefined>;
  /** Unit of the values (`v`) of other rows: the dataset `unit`, else the entity's (not for an attribute). */
  unit: string | undefined;
  /** The dataset's own `unit`: the unit of its other fields (those a pipeline adds), which are not the entity's. */
  datasetUnit: string | undefined;
}

export function emptyMeta(): DatasetMeta {
  return { labels: dictionary(), units: dictionary(), unit: undefined, datasetUnit: undefined };
}

export function datasetMeta(ctx: CardContext, key: string): DatasetMeta {
  const dataset = ownValue(ctx.config.data, key) || {};
  const source = dataset.history || dataset.statistics;
  const meta: DatasetMeta = { ...emptyMeta(), unit: dataset.unit, datasetUnit: dataset.unit };
  if (!source) {
    // Lists, forecasts, states, derived and literal rows: labels and units by field, as configured.
    for (const [field, label] of Object.entries(dataset.names || {})) meta.labels[field] = label;
    for (const [field, unit] of Object.entries(dataset.units || {})) meta.units[field] = unit;
    // The `v` of a state is the entity's state, in the entity's unit.
    const states = dataset.state === undefined ? [] : entitiesOf(dataset.state).list;
    if (meta.unit === undefined && states.length === 1 && states[0] !== undefined) meta.unit = ctx.entities.unit(states[0]);
    return meta;
  }
  const { list, columns } = entitiesOf(source);
  if (columns) {
    for (const [column, entity] of Object.entries(columns)) {
      meta.labels[column] = ownValue(dataset.names, column) || column;
      meta.units[column] = ownValue(dataset.units, column) ?? dataset.unit ?? ctx.entities.unit(entity);
    }
  } else {
    const entity = list[0];
    meta.unit = dataset.unit ?? (dataset.attribute || entity === undefined ? undefined : ctx.entities.unit(entity));
    for (const [field, unit] of Object.entries(dataset.units || {})) meta.units[field] = unit;
  }
  return meta;
}

/** The field a channel names (plain text other than `full`, not an expression), else null. */
export function fieldName(v: unknown): string | null {
  return typeof v === 'string' && v !== 'full' && !isExpression(v) ? v : null;
}

/** `row[field]` as JavaScript reads it: undefined for no row, the property of anything else. */
export function fieldValue(row: unknown, field: string): unknown {
  return row == null ? undefined : (row as Readonly<Record<string, unknown>>)[field];
}

/** The value of a channel for a row: a field, an "=" expression or a function; null for anything else. */
export function rowAccessor(ctx: CardContext, v: unknown): ((d: unknown) => unknown) | null {
  const field = fieldName(v);
  if (field) return (d) => fieldValue(d, field);
  if (isExpression(v)) {
    const f = expressionChannel(ctx, v);
    return (d) => f(d, {});
  }
  if (typeof v === 'function') return (d) => (v as Accessor)(d, {});
  return null;
}
