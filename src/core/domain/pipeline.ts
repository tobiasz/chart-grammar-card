// `pipeline:` — TanStack Charts' data transforms over a dataset's rows, after `filter`:
//
//   pipeline:
//     - rollingWindow: {size: 24h, outputs: {avg24: {value: v, reduce: mean}}}
//     - binX: {value: "= d.v * 1.8 + 32", thresholds: 20}
//
// A step is a one-key object {transformName: options}, passed 1:1 to the TanStack function of that name. This module
// knows the names and resolves the card's additions in the options, without TanStack: "= …" accessors, reducers by
// name, a rollingWindow `size` as a duration, a binTimeX `interval` by name (local calendar). The adapter
// (adapters/tanstack/transforms.ts) supplies the reducer functions and runs the steps.

import {
  INTERVAL_NAMES, type IntervalName, isTransformName, OUTPUT_REDUCER_NAMES, type OutputReducerName, TRANSFORM_NAMES,
  type TransformName,
} from './datasets.ts';
import { compilePipelineExpression, isExpression } from './expression.ts';
import { isRecord } from './objects.ts';
import { bucketGrid } from './resample.ts';
import { type CalendarDuration, calendarDuration, DAY, HOUR, MINUTE, WEEK } from './time.ts';

/** Options a transform cannot do without: checked here, so the message names the step. */
const REQUIRED: Readonly<Record<TransformName, readonly string[]>> = {
  rollingWindow: ['size', 'outputs'],
  cumulative: ['outputs'],
  normalize: ['value'],
  binX: ['value'],
  binY: ['value'],
  binTimeX: ['value', 'interval'],
  groupBy: ['by', 'outputs'],
  rank: ['value'],
  select: ['select'],
  fold: ['fields'],
  stackRowsY: ['x', 'y'],
  waterfall: ['value'],
};

/** A reducer: a name, or {quantile: p} with p in [0, 1]. */
export type Reducer = OutputReducerName | { readonly quantile: number };

/** A time interval as TanStack's binTimeX reads it (d3's interval contract). */
export interface CalendarInterval {
  floor(date: Date): Date;
  offset(date: Date, step?: number): Date;
  range(start: Date, stop: Date, step?: number): Date[];
}

/** A field name, or an accessor TanStack calls with the row and {index, data}. */
export type StepAccessor = string | ((d: unknown, ctx: unknown) => unknown);

/** One named output of a reducing transform. */
export interface StepOutput {
  value?: StepAccessor;
  reduce: Reducer;
}

/** A step ready to run: TanStack's options, with the card's additions resolved and reducers still by name. */
export interface PipelineStep {
  readonly name: TransformName;
  readonly options: Readonly<Record<string, unknown>> & { readonly outputs?: Readonly<Record<string, StepOutput>> };
}

/** What step options may depend on: the time between the dataset's rows (resample, statistics period), if fixed. */
export interface StepContext {
  rowStep: CalendarDuration | null;
}

// Options holding a field or an accessor.
const ACCESSOR_OPTIONS: readonly string[] = ['value', 'orderBy', 'x', 'y', 'z'];

/** The step of a `pipeline:` entry; an error says what is wrong with it. */
export function pipelineStep(entry: unknown, ctx: StepContext): PipelineStep {
  const [name, raw] = isRecord(entry) ? Object.entries(entry)[0] ?? [] : [];
  if (name === undefined || (isRecord(entry) && Object.keys(entry).length !== 1)) {
    throw new Error('a step is one transform: {transformName: options}');
  }
  if (!isTransformName(name)) throw new Error(`unknown transform "${name}" (${TRANSFORM_NAMES.join(', ')})`);
  if (!isRecord(raw)) throw new Error(`${name}: options are a mapping ({…})`);
  const missing = REQUIRED[name].filter((option) => raw[option] === undefined);
  if (missing.length) throw new Error(`${name}: needs ${missing.map((m) => `\`${m}:\``).join(', ')}`);
  const options: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(raw)) {
    if (ACCESSOR_OPTIONS.includes(key)) options[key] = accessor(name, `\`${key}:\``, v);
    else if (key === 'by') options[key] = groupSpec(name, v);
    else if (key === 'outputs') options[key] = outputs(name, v);
    else if (key === 'size' && name === 'rollingWindow') options[key] = rowCount(v, ctx);
    else if (key === 'interval' && name === 'binTimeX') options[key] = intervalOption(v);
    else options[key] = v;
  }
  return { name, options };
}

/** The steps of a dataset's `pipeline:`; an error names the dataset and the step. */
export function pipelineSteps(key: string, entries: unknown, ctx: StepContext): PipelineStep[] {
  if (entries === undefined || entries === null) return [];
  if (!Array.isArray(entries)) throw new Error(`dataset "${key}": pipeline: is a list of steps`);
  return entries.map((entry, i) => {
    try {
      return pipelineStep(entry, ctx);
    } catch (e) {
      throw stepError(key, i, e);
    }
  });
}

/** An error of step `index` (0-based) of the dataset `key`, with the message of `e`. */
export function stepError(key: string, index: number, e: unknown): Error {
  return new Error(`dataset "${key}", pipeline step ${index + 1}: ${e instanceof Error ? e.message : String(e)}`);
}

