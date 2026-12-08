// `marks:` → TanStack marks. Each entry {markName: options} goes 1:1 to the TanStack function of that name, after
// the card's own options are applied and removed: rows (`data`, `values`), `curve`, `gradient`, full width / height,
// automatic series names, `decorative`. "= …" options become channel accessors. A single-series area fills to the
// bottom of its axis (area-baseline.ts). Every layer is prepared before any is built: whether the marks highlight
// (highlight.ts) depends on the series of all of them.

import * as tc from '@tanstack/charts';
import type { AreaXCurve, ChartCurve, ChartGradient, ChartKey, GroupOptions, StackOptions } from '@tanstack/charts';
import { d3AreaXCurve } from '@tanstack/charts/d3/area-x';
import { d3Curve } from '@tanstack/charts/d3/shape';
import { decorative } from '@tanstack/charts/mark/decorative';
import {
  curveBasis, curveCatmullRom, type CurveFactory, curveMonotoneX, curveMonotoneY, curveNatural, curveStep, curveStepAfter,
  curveStepBefore,
} from 'd3-shape';
import {
  type CurveName, curveName, type FocusPreset, type GradientConfig, highlightMode, isDatalessMarkName, isMarkName,
  type LayoutConfig, markEntry, type MarkOptionsConfig, noCurveOption, unknownMark,
} from '../../domain/config.ts';
import { dictionary, ownValue } from '../../../core/domain/objects.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import { type AreaFunction, baselineArea } from './area-baseline.ts';
import { type AnyMark, type CardContext, channel, type CustomMark } from './context.ts';
import {
  chartSeries, type HighlightMark, type HighlightPlan, highlightOptions, highlightPlan, paintedPoints, STATE_MARKS,
} from './highlight.ts';
import { datasetMeta, type DatasetMeta, emptyMeta, markDatasetKey, markRows, rowAccessor } from './mark-data.ts';
import { distinctSeries, SERIES_MARKS, type SeriesNamer, seriesNamers } from './series.ts';

const CURVES: Readonly<Record<CurveName, CurveFactory | undefined>> = {
  linear: undefined, smooth: curveMonotoneX, monotone: curveMonotoneX, 'monotone-x': curveMonotoneX,
  'monotone-y': curveMonotoneY, step: curveStepAfter, 'step-after': curveStepAfter, 'step-before': curveStepBefore,
  'step-middle': curveStep, basis: curveBasis, natural: curveNatural, 'catmull-rom': curveCatmullRom,
};

// Marks whose TanStack options take a curve, and the adapter their curve type needs (see the mark .d.ts files).
type MarkCurve = ChartCurve | AreaXCurve;
const CURVE_MARKS: Readonly<Record<string, (curve: CurveFactory) => MarkCurve>> = dictionary<(curve: CurveFactory) => MarkCurve>({
  lineY: d3Curve, lineX: d3Curve, areaY: d3Curve, link: d3Curve, ridgelineY: d3Curve, ridgelineX: d3Curve,
  violinX: d3Curve, areaX: d3AreaXCurve, violinY: d3AreaXCurve,
});

/** Marks that never join the color scale through `label`. */
const NO_LABEL_COLOR: readonly string[] = ['ruleX', 'ruleY', 'tickX', 'tickY', 'text', 'frame'];
/** Card options TanStack does not know: removed before the mark is created. */
const CARD_OPTIONS: readonly string[] = ['data', 'values', 'curve', 'gradient', 'decorative', 'unit', 'precision', 'label', 'tooltip'];

/** What the tooltip knows about a mark the card built. */
export interface MarkDescription {
  name: string;
  /** The options as written in YAML. */
  o: MarkOptionsConfig;
  meta: DatasetMeta;
  label: MarkOptionsConfig['label'];
  unit: MarkOptionsConfig['unit'];
  precision: MarkOptionsConfig['precision'];
  /** The mark's `tooltip:` option. */
  tip: MarkOptionsConfig['tooltip'];
  /** The automatic series name, for series marks without `z`. */
  seriesName: SeriesNamer | null;
  /** Its rows have more than one `series`. */
  several: boolean;
  /** The rows it draws: without those of series hidden from the legend. */
  rows: readonly unknown[];
  /** Every row, hidden series too. */
  allRows: readonly unknown[];
  x: ((d: unknown) => unknown) | null;
  y: ((d: unknown) => unknown) | null;
  z: ((d: unknown) => unknown) | null;
}

