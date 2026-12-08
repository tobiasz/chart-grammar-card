// @tanstack/charts for the card tests: the real package except mountChart, which records hosts instead of mounting into
// a browser (test/chart/ui/card.test.ts routes the import of @tanstack/charts in src/chart/ui/card.ts here). A recorded
// host puts an <svg> in its container (the chart the card's interactions listen on) and records the controlled focus
// the card sets; with `recorder.scenes` it also lays its definition out as a scene (getScene), as the real host does,
// and resolves a pointer to the point nearest in x (client coordinates are the scene's).

import * as tc from '@tanstack/charts';
import type { ChartPoint, ChartScene, StaticChartDefinition } from '@tanstack/charts';
import { Element } from './dom.ts';

export * from '@tanstack/charts';

/** Test switches: lay definitions out as scenes (off: getScene() is null, as before). */
export const recorder = { scenes: false };

/** A pointer resolved to a point, as TanStack's interaction controller returns it. */
export interface Resolution {
  position: { x: number; y: number };
  point: ChartPoint;
  points: readonly ChartPoint[];
}

export interface RecordedHost {
  container: Element;
  options: unknown;
  updates: number;
  /** update() after destroy(): the real host ignores it, the card should never do it. */
  lateUpdates: number;
  destroyed: boolean;
  /** Every setControlledFocus: its target (a resolution, a point or null) and options. */
  controlled: { target: Resolution | ChartPoint | null; options: { pinned?: boolean; source?: string } }[];
  interaction: {
    clientToScene(x: number, y: number): { x: number; y: number };
    resolvePointer(x: number, y: number): Resolution | null;
    setControlledFocus(target: Resolution | ChartPoint | null, options?: { pinned?: boolean; source?: string }): void;
  };
  update(next: unknown): void;
  getScene(): ChartScene | null;
  destroy(): void;
}

/** Every host mounted so far. */
export const hosts: RecordedHost[] = [];

type HostOptions = { definition: unknown; height?: number; onFocusChange?: (point: ChartPoint | null) => void };

export function mountChart(container: Element, options: unknown): RecordedHost {
  const laidOut: { options?: unknown; scene?: ChartScene } = {};
  const current = (): HostOptions => host.options as HostOptions;
  const host: RecordedHost = {
    container,
    options,
    updates: 0,
    lateUpdates: 0,
    destroyed: false,
    controlled: [],
    interaction: {
      clientToScene: (x, y) => ({ x, y }),
      resolvePointer(x, y) {
        let best: ChartPoint | null = null;
        for (const p of host.getScene()?.points ?? []) if (!best || Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
        return best ? { position: { x, y }, point: best, points: [best] } : null;
      },
      setControlledFocus(target, focusOptions = {}) {
        host.controlled.push({ target, options: focusOptions });
        const point = target && 'position' in target ? target.point : target;
        current().onFocusChange?.(point);
      },
    },
    update(next) {
      if (host.destroyed) host.lateUpdates += 1;
      else {
        host.options = next;
        host.updates += 1;
      }
    },
    getScene() {
      if (!recorder.scenes || host.destroyed) return null;
      if (laidOut.scene && laidOut.options === host.options) return laidOut.scene;
      const o = current();
      laidOut.options = host.options;
      laidOut.scene = tc.createChartScene(o.definition as StaticChartDefinition, { width: 600, height: o.height ?? 180 });
      return laidOut.scene;
    },
    // Like the real host: idempotent, clears the container.
    destroy() {
      if (host.destroyed) return;
      host.destroyed = true;
      container.replaceChildren();
    },
  };
  container.replaceChildren(new Element('svg', 'ts-chart'));
  hosts.push(host);
  return host;
}
