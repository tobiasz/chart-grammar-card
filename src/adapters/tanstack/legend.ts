// `legend.toggle`: the categorical legend (`color.legend`) as a row of buttons, one per series, that hide and show it.
// A TanStack color legend whose host control draws the buttons (as TanStack's interactiveColorLegend does): compact
// rows that fit a card, the card's theme (styles.ts), each line's dash in its swatch. Hiding is the card's own: the
// rows of a hidden series are left out of the build (marks.ts), while the color domain keeps every series in its
// slot, so the colors do not move; TanStack's own legend filter does not reach series of the automatic `z`.
//
// The host control contract (create({container, surface, setStateFocus}) → update / contains / destroy) is the one
// TanStack's interactive legend implements; `setStateFocus` with source `legend` drives highlight.ts while an item is
// hovered or focused. Elements come from the container's document, so this module uses no browser globals.

import type { ChartBounds, ChartColorLegend, ChartColorLegendContext, ChartFocusState, ChartKey, ChartPoint, ChartScene } from '@tanstack/charts';
import type { LineStroke } from './color.ts';

/** What a legend's `control` returns (TanStack exports the type from no entry). */
type ChartHostControl = ReturnType<NonNullable<ChartColorLegend['control']>>;

/** Height of a legend button, the gap between buttons and the padding above and below the rows, in px. */
export const LEGEND_ROW = 28;
const GAP = 4;
const PADDING = 4;
/** Height of the legend's label (`color.legend.label`) above the buttons. */
const LABEL_HEIGHT = 16;
/** A button is at least this wide; else as wide as the longest name needs (estimated: 6.6 px per character). */
const MIN_ITEM_WIDTH = 72;
const CHAR_WIDTH = 6.6;
const ITEM_CHROME = 38;
/** Line swatches, as in the static legend: wide enough for a "4 4" dash to show twice. */
const SWATCH_WIDTH = 18;
const SWATCH_HEIGHT = 10;
const SVG = 'http://www.w3.org/2000/svg';

export interface ToggleLegendOptions {
  /** The legend drawn without a DOM host (an SVG export): TanStack's static legend. */
  fallback: ChartColorLegend;
  /** Hidden series, by their value as text. */
  hidden: ReadonlySet<string>;
  /** `color.legend.label`, above the buttons. */
  label?: string | undefined;
  /** A value's name (`color.legend.format`). */
  format: (value: unknown) => string;
  /** The stroke of every line's series (color.ts legendStrokes): its swatch is a line in that dash. */
  strokes: ReadonlyMap<string, LineStroke>;
  /** A hovered or focused button highlights its series (`highlight: series`). */
  hover: boolean;
  /** The group's accessible name, and what is announced when every series is hidden. */
  texts: { legend: string; noSeries: string };
  /** Above the chart (default, as TanStack's legends) or below it. */
  placement?: 'top' | 'bottom' | undefined;
  onToggle: (value: ChartKey, visible: boolean) => void;
}

/** A legend button. */
export interface LegendItem {
  key: string;
  value: ChartKey;
  label: string;
  color: string;
  visible: boolean;
  stroke: LineStroke | undefined;
}

/** The control the host mounts over the legend's place. */
export interface LegendControl extends ChartHostControl {
  readonly kind: 'card-legend';
  readonly bounds: ChartBounds;
  readonly columns: number;
  readonly label: string | undefined;
  readonly items: readonly LegendItem[];
  readonly hover: boolean;
  readonly texts: ToggleLegendOptions['texts'];
  toggle(value: ChartKey): void;
}

/** Columns and rows of `labels` over `width`: equal columns as wide as the longest name needs. */
export function legendLayout(labels: readonly string[], width: number): { columns: number; rows: number } {
  const widest = Math.max(MIN_ITEM_WIDTH, ...labels.map((l) => Math.ceil(l.length * CHAR_WIDTH) + ITEM_CHROME));
  const n = Math.max(1, labels.length);
  const columns = Math.max(1, Math.min(n, Math.floor((width + GAP) / (widest + GAP))));
  return { columns, rows: Math.ceil(n / columns) };
}

/** The legend's height: its rows of buttons and its label (a grid row of its own). */
export function legendHeight(rows: number, label: boolean): number {
  return PADDING * 2 + rows * LEGEND_ROW + Math.max(0, rows - 1) * GAP + (label ? LABEL_HEIGHT + GAP : 0);
}

const valueText = (v: unknown): string => String(v);