// A field name, or "= …" compiled into an accessor; a function (a config built by code) as it is.
function accessor(name: TransformName, what: string, v: unknown): StepAccessor {
  if (typeof v === 'function') return v as StepAccessor;
  if (typeof v !== 'string') throw new Error(`${name}: ${what} is a field or an expression "= …", not ${JSON.stringify(v)}`);
  if (!isExpression(v)) return v;
  const f = compilePipelineExpression(v);
  return (d, c) => f(d, c);
}

// `by: series` or `by: {hour: hour, part: "= d.hour < 12 ? 'am' : 'pm'"}`: every group field is named.
function groupSpec(name: TransformName, v: unknown): StepAccessor | Record<string, StepAccessor> {
  if (isExpression(v)) throw new Error(`${name}: an expression in \`by:\` needs a name: by: {name: "${v}"}`);
  if (typeof v === 'string') return v;
  if (!isRecord(v)) throw new Error(`${name}: \`by:\` is a field or a mapping {name: field or "= …"}`);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, accessor(name, `\`by.${k}:\``, x)]));
}

function outputs(name: TransformName, v: unknown): Record<string, StepOutput> {
  if (!isRecord(v)) throw new Error(`${name}: \`outputs:\` is a mapping {name: {value, reduce}}`);
  return Object.fromEntries(Object.entries(v).map(([output, spec]): [string, StepOutput] => {
    if (!isRecord(spec)) throw new Error(`${name}: output "${output}" is {value, reduce}`);
    const reduce = reducer(name, output, spec['reduce']);
    if (reduce !== 'count' && spec['value'] === undefined) throw new Error(`${name}: output "${output}" needs \`value:\` to reduce`);
    const value = spec['value'] === undefined ? {} : { value: accessor(name, `output "${output}" \`value:\``, spec['value']) };
    return [output, { ...spec, ...value, reduce }];
  }));
}

function reducer(name: TransformName, output: string, v: unknown): Reducer {
  const known = OUTPUT_REDUCER_NAMES.find((r) => r === v);
  if (known) return known;
  if (isRecord(v) && Object.keys(v).length === 1 && 'quantile' in v) {
    const p = v['quantile'];
    if (typeof p === 'number' && p >= 0 && p <= 1) return { quantile: p };
    throw new Error(`${name}: output "${output}": quantile is a probability from 0 to 1, not ${JSON.stringify(p)}`);
  }
  const shown = v === undefined ? 'no reducer' : `unknown reducer ${JSON.stringify(v)}`;
  throw new Error(`${name}: output "${output}": ${shown} (${OUTPUT_REDUCER_NAMES.join(', ')}, or {quantile: 0.9})`);
}

// rollingWindow `size`: a row count, or a duration over rows `rowStep` apart (24h of 1h rows = 24 rows, 12mo of
// monthly rows = 12 rows). Months and days do not divide each other: 1y of daily rows is 365 or 366.
function rowCount(v: unknown, { rowStep }: StepContext): unknown {
  if (typeof v !== 'string') return v;
  const size = calendarDuration(v, null);
  if (size === null) throw new Error(`rollingWindow: size "${v}" is neither a row count nor a duration (24h)`);
  if (rowStep === null) {
    throw new Error(`rollingWindow: size "${v}" needs rows at a fixed step: give the dataset a \`resample:\`, or a row count`);
  }
  if (Boolean(size.months) !== Boolean(rowStep.months)) {
    throw new Error(`rollingWindow: size "${v}" and rows ${rowStep.months ? 'months' : 'days or less'} apart do not divide: give a row count`);
  }
  return Math.max(1, Math.round(size.months ? size.months / rowStep.months : size.ms / rowStep.ms));
}

function intervalOption(v: unknown): CalendarInterval {
  const name = INTERVAL_NAMES.find((i) => i === v);
  if (!name) throw new Error(`binTimeX: unknown interval ${JSON.stringify(v)} (${INTERVAL_NAMES.join(', ')})`);
  return calendarInterval(name);
}

const GRID_STEP: Readonly<Record<IntervalName, CalendarDuration>> = {
  minute: { months: 0, ms: MINUTE }, hour: { months: 0, ms: HOUR }, day: { months: 0, ms: DAY }, week: { months: 0, ms: WEEK },
  month: { months: 1, ms: 0 }, year: { months: 12, ms: 0 },
};

/**
 * A local calendar interval: minutes and hours on the local clock (a +5:30 zone too), days from local midnight
 * (23 or 25 hours on a DST day), weeks from Monday, months from the 1st, years from 1 January; the bucket grid of
 * `resample`.
 */
export function calendarInterval(name: IntervalName): CalendarInterval {
  const grid = bucketGrid(GRID_STEP[name]);
  const offset = (t: number, step: number): number => {
    let k = t;
    for (let i = 0; i < step; i += 1) k = grid.next(k);
    for (let i = 0; i > step; i -= 1) k = grid.floor(grid.floor(k) - 1);
    return k;
  };
  const steps = (step: number | undefined): number => (step === undefined ? 1 : Math.floor(step));
  return {
    floor: (d) => new Date(grid.floor(d.getTime())),
    offset: (d, step) => new Date(offset(d.getTime(), steps(step))),
    range(start, stop, step) {
      const n = steps(step);
      const out: Date[] = [];
      if (!(n >= 1)) return out;
      const first = grid.floor(start.getTime());
      for (let k = first < start.getTime() ? grid.next(first) : first; k < stop.getTime(); k = offset(k, n)) out.push(new Date(k));
      return out;
    },
  };
}
