// A dataset's `pipeline:` over its rows: the steps (domain/pipeline.ts) in order through the TransformRunner port.
// Rows a step makes with a time `t` (groupBy by {t: date}) get the derived fields they lack (hour, day, weekday,
// month, year, date), so they work on category axes like any other; outputs of those names are kept. An error
// names the dataset and the step.

import { type DatasetsConfig, rowStep } from '../domain/datasets.ts';
import { hasOwn } from '../domain/objects.ts';
import { pipelineSteps, stepError } from '../domain/pipeline.ts';
import { type DateLabels, type Row, type TimeFields, timeFields } from '../domain/rows.ts';
import type { TransformRunner } from './ports.ts';

const DERIVED_FIELDS: readonly (keyof TimeFields)[] = ['hour', 'day', 'weekday', 'month', 'year', 'date'];

export interface PipelineContext {
  /** The config's datasets, for the row step of `key` (durations in step options). */
  datasets: DatasetsConfig | undefined;
  key: string;
  runner: TransformRunner;
  /** One Date per instant (see sharedDates). */
  dateOf: (t: number) => Date;
  labels: DateLabels;
}

/** `rows` after the dataset's pipeline (as they are without one). */
export function runPipeline(rows: readonly Row[], entries: unknown, ctx: PipelineContext): readonly Row[] {
  const steps = pipelineSteps(ctx.key, entries, { rowStep: rowStep(ctx.datasets, ctx.key) });
  if (!steps.length) return rows;
  let out = rows;
  steps.forEach((step, i) => {
    try {
      out = ctx.runner.run(step, out);
    } catch (e) {
      throw stepError(ctx.key, i, e instanceof Error ? new Error(`${step.name}: ${e.message}`) : e);
    }
  });
  return out.map((row) => {
    const t = row['t'];
    if (!(t instanceof Date) || !Number.isFinite(t.getTime())) return row;
    const date = ctx.dateOf(t.getTime());
    const missing = DERIVED_FIELDS.filter((field) => !hasOwn(row, field));
    if (!missing.length && date === t) return row;
    const derived = timeFields(date, ctx.labels);
    return { ...row, t: date, ...Object.fromEntries(missing.map((field) => [field, derived[field]])) };
  });
}
