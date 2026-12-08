// Header states above the chart: live values of entities, each with its unit and name. Items are compiled once per
// config, their nodes made once; a hass update only sets text, and only when an item's state object changed.

import type { Hass, HassEntity } from '../adapters/home-assistant.ts';
import { createFormatter, type Formatter } from '../adapters/format.ts';
import { type HeaderItemConfig, headerItemProblem } from '../domain/header.ts';
import { compileHeaderTransform } from '../domain/expression.ts';
import { ownValue } from '../domain/objects.ts';
import { errorText } from './error-text.ts';

/** A header item with its `transform` compiled; a broken item carries its problem instead. */
interface HeaderItem {
  config: HeaderItemConfig;
  problem: string | null;
  transform: ((v: number, hass: unknown) => unknown) | null;
}

function compileItem(raw: unknown): HeaderItem {
  const config: HeaderItemConfig = raw && typeof raw === 'object' ? { ...raw } : {};
  const item: HeaderItem = { config, problem: headerItemProblem(config), transform: null };
  if (config.transform != null) {
    try {
      item.transform = compileHeaderTransform(config.transform);
    } catch (e) {
      item.problem = errorText(e);
    }
  }
  return item;
}

interface ItemNodes {
  item: HTMLElement;
  value: HTMLElement;
  unit: HTMLElement;
  label: HTMLElement;
}

export class Header {
  readonly #items: HeaderItem[];
  readonly #nodes: ItemNodes[];
  // What the header last showed: states and locale are replaced, never changed, by Home Assistant.
  #seen: { locale: unknown; states: (HassEntity | undefined)[] } | null = null;

  /** The items of `header:` with their nodes in `box` (hidden without items). */
  constructor(items: unknown, box: HTMLElement) {
    this.#items = (Array.isArray(items) ? items : []).map(compileItem);
    this.#nodes = this.#items.map(() => {
      const item = document.createElement('div');
      item.className = 'state';
      const value = document.createElement('b');
      const unit = document.createElement('i');
      const label = document.createElement('span');
      item.append(value, unit, label);
      box.append(item);
      return { item, value, unit, label };
    });
    box.style.display = this.#items.length ? '' : 'none';
  }

  /**
   * Shows the states of `hass`; nothing happens unless a header entity's state object (or the locale) changed.
   * A transform reading other entities through `hass` updates with its own entity.
   */
  render(hass: Hass | null): void {
    if (!hass || !this.#items.length) return;
    const states = this.#items.map((h) => (h.config.entity ? ownValue(hass.states, h.config.entity) : undefined));
    const seen = this.#seen;
    if (seen && seen.locale === hass.locale && states.every((st, k) => st === seen.states[k])) return;
    this.#seen = { locale: hass.locale, states };
    const fmt = createFormatter(hass.locale);
    this.#items.forEach((h, k) => {
      const nodes = this.#nodes[k];
      if (nodes) showItem(nodes, h, states[k], hass, fmt);
    });
  }
}

function showItem(nodes: ItemNodes, h: HeaderItem, st: HassEntity | undefined, hass: Hass, fmt: Formatter): void {
  const { config } = h;
  let v: unknown = Number.NaN;
  let problem = h.problem;
  if (!problem && st) {
    try {
      const parsed = parseFloat(String(config.attribute ? ownValue(st.attributes, config.attribute) : st.state));
      v = h.transform && Number.isFinite(parsed) ? h.transform(parsed, hass) : parsed;
    } catch (e) {
      problem = `transform: ${errorText(e)}`;
    }
  }
  nodes.value.textContent = fmt.number(v, config.precision ?? 1);
  const unit = config.unit ?? (config.attribute ? undefined : unitOf(st)) ?? '';
  nodes.unit.textContent = unit;
  // No gap where Home Assistant writes no space: "21°", "45%".
  nodes.unit.className = unit && !fmt.unitSpace(unit) ? 'tight' : '';
  const name = config.name || friendlyName(st) || config.entity || '';
  nodes.label.textContent = problem ? [name, problem].filter(Boolean).join(': ') : name;
  nodes.item.className = problem ? 'state failed' : 'state';
}

function unitOf(st: HassEntity | undefined): string | undefined {
  const unit = ownValue(st?.attributes, 'unit_of_measurement');
  return unit == null ? undefined : String(unit);
}

function friendlyName(st: HassEntity | undefined): string | undefined {
  const name = ownValue(st?.attributes, 'friendly_name');
  return name ? String(name) : undefined;
}
