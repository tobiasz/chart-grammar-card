// The JS escape hatch: `definition` is a function body that gets the data and all of TanStack and returns a spec
// or a finished definition. A spec without `tooltip` gets the card's tooltip (time heading, "group: value" lines);
// `tooltip: false` has none.

import * as tc from '@tanstack/charts';
import { compileFunctionBody, type ExpressionFormat } from '../../../core/domain/expression.ts';
import { dictionary } from '../../../core/domain/objects.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import type { ChartWindow } from '../../../core/domain/time.ts';
import { asTanStackOptions, type CardContext, type CardTheme } from './context.ts';
import { fieldValue } from './mark-data.ts';
import type { CardSpec } from './spec.ts';
import { cardTooltip, type TooltipMarks } from './tooltip.ts';

/** What a definition sees (see README, "JS escape hatch"). */
export interface DefinitionApi {
  data: Datasets;
  tc: typeof tc;
  helpers: CardContext['helpers'];
  hass: unknown;
  range: ChartWindow;
  fmt: ExpressionFormat;
  theme: CardTheme;
}

const API_NAMES = ['data', 'tc', 'helpers', 'hass', 'range', 'fmt', 'theme'] as const satisfies readonly (keyof DefinitionApi)[];

/** No marks of the card's own: the tooltip describes the definition's points generically. */
const NO_MARKS: TooltipMarks = { descriptions: dictionary(), order: [] };

/** Whatever the definition returns; a spec ({marks, …}) becomes a definition with the card's theme and tooltip. */
export function definitionChart(ctx: CardContext, body: string): unknown {
  const run = compileFunctionBody<DefinitionApi>(body, API_NAMES);
  const result = run({ data: ctx.data, tc, helpers: ctx.helpers, hass: ctx.hass, range: ctx.range, fmt: ctx.num, theme: ctx.theme });
  if (!result || !fieldValue(result, 'marks')) return result;
  const spec: Record<string, unknown> = { theme: ctx.theme, ...result };
  if (spec['tooltip'] === undefined && ctx.config.tooltip !== false) spec['tooltip'] = cardTooltip(ctx, NO_MARKS, { fill: false });
  // A spec written in the dashboard: TanStack checks it.
  return tc.defineChart(asTanStackOptions<CardSpec>(spec));
}
