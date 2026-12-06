// What a press on a point does (`interactions.tap`, `interactions.pin`), without the DOM. A mouse click activates the
// point: hover has shown its tooltip already. A finger (or a pen) has no hover: its first tap shows the tooltip, and a
// second tap on the moment shown activates it. Enter and Space activate the focused point. Activating opens the
// more-info dialog of the point's entity (tap: more-info, when the row has one and Home Assistant knows it), else
// pins the tooltip or lets it go (pin: true), else does nothing.

import type { Interactions } from '../domain/config.ts';
import type { PointerKind } from './gestures.ts';

export type PressIntent = 'inspect' | 'activate';

export type Activation = { kind: 'more-info'; entity: string } | { kind: 'pin' } | { kind: 'none' };

const momentOf = (v: unknown): unknown => (v instanceof Date ? v.getTime() : v);

/** The same moment: x values alike (dates by time). */
export function sameMoment(a: unknown, b: unknown): boolean {
  return a != null && b != null && momentOf(a) === momentOf(b);
}

/** A press at x `pressed` while the tooltip showed x `shown` (null: none): inspect it, or activate it. */
export function pressIntent(kind: PointerKind, pressed: unknown, shown: unknown): PressIntent {
  return kind === 'mouse' || sameMoment(pressed, shown) ? 'activate' : 'inspect';
}

/** What activating a point of `entity` (null: its row has none) does; `known` tells an entity Home Assistant has. */
export function activationOf(entity: string | null, known: (entity: string) => boolean, interactions: Interactions): Activation {
  if (interactions.tap === 'more-info' && entity && known(entity)) return { kind: 'more-info', entity };
  return interactions.pin ? { kind: 'pin' } : { kind: 'none' };
}
