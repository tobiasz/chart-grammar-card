// `highlight: series`: while a point is focused (pointer, touch, keyboard) or a legend item is hovered, the marks of
// the other series dim; nothing changes without focus. Built on TanStack's focus-driven mark `states`: the host
// repaints them when focus changes, the card never rebuilds for a hover.
//
// A series is a mark's TanStack point group: its `z` (the automatic series name, a `label`, or written), or a bar's
// categorical `color`. Marks without one (a heatmap, a histogram, unlabelled bars) are no series: they never dim,
// and focusing them dims nothing. Rules, ticks, bands, crosshairs and frames take no states, so they never dim.
//
// The cost: with states, TanStack repaints the whole chart on every focus change (the mark-state pass, the SVG and
// its reconciliation), so by default large charts do not highlight (DEFAULT_MAX_POINTS). The dim state has no
// transition: a tween makes the SVG host render the focus ring of every point eagerly, several times the cost.

import type { ChartKey, ChartMarkState, ChartMarkStateContext } from '@tanstack/charts';
import type { FocusPreset, HighlightMode } from '../../domain/config.ts';

/** Marks the card builds whose TanStack options take `states`. */
export const STATE_MARKS: readonly string[] = [
  'areaX', 'areaY', 'barX', 'barY', 'cell', 'differenceX', 'differenceY', 'dot', 'lineX', 'lineY', 'rect',
  'ridgelineX', 'ridgelineY', 'text', 'violinX', 'violinY', 'waffleX', 'waffleY',
];
/** Marks whose second boundary has its own `comparisonStates`; their fills take none, so they never dim. */
const COMPARISON_MARKS: readonly string[] = ['differenceX', 'differenceY'];
/** Bars group their points by a categorical `color` when they have no `z`. */
const COLOR_SERIES_MARKS: readonly string[] = ['barX', 'barY'];

/** Marks drawing an element per row: a row costs ELEMENT_WEIGHT points of a line or an area to repaint. */
const ELEMENT_MARKS: readonly string[] = ['barX', 'barY', 'cell', 'dot', 'rect', 'text', 'waffleX', 'waffleY'];
const ELEMENT_WEIGHT = 6;
/**
 * Above this many painted points (paintedPoints) a chart highlights only with an explicit `highlight: series`. At
 * 800 a focus change costs about 8 ms in Chrome with 4× CPU throttling (a wall tablet), 2 ms unthrottled.
 */
export const DEFAULT_MAX_POINTS = 800;

/** Opacity of a dimmed mark, on top of its own fill and stroke opacity. */
export const DIMMED_OPACITY = 0.3;

/** What the dim state of a chart reads when focus changes. */
export interface HighlightPlan {
  /** The series of the interactive marks (point groups). */
  readonly series: ReadonlySet<ChartKey>;
  /** Grouped focus (group-x / group-y): a point per series is focused, the primary one is the pointer's. */
  readonly grouped: boolean;
}

/** A mark as highlighting sees it. */
export interface HighlightMark {
  name: string;
  rows: readonly unknown[];
  /** Its `z` after the card's automatic series names, and its `color` channel. */
  z: ((d: unknown) => unknown) | null;
  color: ((d: unknown) => unknown) | null;
  /** Decorative: dims with the series it carries, but is no series of its own. */
  decorative: boolean;
  /** The dataset it draws, or null for literal rows. */
  dataset: string | null;
}

const isKey = (v: unknown): v is ChartKey => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isFinite(v));

// A mark's series key of a row, as TanStack groups its points: `z`, else a bar's `color`.
function seriesKey(m: Pick<HighlightMark, 'name' | 'z' | 'color'>): ((d: unknown) => unknown) | null {
  if (!STATE_MARKS.includes(m.name)) return null;
  return m.z ?? (COLOR_SERIES_MARKS.includes(m.name) ? m.color : null);
}

/** The series (point groups) of a mark's rows, in first-seen order. */
export function markSeries(m: Pick<HighlightMark, 'name' | 'rows' | 'z' | 'color'>): ChartKey[] {
  const key = seriesKey(m);
  const out = new Set<ChartKey>();
  if (key) {
    for (const d of m.rows) {
      const k = d == null ? undefined : key(d);
      if (isKey(k)) out.add(k);
    }
  }
  return [...out];
}

/** The series of the interactive marks: what focus can pick, and what dims. */
export function chartSeries(marks: readonly HighlightMark[]): Set<ChartKey> {
  const series = new Set<ChartKey>();
  for (const m of marks) if (!m.decorative) for (const k of markSeries(m)) series.add(k);
  return series;
}