function legendItems(o: ToggleLegendOptions, c: ChartColorLegendContext): LegendItem[] {
  return c.colors.domain.map((value) => {
    const key = valueText(value);
    return { key, value, label: o.format(value), color: c.colors.map(value), visible: !o.hidden.has(key), stroke: o.strokes.get(key) };
  });
}

/** The color legend of `legend.toggle`. */
export function toggleLegend(o: ToggleLegendOptions): ChartColorLegend {
  const layout = (c: ChartColorLegendContext): { columns: number; rows: number } =>
    legendLayout(c.colors.domain.map((v) => o.format(v)), c.chart.width);
  return {
    placement: o.placement ?? 'top',
    height: (_count, c) => legendHeight(layout(c).rows, Boolean(o.label)),
    render: (c) => o.fallback.render(c),
    control(c): LegendControl {
      return {
        kind: 'card-legend',
        key: 'card-legend',
        extension: LEGEND_CONTROL,
        fallbackNodeKey: 'legend',
        bounds: c.bounds,
        columns: layout(c).columns,
        label: o.label,
        items: legendItems(o, c),
        hover: o.hover,
        texts: o.texts,
        toggle(value) {
          o.onToggle(value, o.hidden.has(valueText(value)));
        },
      };
    },
  };
}

// --- The host control: buttons in the chart's container ----------------------------------------------------------

/** The parts of the DOM the control uses: what TanStack's host hands its controls. */
interface ControlHost {
  container: HTMLElement;
  surface?: { element?: unknown } | undefined;
  setStateFocus?: ((focus: ChartFocusState | null) => void) | undefined;
}

interface Button {
  element: HTMLButtonElement;
  swatch: HTMLElement;
  label: HTMLElement;
  /** The swatch drawn, so an update redraws it only when it changed. */
  drawn: string;
}

const isLegendControl = (c: unknown): c is LegendControl => typeof c === 'object' && c !== null && (c as { kind?: unknown }).kind === 'card-legend';

// The swatch: a short line in the series' dash and width for a line, else a rounded square; `hidden` hollow.
function drawSwatch(doc: Document, swatch: HTMLElement, item: LegendItem): void {
  swatch.replaceChildren();
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('width', String(SWATCH_WIDTH));
  svg.setAttribute('height', String(SWATCH_HEIGHT));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const stroke = item.stroke;
  if (stroke) {
    const line = doc.createElementNS(SVG, 'line');
    line.setAttribute('x1', '1');
    line.setAttribute('x2', String(SWATCH_WIDTH - 1));
    line.setAttribute('y1', String(SWATCH_HEIGHT / 2));
    line.setAttribute('y2', String(SWATCH_HEIGHT / 2));
    // As style: TanStack's colors are `var(--ts-chart-1, #2563eb)`, which a presentation attribute does not take.
    line.setAttribute('style', `stroke: ${item.color}; stroke-width: ${Math.min(3, stroke.width ?? 2)}px${stroke.dash ? `; stroke-dasharray: ${stroke.dash}` : ''}`);
    svg.append(line);
  } else {
    const box = doc.createElementNS(SVG, 'rect');
    box.setAttribute('x', String(SWATCH_WIDTH / 2 - 4.5));
    box.setAttribute('y', '0.5');
    box.setAttribute('width', '9');
    box.setAttribute('height', '9');
    box.setAttribute('rx', '2');
    box.setAttribute('style', `fill: ${item.visible ? item.color : 'none'}; stroke: ${item.color}; stroke-width: 1.5px`);
    svg.append(box);
  }
  swatch.append(svg);
}

// The chart's SVG, where the host has one (its getter throws while there is none: SSR-like hosts).
function surfaceElement(surface: ControlHost['surface']): HTMLElement | undefined {
  try {
    const element = surface?.element;
    return element && typeof element === 'object' ? (element as HTMLElement) : undefined;
  } catch {
    return undefined;
  }
}

