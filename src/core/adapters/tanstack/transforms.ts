// The TransformRunner of the application (application/ports.ts) on TanStack Charts' data transforms: a pipeline
// step (domain/pipeline.ts) goes to the transform of its name, with its reducers turned into TanStack's.

import * as tc from '@tanstack/charts';
import type { TransformReduceContext } from '@tanstack/charts';
import type { TransformRunner } from '../../application/ports.ts';
import type { ReducerFunctionName, TransformName } from '../../domain/datasets.ts';
import { ownValue } from '../../domain/objects.ts';
import type { PipelineStep, Reducer, StepOutput } from '../../domain/pipeline.ts';
import type { Row } from '../../domain/rows.ts';

// The loose boundary of the YAML dispatch: options from YAML go to the TanStack transform picked by name, so the
// call cannot use that transform's own option types (TanStack checks what it reads). A record over every name, so
// the compiler points at a transform added to TRANSFORM_NAMES without its function.
type YamlTransform = (rows: readonly Row[], options: Record<string, unknown>) => readonly Row[];
const TRANSFORMS: Readonly<Record<TransformName, unknown>> = {
  rollingWindow: tc.rollingWindow,
  cumulative: tc.cumulative,
  normalize: tc.normalize,
  binX: tc.binX,
  binY: tc.binY,
  binTimeX: tc.binTimeX,
  groupBy: tc.groupBy,
  rank: tc.rank,
  select: tc.select,
  fold: tc.fold,
  stackRowsY: tc.stackRowsY,
  waterfall: tc.waterfall,
};

type ReducerFunction = (context: TransformReduceContext<unknown>) => number;
const REDUCER_FUNCTIONS: Readonly<Record<ReducerFunctionName, ReducerFunction>> = {
  median: tc.median,
  first: tc.first,
  last: tc.last,
  delta: tc.delta,
  ratio: tc.ratio,
  variance: tc.variance,
  deviation: tc.deviation,
};

/** A reducer as TanStack takes it: its built-in names as they are, the others as its reducer functions. */
function tanstackReducer(reduce: Reducer): string | ReducerFunction {
  if (typeof reduce === 'object') return tc.quantile(reduce.quantile);
  return ownValue(REDUCER_FUNCTIONS, reduce) ?? reduce;
}

function withReducers(outputs: Readonly<Record<string, StepOutput>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(outputs).map(([name, o]) => [name, { ...o, reduce: tanstackReducer(o.reduce) }]));
}

export const tanstackTransforms: TransformRunner = {
  run({ name, options }: PipelineStep, rows: readonly Row[]): readonly Row[] {
    const transform = TRANSFORMS[name] as YamlTransform;
    return transform(rows, options.outputs ? { ...options, outputs: withReducers(options.outputs) } : { ...options });
  },
};
