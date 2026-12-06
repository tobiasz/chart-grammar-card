// `facet:` → small multiples: one cell per value of `by` (default: the series), every cell drawing the card's marks
// over its rows, with shared scales and the card's tooltip around them.

import * as tc from '@tanstack/charts';
import type { ChartKey } from '@tanstack/charts';
import type { FacetConfig } from '../../domain/config.ts';
import { compileChartExpression } from '../../domain/expression.ts';
import { ownValue } from '../../domain/objects.ts';
import type { Row } from '../../domain/rows.ts';
import { asTanStackOptions, type CardContext, type CardDefinition, channel } from './context.ts';
import { type HighlightPlan, seriesPerCell } from './highlight.ts';
import { defaultDataset, rowAccessor } from './mark-data.ts';
import { buildSpec } from './spec.ts';
import { cardTooltip, type TooltipMarks } from './tooltip.ts';

// Cell labels: none, the key, or an expression over `key`.
function cellLabel(ctx: CardContext, label: FacetConfig['label']): boolean | ((key: ChartKey) => string) {
  if (label === false) return false;
  if (typeof label !== 'string') return true;
  const f = compileChartExpression<[key: ChartKey]>(label, ['key']);
  return (k) => String(f(k, ctx.num));
}

/** The facet chart, the marks its tooltip describes and how they highlight. */
export function facetChart(ctx: CardContext, f: FacetConfig): { definition: CardDefinition; marks: TooltipMarks; highlight: HighlightPlan | null } {
  const key = String(f.data ?? defaultDataset(ctx.config));
  const rows: readonly Row[] = ownValue(ctx.data, key) || [];
  // A field name or an "=" expression, as in mark channels.
  const by = asTanStackOptions<tc.Channel<Row, ChartKey>>(channel(ctx, f.by ?? 'series'));
  const label = cellLabel(ctx, f.label);
  // Highlighting by default only where one cell draws two or more series: a facet by series has one per cell.
  const cellOf = rowAccessor(ctx, f.by ?? 'series') ?? (() => undefined);
  const shared = buildSpec(ctx, ctx.data, true, { plotSeries: (marks) => seriesPerCell(marks, key, cellOf) });
  const mark = tc.facet(rows, {
    by,
    ...(f.columns ? { columns: f.columns } : {}),
    ...(f.minWidth ? { minWidth: f.minWidth } : {}),
    ...(f.gap !== undefined ? { gap: f.gap } : {}),
    ...(f.axes ? { axes: f.axes } : {}),
    label,
    // Cells may be built later (during layout), from the cell's rows in place of the whole dataset.
    chart: (group) => {
      // Highlighting as decided over the whole dataset, so every cell dims alike.
      const { spec } = buildSpec(ctx, { ...ctx.data, [key]: group }, true, { highlight: shared.highlight });
      // The same scales (same domain) in every cell, or the shared outer axes do not match.
      spec.scales = shared.spec.scales;
      delete spec.margin;
      return spec;
    },
  });
  // Like facetChart, but with the theme (cell labels) and a nearest-point tooltip.
  const definition = tc.defineChart({
    marks: [mark],
    margin: 0,
    theme: ctx.theme,
    scales: { x: null, y: null },
    ...(ctx.config.tooltip !== false ? { tooltip: cardTooltip(ctx, shared.marks, { fill: false }) } : {}),
  });
  return { definition, marks: shared.marks, highlight: shared.highlight };
}
