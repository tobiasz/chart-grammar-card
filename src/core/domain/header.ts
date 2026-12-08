// Header items: entity values in a card's header, next to its name.

import type { Expression } from './expression.ts';

/** One header item: an entity's state or attribute, with its name, unit and precision. */
export interface HeaderItemConfig {
  entity?: string;
  attribute?: string;
  name?: string;
  unit?: string;
  precision?: number;
  /** An expression over the value `v` and `hass`. */
  transform?: Expression;
}

/** The problem with a header item, shown in the item instead of its value; null when there is none. */
export function headerItemProblem(item: HeaderItemConfig): string | null {
  return item.entity ? null : 'header item needs `entity:`';
}