/**
 * The most series one facet cell draws: those of the marks over the faceted `dataset`, per cell (`cellOf` a row),
 * with those of the other marks, which every cell draws.
 */
export function seriesPerCell(marks: readonly HighlightMark[], dataset: string, cellOf: (d: unknown) => unknown): number {
  const everywhere = new Set<ChartKey>();
  const cells = new Map<unknown, Set<ChartKey>>();
  for (const m of marks) {
    if (m.decorative) continue;
    if (m.dataset !== dataset) {
      for (const k of markSeries(m)) everywhere.add(k);
      continue;
    }
    const key = seriesKey(m);
    if (!key) continue;
    for (const d of m.rows) {
      const k = d == null ? undefined : key(d);
      if (!isKey(k)) continue;
      const c = cellOf(d);
      const cell = c instanceof Date ? c.getTime() : c;
      const set = cells.get(cell) ?? new Set<ChartKey>();
      set.add(k);
      cells.set(cell, set);
    }
  }
  let most = everywhere.size;
  for (const set of cells.values()) most = Math.max(most, new Set([...set, ...everywhere]).size);
  return most;
}

/**
 * What a focus change repaints, in points of a line or an area: the rows of the marks with the dim state, a row
 * of a mark drawing an element per row (dot, bar, rect, cell, text) counting ELEMENT_WEIGHT, a difference row two
 * (its two lines).
 */
export function paintedPoints(marks: readonly Pick<HighlightMark, 'name' | 'rows'>[]): number {
  let points = 0;
  for (const m of marks) {
    const weight = ELEMENT_MARKS.includes(m.name) ? ELEMENT_WEIGHT : COMPARISON_MARKS.includes(m.name) ? 2 : 1;
    points += m.rows.length * weight;
  }
  return points;
}

/** What decides on highlighting a chart. */
export interface HighlightInput {
  mode: HighlightMode | undefined;
  /** The series of the interactive marks (chartSeries). */
  series: ReadonlySet<ChartKey>;
  /** The most series one plot draws: all of them, or a facet cell's own. */
  plotSeries: number;
  /** What a focus change would repaint (paintedPoints). */
  points: number;
  /** The spec's focus mode. */
  focus: FocusPreset | undefined;
}

/**
 * The chart's plan, or null when nothing dims: `highlight: none`, fewer than two series, and by default fewer than
 * two series in one plot or more than DEFAULT_MAX_POINTS painted points.
 */
export function highlightPlan({ mode, series, plotSeries, points, focus }: HighlightInput): HighlightPlan | null {
  if (mode === 'none' || series.size < 2) return null;
  if (mode === undefined && (plotSeries < 2 || points > DEFAULT_MAX_POINTS)) return null;
  return { series, grouped: focus === 'group-x' || focus === 'group-y' };
}

/**
 * Whether the focus picked a series in this chart: the pointer here (or the tooltip it pinned), the keyboard (not
 * with grouped focus: it moves along x, one point per x, and would pick a series arbitrarily), a hovered legend
 * item. A cursor synced from another card (no pointer here) and programmatic focus pick none.
 */
function picksSeries(plan: HighlightPlan, c: ChartMarkStateContext): boolean {
  switch (c.focus.source) {
    case 'legend':
      return true;
    case 'keyboard':
      return !plan.grouped;
    case 'pointer':
      return c.pointer !== null;
    case 'restored':
      // Focus kept across a rebuild: a pinned tooltip keeps its pointer, keyboard focus has none.
      return !plan.grouped || c.pointer !== null;
    default:
      return false;
  }
}

/**
 * Whether a mark node dims: the focus picked one of the chart's series and the node belongs to another one. A
 * node's points carry its series (decorative marks keep theirs for states).
 */
export function dims(plan: HighlightPlan, c: ChartMarkStateContext): boolean {
  const focused = c.focus.primary.group;
  const own = c.point.group;
  if (focused == null || own == null || !plan.series.has(focused) || !plan.series.has(own)) return false;
  return picksSeries(plan, c) && !c.matches('series');
}

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? [...v] : v == null ? [] : [v]);

/** The mark's TanStack options with the dim state before its own `states` (which still apply, and win). */
export function highlightOptions(name: string, options: Readonly<Record<string, unknown>>, plan: HighlightPlan): Record<string, unknown> {
  const dim: ChartMarkState = { when: (c) => dims(plan, c), style: { opacity: DIMMED_OPACITY } };
  const out: Record<string, unknown> = { ...options, states: [dim, ...listOf(options['states'])] };
  if (COMPARISON_MARKS.includes(name)) out['comparisonStates'] = [dim, ...listOf(options['comparisonStates'])];
  return out;
}
