// One chart spec from the card config: its marks, scales, color scale and tooltip. A facet builds one per cell.

import * as tc from '@tanstack/charts';
import type { ChartColorOptions, ChartCursorBinding, ChartFocusMode, ChartGradient, ChartKey } from '@tanstack/charts';
import { type FocusPreset, interactionOptions, markEntry } from '../../domain/config.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import { colorOptions, legendStrokes } from './color.ts';
import type { AnyMark, CardContext, CardTheme } from './context.ts';
import type { HighlightPlan } from './highlight.ts';
import { buildLayers, type LayerOptions } from './marks.ts';
import { buildScales, type PositionScales } from './scales.ts';
import { SERIES_MARKS } from './series.ts';
import { type CardTooltip, cardTooltip, type TooltipMarks } from './tooltip.ts';

/** The TanStack spec the card builds (before defineChart). */
export interface CardSpec {
  marks: AnyMark[];
  gradients: ChartGradient[];
  clip: boolean;
  theme: CardTheme;
  scales: PositionScales;
  guides?: boolean;
  margin?: CardContext['config']['margin'];
  color?: ChartColorOptions;
  focus?: ChartFocusMode;
  maxFocusDistance?: number;
  tooltip?: CardTooltip;
  /** The card's sync cursor (interactions.sync). */
  cursor?: ChartCursorBinding;
}

export interface BuiltSpec {
  spec: CardSpec;
  /** What the card's tooltip describes. */
  marks: TooltipMarks;
  /** The focus mode the spec uses (none in facet cells). */
  focus: FocusPreset | undefined;
  /** How its marks highlight their series on focus, or null. */
  highlight: HighlightPlan | null;
  /** Every value of the color scale its marks give, hidden series too (a facet colors every cell with them). */
  colorDomain: readonly ChartKey[];
}

/**
 * The spec over `data`. A facet cell (`faceted`) has no tooltip or focus of its own: the facet chart around the
 * cells has them. `options` decide how the marks highlight (see LayerOptions).
 */
export function buildSpec(ctx: CardContext, data: Datasets, faceted: boolean, options: Omit<LayerOptions, 'focus'> = {}): BuiltSpec {
  const c = ctx.config;
  // Lines and areas share one tooltip at the hovered time, unless `focus: nearest`.
  const grouped = !faceted && c.focus !== 'nearest' && (c.marks || []).some((e) => SERIES_MARKS.includes(markEntry(e)?.[0] ?? ''));
  const focus = faceted ? undefined : c.focus ?? (grouped ? 'group-x' : undefined);
  // Without the tooltip the spec sets no focus: TanStack's default (nearest).
  const layers = buildLayers(ctx, data, { ...options, focus: c.tooltip !== false ? focus : undefined });
  const spec: CardSpec = {
    marks: layers.marks,
    gradients: layers.gradients,
    clip: c.clip ?? true,
    theme: ctx.theme,
    scales: buildScales(ctx, data, layers.full, faceted),
    ...(c.guides === false ? { guides: false } : {}),
    ...(c.margin !== undefined ? { margin: c.margin } : {}),
  };
  if (c.color) {
    spec.color = colorOptions(ctx, c.color, c.color.legend ? legendStrokes(layers.descriptions) : undefined, {
      domain: layers.colorValues, hover: layers.highlight !== null,
    });
  }
  if (!faceted && interactionOptions(c).sync !== null) {
    // Synced cards show the shared x: a crosshair unless the card draws its own.
    if (!(c.marks || []).some((e) => markEntry(e)?.[0] === 'crosshair')) spec.marks.push(tc.crosshair({ x: true, y: false }));
    if (ctx.view.cursor) spec.cursor = ctx.view.cursor;
  }
  const marks: TooltipMarks = { descriptions: layers.descriptions, order: layers.order };
  if (c.tooltip !== false && !faceted) {
    if (focus) spec.focus = focus;
    if (focus === 'group-x') spec.maxFocusDistance = Number.POSITIVE_INFINITY;
    spec.tooltip = cardTooltip(ctx, marks, { fill: focus === 'group-x' });
  }
  return { spec, marks, focus, highlight: layers.highlight, colorDomain: layers.colorValues };
}