export interface Layers {
  marks: AnyMark[];
  gradients: ChartGradient[];
  /** Marks spanning the full width / height use a hidden 0–1 scale on that axis. */
  full: { x: boolean; y: boolean };
  descriptions: Record<string, MarkDescription>;
  /** Mark ids in config order: the order of tooltip lines. */
  order: string[];
  /** How the marks highlight their series on focus, or null. */
  highlight: HighlightPlan | null;
  /** The values of the color scale over every row (hidden series too), in TanStack's order: marks, then rows. */
  colorValues: ChartKey[];
}

/** How the layers decide on highlighting. */
export interface LayerOptions {
  /** The spec's focus mode. */
  focus?: FocusPreset | undefined;
  /** The plan of the whole chart, when already decided (facet cells). */
  highlight?: HighlightPlan | null | undefined;
  /** The most series one plot draws (default: all of them); a facet counts per cell. */
  plotSeries?: ((marks: readonly HighlightMark[]) => number) | undefined;
}

// The loose boundary of the YAML dispatch: options from YAML go to a TanStack function picked by name, so the
// call cannot use that function's own option types (TanStack checks what it reads).
type YamlMarkFunction = (rows: readonly unknown[], options: Record<string, unknown>) => AnyMark;
type DatalessMarkFunction = (options: Record<string, unknown>) => AnyMark;
const tanstack: Readonly<Record<string, unknown>> = tc;

/** One layer being built: the entry's name, its YAML options and its position in `marks:`. */
interface Entry {
  name: string;
  raw: MarkOptionsConfig;
  index: number;
}

/** The marks of the config over `data`, with what the tooltip needs to describe them. */
export function buildLayers(ctx: CardContext, data: Datasets, { focus, highlight, plotSeries }: LayerOptions = {}): Layers {
  const entries = ctx.config.marks || [];
  const layers: Layers = {
    marks: [], gradients: [], full: { x: false, y: false }, descriptions: dictionary(), order: [], highlight: null,
    colorValues: [],
  };
  const autoName = seriesNamers(ctx, entries, data);
  const prepared: Prepared[] = [];
  entries.forEach((e, index) => {
    const [name, raw] = markEntry(e) ?? [];
    if (name) prepared.push(prepareMark(ctx, data, layers, autoName, { name, raw: raw || {}, index }));
  });
  layers.colorValues = colorDomain(prepared);
  if (highlight !== undefined) layers.highlight = highlight;
  else {
    const marks = prepared.flatMap((p) => p.series ?? []);
    const series = chartSeries(marks);
    layers.highlight = highlightPlan({
      mode: highlightMode(ctx.config), series, plotSeries: plotSeries ? plotSeries(marks) : series.size,
      points: paintedPoints(marks), focus,
    });
  }
  layers.marks = prepared.map((p) => createMark(ctx, p, layers.highlight));
  return layers;
}

/** A layer with the card's options applied, before its TanStack mark exists. */
interface Prepared {
  name: string;
  o: MarkOptionsConfig;
  /** The options for TanStack. */
  options: Record<string, unknown>;
  /** Its rows; null for a mark without data (crosshair, frame). */
  rows: readonly unknown[] | null;
  custom: CustomMark | undefined;
  /** What highlighting reads; null for marks that never dim. */
  series: HighlightMark | null;
  /** Its value on the color scale (its `color`, else its `z`), and every row: the color domain. */
  colorKey: ((d: unknown) => unknown) | null;
  allRows: readonly unknown[];
}

