// `interactions.sync`: cards of one group share a TanStack cursor controller (the page registry, ui/sync.ts). TanStack
// resolves a shared x only to local points with exactly that x; cards over other entities, other resample steps or raw
// history rarely have one. This cursor host resolves it to the point at or before it instead, as the tooltip reads a
// series between its rows (a state holds until it changes), and to nothing outside the card's zoom window.
//
// The host extension must stay the same object for a card's whole life: TanStack's host recreates the cursor session
// (and clears its hover) whenever the binding's `use` changes.

import type { ChartCursorBinding, ChartCursorController, ChartPoint, ChartValue } from '@tanstack/charts';
import { cursorHost } from '@tanstack/charts/cursor';
import type { ChartCursorHostExtension, ChartCursorHostSession } from '@tanstack/charts/cursor/host';
import type { ZoomWindow } from '../../domain/zoom.ts';

const timeOf = (v: unknown): number => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Number.NaN);

/**
 * The point at or before `x` (the latest; among points at that time the one of `group`), or undefined; none for an
 * x that is no time or number (categories match exactly or not at all).
 */
export function pointAtOrBefore<P extends Pick<ChartPoint<unknown, ChartValue, ChartValue>, 'xValue' | 'group'>>(
  points: readonly P[],
  x: unknown,
  group?: unknown,
): P | undefined {
  const t = timeOf(x);
  if (!Number.isFinite(t)) return undefined;
  let best: P | undefined;
  let bestT = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    const pt = timeOf(p.xValue);
    if (!(pt <= t)) continue;
    if (pt > bestT || (pt === bestT && group !== undefined && p.group === group && best?.group !== group)) {
      best = p;
      bestT = pt;
    }
  }
  return best;
}

/**
 * The cursor host of one card: TanStack's, resolving a shared x step-wise; `zoom` is the card's zoom window now, and
 * an x outside it focuses nothing.
 */
export function stepCursorHost(zoom: () => ZoomWindow | null): ChartCursorHostExtension {
  return {
    id: 'cursor',
    __chartExtensionType: 'cursor',
    create<TDatum, TX extends ChartValue, TY extends ChartValue>(controller: ChartCursorController<TX, TY>): ChartCursorHostSession<TDatum, TX, TY> {
      const session = cursorHost.create<TDatum, TX, TY>(controller);
      return {
        ...session,
        resolveFocus(points, binding, state, strategy) {
          const exact = session.resolveFocus(points, binding, state, strategy);
          if (exact.length || state?.anchor !== 'value') return exact;
          const x = timeOf(state.value.x);
          const w = zoom();
          if (w && !(x >= w[0] && x <= w[1])) return [];
          const point = pointAtOrBefore(points, state.value.x, state.group);
          return point ? strategy?.group(points, { point }) ?? [point] : [];
        },
      };
    },
  };
}

/** The binding of a card in a sync group: shared focus by x; a pin (`interactions.pin`) is shared too. */
export function syncBinding(use: ChartCursorHostExtension, controller: ChartCursorController, pin: boolean): ChartCursorBinding {
  return { use, controller, mode: 'focus', match: 'x', pin };
}
