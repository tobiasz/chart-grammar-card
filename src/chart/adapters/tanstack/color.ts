// `color:` → the TanStack color scale and legend: categories (domain / range) or a continuous scale interpolating
// between hex colors. When a line of the legend is dashed, the legend draws every line's swatch as a short line in
// its own dash, so dashed and solid series differ without their color.

import * as tc from '@tanstack/charts';
import type {
  ChartColorOptions, ChartColorScale, ChartKey, ColorLegendIndicatorRenderContext, ColorLegendOptions, SceneNode,
} from '@tanstack/charts';
import { type ColorConfig, type LegendConfig, legendToggle } from '../../domain/config.ts';
import { isExpression } from '../../../core/domain/expression.ts';
import { textsFor } from '../texts.ts';
import { asTanStackOptions, type CardContext, formatOf } from './context.ts';
import { toggleLegend } from './legend.ts';
import type { MarkDescription } from './marks.ts';

const DEFAULT_CONTINUOUS_RANGE = ['#1e1b4b', '#8b7cf6', '#fbbf24'];

function hexToRgb(hex: string): number[] {
  const x = hex.replace('#', '');
  const parts = x.length === 3 ? x.split('').map((c) => c + c) : [x.slice(0, 2), x.slice(2, 4), x.slice(4, 6)];
  return parts.map((c) => parseInt(c, 16));
}

/** Continuous color scale without d3-scale: linear RGB interpolation between the `range` stops (hex colors). */
export function continuousColor(range: readonly string[], domain?: readonly number[]): ChartColorScale {
  const stops = range.map(hexToRgb);
  return {
    id: 'continuous',
    resolve({ values }) {
      const numbers = values.map(Number).filter(Number.isFinite);
      // Magnitude starts at zero (like a bar axis) unless `domain` says otherwise; an incomplete domain is NaN.
      const [lo = Number.NaN, hi = Number.NaN] = domain || [Math.min(0, ...numbers), Math.max(...numbers)];
      const map = (v: unknown): string => {
        const n = Number(v);
        if (v == null || !Number.isFinite(n)) return 'transparent';
        const t = hi > lo ? Math.min(1, Math.max(0, (n - lo) / (hi - lo))) : 0;
        const pos = t * (stops.length - 1);
        const i = Math.min(stops.length - 2, Math.floor(pos));
        const u = pos - i;
        const a = stops[i] ?? [];
        const b = stops[i + 1] || a;
        return `rgb(${a.map((c, k) => Math.round(c + ((b[k] ?? Number.NaN) - c) * u)).join(', ')})`;
      };
      return { type: 'linear', kind: 'continuous', domain: [lo, hi], range, map };
    },
  };
}

/** How a line draws: its dash pattern and width, as written on the mark. */
export interface LineStroke {
  dash: string | undefined;
  width: number | undefined;
}

/** Marks whose legend swatch is a line. */
const LINE_MARKS: readonly string[] = ['lineY', 'lineX'];
// Legend swatches of lines: wide enough for a "4 4" dash to show twice.
const LINE_SWATCH_WIDTH = 18;

/** The stroke of every legend value (series name) a line mark draws, by value. */
export function legendStrokes(descriptions: Readonly<Record<string, MarkDescription>>): Map<string, LineStroke> {
  const out = new Map<string, LineStroke>();
  for (const desc of Object.values(descriptions)) {
    if (!LINE_MARKS.includes(desc.name) || desc.o.decorative) continue;
    const dash = desc.o['strokeDasharray'];
    const width = desc.o['strokeWidth'];
    const stroke: LineStroke = {
      dash: (typeof dash === 'string' && !isExpression(dash)) || typeof dash === 'number' ? String(dash) : undefined,
      width: typeof width === 'number' && Number.isFinite(width) ? width : undefined,
    };
    // Every row: a series hidden from the legend keeps its swatch.
    const values = desc.z ? new Set(desc.allRows.map((d) => desc.z?.(d))) : new Set([desc.label]);
    for (const v of values) if (v != null && !out.has(String(v))) out.set(String(v), stroke);
  }
  return out;
}

// Legend items whose swatches are lines in each series' dash (dots, as by default, for other values).
function strokeItems(strokes: ReadonlyMap<string, LineStroke>): ColorLegendOptions['items'] {
  return tc.colorLegendItems({
    indicator: {
      width: LINE_SWATCH_WIDTH,
      render: (value: unknown, c: ColorLegendIndicatorRenderContext): SceneNode => {
        const { x, y, width, height } = c.bounds;
        const stroke = strokes.get(String(value));
        if (!stroke) {
          return { kind: 'dot', key: `legend-dot:${String(value)}`, x: x + width / 2, y: y + height / 2, radius: Math.min(width, height) / 2, style: { fill: c.color } };
        }
        return {
          kind: 'rule', key: `legend-line:${String(value)}`, x1: x, x2: x + width, y1: y + height / 2, y2: y + height / 2,
          style: { stroke: c.color, strokeWidth: Math.min(3, stroke.width ?? 2), ...(stroke.dash ? { strokeDasharray: stroke.dash } : {}) },
        };
      },
    },
  });
}

/** What a legend that toggles series (`legend.toggle`) needs of the build. */
export interface LegendBuild {
  /** Every value of the color scale, hidden series too, in the order TanStack infers them (marks.ts). */
  domain: readonly ChartKey[];
  /** A hovered item highlights its series (the chart highlights). */
  hover: boolean;
}

/**
 * The color options of the chart spec; `strokes` (legendStrokes) of its line marks. With `legend.toggle` the legend
 * is the card's buttons (legend.ts); while a series is hidden the domain keeps it, so no color moves.
 */
export function colorOptions(ctx: CardContext, k: ColorConfig, strokes: ReadonlyMap<string, LineStroke> = new Map(), build?: LegendBuild): ChartColorOptions {
  const out: ChartColorOptions = {};
  const continuous = k.type === 'continuous' || k.type === 'sequential';
  // A continuous domain is numeric: [min, max].
  if (continuous) out.resolver = continuousColor(k.range || DEFAULT_CONTINUOUS_RANGE, k.domain as readonly number[] | undefined);
  else {
    if (k.domain) out.domain = k.domain;
    if (k.range) out.range = k.range;
  }
  if (k.legend) {
    const yaml: LegendConfig = typeof k.legend === 'object' ? k.legend : {};
    const format = formatOf(ctx, yaml.format, undefined) || ((v: unknown) => ctx.num(v, k.precision ?? 1));
    const legend = asTanStackOptions<ColorLegendOptions>({ ...yaml, format });
    const dashed = [...strokes.values()].some((s) => s.dash);
    out.legend = continuous ? tc.colorGradientLegend(legend) : tc.colorLegend(dashed ? { ...legend, items: strokeItems(strokes) } : legend);
    if (!continuous && build && legendToggle(ctx.config)) {
      const hidden = ctx.view.hidden ?? new Set<string>();
      const texts = textsFor(ctx.fmt.language);
      const itemFormat = formatOf(ctx, yaml.format, undefined) ?? ((v: unknown) => String(v));
      out.legend = toggleLegend({
        fallback: out.legend,
        hidden,
        label: typeof yaml.label === 'string' ? yaml.label : undefined,
        format: itemFormat,
        strokes,
        hover: build.hover,
        texts: { legend: texts.legend, noSeries: texts.noSeries },
        placement: yaml['placement'] === 'bottom' ? 'bottom' : 'top',
        onToggle: ctx.view.onLegendToggle ?? (() => {}),
      });
      if (!k.domain && hidden.size) out.domain = build.domain;
    }
  }
  return out;
}