function prepareMark(ctx: CardContext, data: Datasets, layers: Layers, autoName: (id: string) => SeriesNamer | null, entry: Entry): Prepared {
  const { name, raw, index } = entry;
  const o: MarkOptionsConfig = { ...raw };
  const id = o.id || `m${index}`;
  o.id = id;
  if (isDatalessMarkName(name)) {
    return { name, o, options: markOptions(ctx, o), rows: null, custom: undefined, series: null, colorKey: null, allRows: [] };
  }
  const registered = ownValue(ctx.customMarks, name);
  const custom = typeof registered === 'function' ? (registered as CustomMark) : undefined;
  if (!custom && !isMarkName(name)) throw unknownMark(name);
  const allRows = markRows(ctx, o, data);
  const key = markDatasetKey(ctx, o);
  const meta = key ? datasetMeta(ctx, key) : emptyMeta();

  let full = false;
  for (const axis of ['x', 'y'] as const) {
    if (o[axis] === 'full') {
      spanFull(o, axis, layers.full);
      full = true;
    }
  }
  const curve = o.curve === undefined ? undefined : curveOption(name, o.curve, Boolean(custom));
  const seriesName = applySeries(o, name, autoName(id));
  // The series as the color scale (and its legend) sees it; the rows of hidden series are left out of everything.
  const colorKey = rowAccessor(ctx, o.color !== undefined ? o.color : o.z);
  const hidden = ctx.view.hidden;
  const rows = colorKey && hidden?.size ? allRows.filter((d) => !hidden.has(String(colorKey(d)))) : allRows;
  if (o.gradient && (name === 'areaY' || name === 'areaX')) {
    layers.gradients.push(applyGradient(o, name, o.gradient, id, ctx.theme.palette[index % ctx.theme.palette.length]));
  }
  const desc = describe(ctx, entry, o, { rows, allRows, meta, seriesName });
  layers.descriptions[id] = desc;
  if (!layers.order.includes(id)) layers.order.push(id);
  // Bands across the plot (`full`) and custom marks never dim.
  const series: HighlightMark | null = custom || full || !STATE_MARKS.includes(name)
    ? null
    : { name, rows, z: desc.z, color: rowAccessor(ctx, o.color), decorative: Boolean(o.decorative), dataset: key };
  return { name, o, options: markOptions(ctx, o, curve), rows, custom, series, colorKey, allRows };
}

const isColorKey = (v: unknown): v is ChartKey => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isFinite(v));

// Every value of the marks' color channels in first-seen order (marks in config order, then their rows), as TanStack
// collects the categorical domain; with hidden series too, so a legend keeps them in their place.
function colorDomain(prepared: readonly Prepared[]): ChartKey[] {
  const seen = new Set<ChartKey>();
  for (const p of prepared) {
    if (!p.colorKey || p.custom) continue;
    for (const d of p.allRows) {
      const v = d == null ? undefined : p.colorKey(d);
      if (isColorKey(v)) seen.add(v);
    }
  }
  return [...seen];
}

function createMark(ctx: CardContext, p: Prepared, highlight: HighlightPlan | null): AnyMark {
  const { name, o, rows, custom } = p;
  if (rows === null) return (tanstack[name] as DatalessMarkFunction)(p.options);
  const options = highlight && p.series ? highlightOptions(name, p.options, highlight) : p.options;
  const builtIn = tanstack[name] as YamlMarkFunction;
  let mark: AnyMark;
  if (custom) mark = custom(rows, options, { tc, helpers: ctx.helpers, hass: ctx.hass });
  else if ((name === 'areaY' || name === 'areaX') && fillsToAxis(ctx, name, o, rows)) mark = baselineArea(name, builtIn as AreaFunction, rows, options);
  else mark = builtIn(rows, options);
  // decorative() keeps the dim state: a decorative area dims with the series it carries.
  return o.decorative ? decorative(mark) : mark;
}

// An area without a start (`y1` / `x1`) and without a stack layout whose rows are one series (its `z`, or `color`
// without a `z`, as TanStack groups them): nothing is stacked on it, so it fills to the bottom of its axis.
function fillsToAxis(ctx: CardContext, name: 'areaY' | 'areaX', o: MarkOptionsConfig, rows: readonly unknown[]): boolean {
  const axis = name === 'areaY' ? 'y' : 'x';
  if (o[`${axis}1`] !== undefined || o.layout !== undefined) return false;
  const group = rowAccessor(ctx, o.z !== undefined ? o.z : o.color);
  if (!group) return true;
  const seen = new Set<unknown>();
  for (const r of rows) {
    const g = group(r);
    seen.add(g instanceof Date ? g.getTime() : g);
    if (seen.size > 1) return false;
  }
  return true;
}

