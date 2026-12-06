// `color:` → the TanStack color scale and legend: categories (domain / range) or a continuous scale interpolating
// between hex colors.

import * as tc from '@tanstack/charts';
import type { ChartColorOptions, ChartColorScale, ColorLegendOptions } from '@tanstack/charts';
import type { ColorConfig, LegendConfig } from '../../domain/config.ts';
import { asTanStackOptions, type CardContext, formatOf } from './context.ts';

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

/** The color options of the chart spec. */
export function colorOptions(ctx: CardContext, k: ColorConfig): ChartColorOptions {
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
    out.legend = continuous ? tc.colorGradientLegend(legend) : tc.colorLegend(legend);
  }
  return out;
}
