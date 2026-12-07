// Lists of items → rows: a list in an entity's attributes (`list:` datasets) or a weather forecast (`forecast:`).
//
//   fields: {t: start, v: value, price: "= d.value * 100"}   # output field ← item key, or "= expression" over `d`
//
// A row holds the mapped fields first, then the fields derived from `t` (hour, day, weekday, month, year, date),
// `entity` and `series`, then every other key of the item unchanged; none of them overwrites an earlier one. `t`,
// and `start` / `end` when they are mapped, are times (parseTime); a row without a valid time is dropped. Rows are
// kept when `t` lies in the window [start, end) (an item at the window end belongs to the next window), or, with
// `start` and `end` mapped, when the interval [start, end) overlaps it.

import { compileFieldExpression, type ExpressionScope, isExpression, NO_SCOPE } from './expression.ts';
import { hasOwn, isRecord, ownValue, setOwn } from './objects.ts';
import { type DateLabels, numberOrNull, type Row, timeFields } from './rows.ts';
import { parseTime } from './time.ts';

/** An item of a list: one object. */
export type Item = Readonly<Record<string, unknown>>;

/** `fields:` as written: output field → item key or "= expression". */
export type FieldsConfig = Readonly<Record<string, string>>;

/** `fields:` compiled: output field and how to read it from an item, in config order. */
export type CompiledFields = readonly (readonly [field: string, read: (item: Item) => unknown])[];

/**
 * `fields` (after `defaults`, which it overrides) as readers: an item key, or an expression over the item `d` (with
 * `hass` and `range` from `scope`). Anything else than text reads nothing.
 */
export function compileFields(fields: FieldsConfig | undefined, defaults: FieldsConfig = {}, scope: ExpressionScope = NO_SCOPE): CompiledFields {
  const merged = new Map(Object.entries({ ...defaults, ...(isRecord(fields) ? fields : {}) }));
  return [...merged].map(([field, source]): readonly [string, (item: Item) => unknown] => {
    if (isExpression(source)) {
      const f = compileFieldExpression(source, scope);
      return [field, (item) => f(item)];
    }
    return [field, typeof source === 'string' ? (item) => ownValue(item, source) : () => undefined];
  });
}

/**
 * The items of an attribute value: the objects of a list, or one {t: key, v: value} per entry of an object map
 * ({"2026-12-06T10:00:00+01:00": 512}); nothing for anything else.
 */
export function attributeItems(value: unknown): Item[] {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (isRecord(value)) return Object.entries(value).map(([t, v]) => ({ t, v }));
  return [];
}

export interface ItemRowsOptions {
  fields: CompiledFields;
  /**
   * The dataset's window on the axis, and the axis time of a recorded time (a dataset `offset`). The end is
   * exclusive, unless `includeEnd` (current states: their row is at now, where their data ends).
   */
  bounds: { start: number; end: number; includeEnd?: boolean; toAxis: (t: number) => number };
  entity: string;
  series: string;
  /** The dataset `transform` of `v` (null: a gap). */
  transform: ((v: number) => unknown) | null;
  /** One Date per instant (see sharedDates). */
  dateOf: (t: number) => Date;
  labels: DateLabels;
}

const INTERVAL_FIELDS = ['start', 'end'] as const;

/** Rows of `items` (see the top of this file), sorted by `t`. */
export function itemRows(items: readonly Item[], o: ItemRowsOptions): Row[] {
  const mapped = new Set(o.fields.map(([field]) => field));
  const interval = INTERVAL_FIELDS.every((f) => mapped.has(f));
  // The previous valid time of each time field, so a local time that happens twice (DST) reads ascending.
  const previous = new Map<string, number>();
  const time = (field: string, value: unknown): number | null => {
    const t = parseTime(value, previous.get(field));
    if (t !== null) previous.set(field, t);
    return t === null ? null : o.bounds.toAxis(t);
  };
  const value = (v: unknown): number | null => {
    const n = numberOrNull(v);
    return n === null || !o.transform ? n : numberOrNull(o.transform(n));
  };
  const out: [number, Row][] = [];
  for (const item of items) {
    const row: Record<string, unknown> = {};
    for (const [field, read] of o.fields) setOwn(row, field, read(item));
    const t = time('t', mapped.has('t') ? row['t'] : ownValue(item, 't'));
    if (t === null) continue;
    const date = o.dateOf(t);
    row['t'] = date;
    let valid = true;
    for (const field of INTERVAL_FIELDS) {
      if (!mapped.has(field)) continue;
      const ms = time(field, row[field]);
      if (ms === null) valid = false;
      else row[field] = o.dateOf(ms);
    }
    if (!valid || !inWindow(row, t, interval, o.bounds)) continue;
    if (mapped.has('v')) row['v'] = value(row['v']);
    const rest: [string, unknown][] = [...Object.entries(timeFields(date, o.labels)), ['entity', o.entity], ['series', o.series]];
    for (const [key, v] of Object.entries(item)) rest.push([key, key === 'v' ? value(v) : v]);
    for (const [key, v] of rest) if (!hasOwn(row, key)) setOwn(row, key, v);
    out.push([t, row]);
  }
  return out.sort((a, b) => a[0] - b[0]).map(([, row]) => row);
}

// In the window: the interval [start, end) overlaps it, or (without both ends mapped) `t` lies in [start, end).
function inWindow(row: Readonly<Record<string, unknown>>, t: number, interval: boolean, w: ItemRowsOptions['bounds']): boolean {
  const start = row['start'];
  const end = row['end'];
  if (interval && start instanceof Date && end instanceof Date) return start.getTime() < w.end && end.getTime() > w.start;
  return t >= w.start && (t < w.end || (w.includeEnd === true && t === w.end));
}
