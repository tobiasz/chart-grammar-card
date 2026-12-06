// `interactions.sync`: the page's sync groups. Cards with the same group name share one TanStack cursor controller
// while their charts are mounted: a card joins when it mounts its chart and leaves when it destroys it (setConfig,
// detach: another view or dashboard), and a group without cards is dropped with its controller, so nothing is kept
// for cards that are gone. Each card resolves the shared x through its own scales (adapters/tanstack/cursor.ts).
//
// A pinned shared cursor survives TanStack's own outside clicks (it pins every card of the group): a press outside
// every card of the group lets it go.

import type { ChartCursorController } from '@tanstack/charts';
import { createChartCursor } from '@tanstack/charts/cursor';

/** A card in a group: its chart area, where a press is no press outside the group. */
export interface SyncMember {
  readonly box: unknown;
}

export interface SyncMembership {
  readonly controller: ChartCursorController;
  /** Leaves the group (once; later calls do nothing). */
  leave(): void;
}

interface Group {
  controller: ChartCursorController;
  members: Set<SyncMember>;
  outside: (event: Event) => void;
}

const groups = new Map<string, Group>();

/** The groups with cards now (tests: nothing is left behind). */
export function syncGroups(): string[] {
  return [...groups.keys()];
}

/** Joins the group `name` (made for its first card) with the chart area `box`. */
export function joinSync(name: string, box: unknown): SyncMembership {
  let group = groups.get(name);
  if (!group) {
    const controller = createChartCursor();
    const members = new Set<SyncMember>();
    const outside = (event: Event): void => {
      if (!controller.getState()?.pinned) return;
      const path = event.composedPath();
      if ([...members].some((m) => path.includes(m.box as EventTarget))) return;
      controller.setState(null);
    };
    group = { controller, members, outside };
    groups.set(name, group);
    document.addEventListener('pointerdown', outside, true);
  }
  const joined = group;
  const member: SyncMember = { box };
  joined.members.add(member);
  let left = false;
  return {
    controller: joined.controller,
    leave() {
      if (left) return;
      left = true;
      joined.members.delete(member);
      if (joined.members.size || groups.get(name) !== joined) return;
      groups.delete(name);
      document.removeEventListener('pointerdown', joined.outside, true);
    },
  };
}