function createLegendControl({ container, surface, setStateFocus }: ControlHost) {
  const doc = container.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'series-legend';
  root.setAttribute('role', 'group');
  Object.assign(root.style, { position: 'absolute', boxSizing: 'border-box', display: 'grid', alignItems: 'center' });
  const heading = doc.createElement('div');
  heading.className = 'series-legend-label';
  heading.setAttribute('aria-hidden', 'true');
  const status = doc.createElement('span');
  status.className = 'series-legend-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  root.append(heading, status);
  const buttons = new Map<string, Button>();
  let control: LegendControl | null = null;
  let scene: ChartScene | null = null;
  let hovered: ChartKey | null = null;
  let focused: ChartKey | null = null;
  let painted: ChartKey | null = null;

  // The series under the pointer (else the focused button's) emphasized: TanStack paints the dim states with it.
  const paint = (force = false): void => {
    const value = hovered ?? focused;
    if (!force && Object.is(value, painted)) return;
    painted = value;
    if (!setStateFocus) return;
    const group = value === null ? [] : (scene?.points ?? []).filter((p: ChartPoint) => Object.is(p.group, value));
    const primary = group[0];
    setStateFocus(primary ? { primary, group, source: 'legend', pinned: false } : null);
  };
  const button = (key: string): Button => {
    const known = buttons.get(key);
    if (known) return known;
    const element = doc.createElement('button');
    element.type = 'button';
    element.className = 'series-toggle';
    const swatch = doc.createElement('span');
    swatch.className = 'series-swatch';
    const label = doc.createElement('span');
    label.className = 'series-name';
    element.append(swatch, label);
    const made: Button = { element, swatch, label, drawn: '' };
    buttons.set(key, made);
    return made;
  };

  return {
    update(next: unknown, nextScene: ChartScene): void {
      if (!isLegendControl(next)) throw new TypeError('Expected the card legend control');
      control = next;
      scene = nextScene;
      // The container's padding puts the chart's SVG off its corner: the bounds are in the SVG's coordinates.
      const svg = surfaceElement(surface);
      const { bounds } = next;
      Object.assign(root.style, {
        left: `${(svg?.offsetLeft ?? 0) + bounds.x}px`,
        top: `${(svg?.offsetTop ?? 0) + bounds.y}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        gridTemplateColumns: `repeat(${next.columns}, minmax(0, 1fr))`,
        // The label's row, then the rows of buttons.
        gridTemplateRows: next.label ? `${LABEL_HEIGHT}px` : 'none',
        gridAutoRows: `${LEGEND_ROW}px`,
        gap: `${GAP}px`,
        padding: `${PADDING}px 0`,
      });
      root.setAttribute('aria-label', next.texts.legend);
      heading.textContent = next.label ?? '';
      heading.hidden = !next.label;
      heading.style.gridColumn = '1 / -1';
      const keep = new Set<string>();
      for (const item of next.items) {
        keep.add(item.key);
        const b = button(item.key);
        b.element.dataset['series'] = item.key;
        b.element.setAttribute('aria-pressed', String(item.visible));
        b.element.title = item.label;
        b.label.textContent = item.label;
        const look = `${item.color}|${item.visible}|${item.stroke?.dash ?? ''}|${item.stroke?.width ?? ''}|${Boolean(item.stroke)}`;
        if (look !== b.drawn) {
          drawSwatch(doc, b.swatch, item);
          b.drawn = look;
        }
        b.element.onclick = () => control?.toggle(item.value);
        const emphasize = next.hover && item.visible;
        b.element.onpointerenter = emphasize ? () => { hovered = item.value; paint(); } : null;
        b.element.onpointerleave = emphasize ? () => { hovered = null; paint(); } : null;
        b.element.onfocus = emphasize ? () => { focused = item.value; paint(); } : null;
        b.element.onblur = emphasize ? () => { focused = null; paint(); } : null;
      }
      for (const [key, b] of buttons) {
        if (keep.has(key)) continue;
        b.element.remove();
        buttons.delete(key);
      }
      // Buttons in the legend's order, before the status (a focused button stays the same element).
      let at = heading.nextSibling;
      for (const item of next.items) {
        const b = buttons.get(item.key);
        if (!b) continue;
        if (b.element !== at) root.insertBefore(b.element, at);
        at = b.element.nextSibling;
      }
      if (status.nextSibling) root.append(status);
      status.textContent = next.items.length && next.items.every((i) => !i.visible) ? next.texts.noSeries : '';
      const shown = (v: ChartKey | null): boolean => v !== null && next.hover && next.items.some((i) => i.visible && Object.is(i.value, v));
      if (!shown(hovered)) hovered = null;
      if (!shown(focused)) focused = null;
      paint(painted !== null);
      if (root.parentNode !== container) container.append(root);
    },
    contains(target: unknown): boolean {
      return Boolean(target && typeof target === 'object' && root.contains(target as Node));
    },
    destroy(): void {
      hovered = null;
      focused = null;
      paint();
      root.remove();
      buttons.clear();
      control = null;
      scene = null;
    },
  };
}

/** The extension the host creates the control with (one per chart). */
export const LEGEND_CONTROL = { id: 'chart-grammar-legend', create: createLegendControl };