// What the tooltip needs: the YAML options, the built channels `o` (after full / series), rows and labels.
function describe(
  ctx: CardContext,
  { name, raw }: Entry,
  o: MarkOptionsConfig,
  { rows, allRows, meta, seriesName }: Pick<MarkDescription, 'rows' | 'allRows' | 'meta' | 'seriesName'>,
): MarkDescription {
  return {
    name, o: raw, meta, label: o.label, unit: o.unit, precision: o.precision, tip: o.tooltip, seriesName,
    several: distinctSeries(allRows).length > 1,
    rows, allRows, x: rowAccessor(ctx, o.x), y: rowAccessor(ctx, o.y), z: o.z === undefined ? null : rowAccessor(ctx, o.z),
  };
}

// `x: full` / `y: full`: a rect or band across the whole plot, on a hidden 0–1 scale.
function spanFull(o: MarkOptionsConfig, axis: 'x' | 'y', full: Layers['full']): void {
  delete o[axis];
  o[`${axis}1`] = () => 0;
  o[`${axis}2`] = () => 1;
  o[`${axis}Scale`] = `_full_${axis}`;
  full[axis] = true;
}

// `curve:` → the TanStack curve of the mark (undefined for linear). Custom marks get the line adapter.
function curveOption(name: string, curve: unknown, custom: boolean): MarkCurve | undefined {
  const adapter = custom ? d3Curve : ownValue(CURVE_MARKS, name);
  if (!adapter) throw noCurveOption(name, Object.keys(CURVE_MARKS));
  // A non-string curve can only come from JS (a config built by code): taken to be a d3 curve factory.
  const factory = typeof curve === 'string' ? CURVES[curveName(curve)] : (curve as CurveFactory);
  return factory ? adapter(factory) : undefined;
}

// Automatic `z` (see series.ts) for series marks without one; for other marks a `label` without a color channel
// puts the mark in the color scale (and legend) under that label. Returns the automatic namer, if any.
function applySeries(o: MarkOptionsConfig, name: string, namer: SeriesNamer | null): SeriesNamer | null {
  if (SERIES_MARKS.includes(name) && o.z === undefined) {
    if (namer) o.z = namer;
    return namer;
  }
  if (o.label !== undefined && o.z === undefined && o.color === undefined && !NO_LABEL_COLOR.includes(name)) {
    const label = o.label;
    o.z = () => label;
  }
  return null;
}

// `gradient:` on an area: a gradient in its fill (or stroke, or palette) color, fading towards the baseline.
function applyGradient(
  o: MarkOptionsConfig,
  name: 'areaY' | 'areaX',
  g: GradientConfig,
  id: string,
  paletteColor: string | undefined,
): ChartGradient {
  const [from, to] = gradientOpacities(g);
  // As text: an empty palette has no color, and TanStack writes the stop color as an attribute.
  const color = String((typeof o.fill === 'string' && !o.fill.startsWith('url(') && o.fill) || o.stroke || paletteColor);
  const gid = `g_${id}`;
  const stops = [{ offset: 0, color, opacity: to }, { offset: 1, color, opacity: from }];
  o.fill = `url(#${gid})`;
  o.fillOpacity = 1;
  return name === 'areaY' ? { id: gid, y1: 1, y2: 0, stops } : { id: gid, x1: 0, x2: 1, stops };
}

const isList = (v: unknown): v is readonly unknown[] => Array.isArray(v);

// [from, to]: a pair, {from, to}, or the defaults (true).
function gradientOpacities(g: GradientConfig): readonly [from: number | undefined, to: number | undefined] {
  if (isList(g)) return [g[0], g[1]];
  if (typeof g === 'object') return [g.from ?? 0.45, g.to ?? 0.02];
  return [0.45, 0.02];
}

// `layout: group` / `{group: {padding: 0.2}}` / `{stack: {…}}` → TanStack group() / stack(); the options as
// written in YAML.
function layout(v: LayoutConfig | undefined): unknown {
  if (v === 'group') return tc.group();
  if (v === 'stack') return tc.stack();
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const [name, options] = Object.entries(v)[0] ?? [];
    if (name === 'group') return tc.group((options || {}) as GroupOptions);
    if (name === 'stack') return tc.stack((options || {}) as StackOptions);
  }
  return v;
}

/** Options for TanStack: without the card's own options, with "=" channels turned into accessors. */
export function markOptions(ctx: CardContext, o: MarkOptionsConfig, curve?: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (CARD_OPTIONS.includes(k)) continue;
    out[k] = k === 'layout' ? layout(v as LayoutConfig | undefined) : channel(ctx, v);
  }
  if (curve) out['curve'] = curve;
  return out;
}
