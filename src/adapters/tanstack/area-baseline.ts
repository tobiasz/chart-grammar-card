// Areas fill to the bottom of their axis, as in apexcharts-card. An `areaY` with `y` (or only `y2`) and no `y1`,
// of one series (nothing stacked on it), fills from 0 when the y domain holds 0 and from the bottom of the domain
// when it does not: a gradient then fades out at the bottom of the plot instead of being cut at y = 0 below it, and
// the area no longer pulls the axis down to 0. `areaX` likewise on x.
//
// The domain is resolved once, by TanStack: from the channels of every mark on the scale (this area's values,
// without the zero baseline it would otherwise add) and niced with the axis' own tick count. The area reads that
// domain in `resolveLayout`, TanStack's hook for marks that need the final scales, and draws to its bottom, so the
// area and the axis always agree, whatever `nice` did.

import * as tc from '@tanstack/charts';
import type { ChartValue, MarkResolvedLayoutContext } from '@tanstack/charts';
import type { AnyMark } from './context.ts';

/** A TanStack area function as the card calls it (YAML options). */
export type AreaFunction = (rows: readonly unknown[], options: Record<string, unknown>) => AnyMark;

/** The area of `name` over `rows`, filling to the bottom of its axis (see the top of this file). */
export function baselineArea(name: 'areaY' | 'areaX', area: AreaFunction, rows: readonly unknown[], options: Record<string, unknown>): AnyMark {
  const axis = name === 'areaY' ? 'y' : 'x';
  const start = `${axis}1`;
  const scaleId = String(options[`${axis}Scale`] ?? axis);
  // With a baseline of NaN, the area's channels hold its values alone: no zero, and no zero in the domain.
  const probe = area(rows, { ...options, [start]: Number.NaN });
  return tc.createMark((context) => {
    const { render: _draws, ...initialized } = probe.initialize(context);
    // The layout may run several times (margins converging): one area per baseline.
    const filled = new Map<number, ReturnType<AnyMark['initialize']>>();
    return {
      ...initialized,
      resolveLayout(layout: MarkResolvedLayoutContext) {
        const from = baseline(layout.scales[scaleId]?.domain);
        let mark = filled.get(from);
        if (!mark) {
          mark = area(rows, { ...options, [start]: from }).initialize(context);
          filled.set(from, mark);
        }
        return { render: mark.render, ...(mark.states ? { states: mark.states } : {}) };
      },
    };
  }, probe.motion, probe.renderer);
}

/** Where an area fills from: 0 when the domain holds it, else the lower end of the domain. */
export function baseline(domain: readonly ChartValue[] | undefined): number {
  const [a, b] = domain ?? [];
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const lo = Math.min(a, b);
  return lo <= 0 && Math.max(a, b) >= 0 ? 0 : lo;
}
