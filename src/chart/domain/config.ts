// The card's YAML configuration: its types, its vocabulary (mark, curve and scale names) and the checks the card
// makes on it, with the messages users see.
//
// Values come from YAML or the UI editor, so the types describe what the card expects, not what it is guaranteed:
// parseCardConfig checks what setConfig has always checked, and the readers stay defensive where a value of the
// wrong type would otherwise throw. Options the card does not interpret (most mark options, margin, theme, focus)
// go to TanStack Charts unchanged.
//
// The `data:` option is the shared datasets.ts (with its checks), header items are header.ts.

import { checkDatasets, datasetExpressions, type DatasetsConfig } from '../../core/domain/datasets.ts';
import { entitiesReadIn, type Expression } from '../../core/domain/expression.ts';
import type { HeaderItemConfig } from '../../core/domain/header.ts';
import { isRecord } from '../../core/domain/objects.ts';
import type { Duration, SpanConfig } from '../../core/domain/time.ts';

// --- Marks -------------------------------------------------------------------------------------------------------

/** Marks available from YAML: TanStack Charts functions taking (rows, options). */
export const MARK_NAMES = [
  'areaX', 'areaY', 'arrow', 'bandX', 'bandY', 'barX', 'barY', 'boxX', 'boxY', 'cell', 'differenceX', 'differenceY',
  'dodgeX', 'dodgeY', 'dot', 'hexagon', 'lineX', 'lineY', 'linearRegressionX', 'linearRegressionY', 'link', 'rect',
  'ridgelineX', 'ridgelineY', 'ruleX', 'ruleY', 'text', 'tickX', 'tickY', 'vector', 'violinX', 'violinY', 'waffleX',
  'waffleY',
] as const;
export type MarkName = (typeof MARK_NAMES)[number];

/** Marks without data: TanStack functions taking only options. */
export const DATALESS_MARK_NAMES = ['crosshair', 'frame'] as const;
export type DatalessMarkName = (typeof DATALESS_MARK_NAMES)[number];

export const CURVE_NAMES = [
  'linear', 'smooth', 'monotone', 'monotone-x', 'monotone-y', 'step', 'step-after', 'step-before', 'step-middle',
  'basis', 'natural', 'catmull-rom',
] as const;
export type CurveName = (typeof CURVE_NAMES)[number];

/**
 * A channel: a field of the row ("v"), an expression ("= d.v * 100"), `full` (x / y only) or a constant; a config
 * built by code may also pass an accessor (the card itself sets some while building marks).
 */
export type ChannelConfig = string | number | boolean | null | ((d: unknown, ctx?: unknown) => unknown);

/** Fill opacities of an area gradient: [from, to] or {from, to} (bottom to top); true = [0.45, 0.02]. */
export type GradientConfig = boolean | readonly [number, number] | { from?: number; to?: number };

/** `group` / `stack`, or {group: options} / {stack: options}: TanStack group() / stack(). */
export type LayoutConfig =
  | 'group'
  | 'stack'
  | { group?: Readonly<Record<string, unknown>> }
  | { stack?: Readonly<Record<string, unknown>> };

export interface MarkOptionsConfig {
  // Card additions, removed before the options reach TanStack.
  /** A dataset name, or literal rows. Default: the first dataset. */
  data?: string | readonly unknown[];
  /** Literal rows (thresholds), or an expression over `hass` and `range` computing them. */
  values?: unknown;
  curve?: CurveName;
  gradient?: GradientConfig;
  decorative?: boolean;
  unit?: string;
  /** Tooltip decimals, or decimals per series / label. */
  precision?: number | Readonly<Record<string, number>>;
  label?: string;
  /** A custom tooltip line (expression over `d`, `p`, `hass`), or none. */
  tooltip?: false | Expression;
  // TanStack options the card reads too.
  layout?: LayoutConfig;
  id?: string;
  x?: ChannelConfig;
  y?: ChannelConfig;
  x1?: ChannelConfig;
  x2?: ChannelConfig;
  y1?: ChannelConfig;
  y2?: ChannelConfig;
  z?: ChannelConfig;
  color?: ChannelConfig;
  fill?: string;
  stroke?: string;
  // Everything else goes to the TanStack mark function as written.
  [option: string]: unknown;
}

/** A layer: a one-key object {markName: options}. */
export type MarkEntry = Readonly<Record<string, MarkOptionsConfig | null | undefined>>;

/** The name and options of a layer, or undefined for an empty entry. */
export function markEntry(entry: MarkEntry | null | undefined): [string, MarkOptionsConfig | null | undefined] | undefined {
  return Object.entries(entry || {})[0];
}

// --- Scales, color, facet, tooltip -------------------------------------------------------------------------------

export const SCALE_TYPES = ['time', 'utc', 'linear', 'band', 'point'] as const;
export type ScaleType = (typeof SCALE_TYPES)[number];

/** Tick / legend label: a time pattern ("HH:mm", "d.MM", "ddd"), an expression over `v` ("= …") or {unit, precision}. */
export type FormatConfig = string | { unit?: string; precision?: number };

export interface AxisTicksConfig {
  count?: number;
  spacing?: number;
  values?: readonly unknown[];
  format?: FormatConfig;
  [option: string]: unknown;
}

export interface AxisConfig {
  ticks?: false | AxisTicksConfig;
  /** TanStack tick label options; "= …" values are expressions. */
  tickLabels?: Readonly<Record<string, unknown>>;
  label?: string;
  [option: string]: unknown;
}

/** One end of a linear domain: a number, null (from the data) or an expression over `min` and `max`. */
export type DomainEnd = number | string | Date | null;

export interface ScaleConfig {
  type?: ScaleType;
  domain?: readonly DomainEnd[];
  padding?: number;
  nice?: boolean | number;
  grid?: boolean | Readonly<Record<string, unknown>>;
  /** Tick count. */
  ticks?: number;
  format?: FormatConfig;
  label?: string;
  axis?: false | AxisConfig;
  reverse?: boolean;
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** The axis of a named scale (default y). */
  channel?: 'x' | 'y';
  viewport?: unknown;
}

/** `x`, `y` (null / false: none) and named scales for `xScale` / `yScale`. */
export type ScalesConfig = Readonly<Record<string, ScaleConfig | null | false | undefined>>;

export interface LegendConfig {
  label?: string;
  format?: FormatConfig;
  [option: string]: unknown;
}

export interface ColorConfig {
  /** `continuous` (or `sequential`) interpolates between the range colors; otherwise categories. */
  type?: string;
  range?: readonly string[];
  domain?: readonly (string | number)[];
  /** Decimals of the legend values. */
  precision?: number;
  legend?: boolean | LegendConfig;
}

export interface FacetConfig {
  /** Dataset to split (default: the first). */
  data?: string;
  /** Channel giving each row its cell (default `series`). */
  by?: ChannelConfig;
  columns?: number;
  minWidth?: number;
  gap?: number;
  axes?: 'outer' | 'cell';
  /** false: no cell labels; an expression over `key`: label text. */
  label?: boolean | Expression;
}

export interface TooltipConfig {
  /** Heading: an expression over `x`, `points`, `hass`, `data`, `at`. */
  title?: Expression;
}

/** TanStack's focus presets. */
export type FocusPreset = 'nearest' | 'nearest-x' | 'nearest-y' | 'group-x' | 'group-y';

/** `highlight:` while a point is focused: the other series dim (`series`), or nothing changes (`none`). */
export const HIGHLIGHT_MODES = ['series', 'none'] as const;
export type HighlightMode = (typeof HIGHLIGHT_MODES)[number];

export interface ThemeConfig {
  foreground?: string;
  muted?: string;
  grid?: string;
  background?: string;
  palette?: readonly string[];
}

// --- Accessibility -----------------------------------------------------------------------------------------------

export interface AccessibilityConfig {
  /**
   * The chart's accessible description: `auto` (default) says the window, the series with their units and values in
   * the user's language; a text is used as it is; false gives none.
   */
  description?: string | false;
  /** A button in the card's corner switches between the chart and a table of its values (default true). */
  table?: boolean;
}

/** What the chart's accessible description is: the card's own words, a text from the config, or none. */
export type DescriptionOption = { kind: 'auto' } | { kind: 'text'; text: string } | { kind: 'none' };

/** `accessibility.description`: auto by default (also for `auto` and an empty text). */
export function descriptionOption(config: Pick<CardConfig, 'accessibility'>): DescriptionOption {
  const d = config.accessibility?.description;
  if (d === false) return { kind: 'none' };
  if (typeof d === 'string' && d.trim() !== '' && d !== 'auto') return { kind: 'text', text: d };
  return { kind: 'auto' };
}

/** `accessibility.table`: the table view, on by default. */
export function tableOption(config: Pick<CardConfig, 'accessibility'>): boolean {
  return config.accessibility?.table !== false;
}

// `accessibility:` as written: a mapping of a description (auto, a text or false) and a table switch.
function checkAccessibility(a: unknown): void {
  if (a === undefined || a === null) return;
  if (!isRecord(a)) throw new Error('accessibility: expected a mapping (description, table)');
  const { description, table } = a as AccessibilityConfig;
  if (description !== undefined && description !== false && typeof description !== 'string') {
    throw new Error('accessibility.description: auto, a text or false');
  }
  if (table !== undefined && typeof table !== 'boolean') throw new Error('accessibility.table: true or false');
}

// --- Interactions ------------------------------------------------------------------------------------------------

/** What activating a point does (a click, a second tap on the shown moment, Enter): Home Assistant's more-info. */
export const TAP_ACTIONS = ['more-info', 'none'] as const;
export type TapAction = (typeof TAP_ACTIONS)[number];
/** `interactions.zoom`: none, or zoom and pan along the x axis. */
export const ZOOM_MODES = ['none', 'x'] as const;
export type ZoomMode = (typeof ZOOM_MODES)[number];

export interface InteractionsConfig {
  /** Activating a point of a row with an `entity` opens its more-info dialog (default), or nothing does. */
  tap?: TapAction;
  /** Activating a point pins its tooltip where `tap` opens nothing (default true). */
  pin?: boolean;
  /** `x`: Ctrl/⌘ + wheel or a pinch zooms the x axis, a drag pans, a double click resets (default none). */
  zoom?: ZoomMode;
  /** A mouse drag over the plot selects an x range and zooms to it (implies `zoom: x`). */
  brush?: boolean;
  /** Cards with the same group name on the page share the hovered x (crosshair and tooltip). */
  sync?: string | number;
}

/** `legend:` beside `color.legend`: how the legend behaves. */
export interface CardLegendConfig {
  /** A legend item hides and shows its series (default true for a categorical legend). */
  toggle?: boolean;
}

/** The interactions with their defaults: one meaning per option. */
export interface Interactions {
  tap: TapAction;
  pin: boolean;
  /** Zoom along x (`zoom: x`, or implied by `brush`). */
  zoom: boolean;
  brush: boolean;
  /** The sync group, or null. */
  sync: string | null;
}

const INTERACTION_OPTIONS: readonly string[] = ['tap', 'pin', 'zoom', 'brush', 'sync'];

/** `interactions:` with its defaults (more-info, pinning, no zoom, no brush, no sync); `brush` implies zoom. */
export function interactionOptions(config: Pick<CardConfig, 'interactions'>): Interactions {
  const i: InteractionsConfig = isRecord(config.interactions) ? config.interactions : {};
  const brush = i.brush === true;
  const sync = typeof i.sync === 'string' ? i.sync.trim() : typeof i.sync === 'number' && Number.isFinite(i.sync) ? String(i.sync) : '';
  return {
    tap: i.tap === 'none' ? 'none' : 'more-info',
    pin: i.pin !== false,
    zoom: i.zoom === 'x' || brush,
    brush,
    sync: sync || null,
  };
}

/** True when the card's legend toggles series: a categorical `color.legend`, unless `legend.toggle: false`. */
export function legendToggle(config: Pick<CardConfig, 'color' | 'legend'>): boolean {
  const c = config.color;
  if (!c || !c.legend || c.type === 'continuous' || c.type === 'sequential') return false;
  return config.legend?.toggle !== false;
}

const unknownOptions = (o: Readonly<Record<string, unknown>>, known: readonly string[]): string[] => Object.keys(o).filter((k) => !known.includes(k));

// `interactions:` as written, and the charts zoom cannot work on (small multiples, a JS definition).
function checkInteractions(config: CardConfig): void {
  const i: unknown = config.interactions;
  if (i === undefined || i === null) return;
  const list = INTERACTION_OPTIONS.join(', ');
  if (!isRecord(i)) throw new Error(`interactions: expected a mapping (${list})`);
  const unknown = unknownOptions(i, INTERACTION_OPTIONS);
  if (unknown.length) throw new Error(`interactions: unknown option ${unknown.map(quote).join(', ')} (${list})`);
  const { tap, pin, zoom, brush, sync } = i as InteractionsConfig;
  if (tap !== undefined && !(TAP_ACTIONS as readonly unknown[]).includes(tap)) {
    throw new Error(`interactions.tap: ${TAP_ACTIONS.join(' or ')}, not ${quote(tap)}`);
  }
  if (zoom !== undefined && !(ZOOM_MODES as readonly unknown[]).includes(zoom)) {
    throw new Error(`interactions.zoom: ${ZOOM_MODES.join(' or ')}, not ${quote(zoom)}`);
  }
  if (pin !== undefined && typeof pin !== 'boolean') throw new Error('interactions.pin: true or false');
  if (brush !== undefined && typeof brush !== 'boolean') throw new Error('interactions.brush: true or false');
  const named = (typeof sync === 'string' && sync.trim() !== '') || (typeof sync === 'number' && Number.isFinite(sync));
  if (sync !== undefined && !named) throw new Error('interactions.sync: a group name, e.g. living-room');
  if (interactionOptions(config).zoom) {
    const option = brush === true ? 'brush' : 'zoom';
    if (config.facet) throw new Error(`interactions.${option}: not with facet: (small multiples do not zoom)`);
    if (config.definition) throw new Error(`interactions.${option}: not with definition: (the card does not build its scales)`);
  }
}

// `legend:` as written: a mapping with `toggle`.
function checkLegend(legend: unknown): void {
  if (legend === undefined || legend === null) return;
  if (!isRecord(legend)) throw new Error('legend: expected a mapping (toggle)');
  const unknown = unknownOptions(legend, ['toggle']);
  if (unknown.length) throw new Error(`legend: unknown option ${unknown.map(quote).join(', ')} (toggle; the legend itself is color.legend)`);
  if (legend['toggle'] !== undefined && typeof legend['toggle'] !== 'boolean') throw new Error('legend.toggle: true or false');
}

// --- The card ----------------------------------------------------------------------------------------------------

export interface CardConfig {
  type?: string;
  name?: string;
  icon?: string;
  icon_color?: string;
  span?: SpanConfig;
  /** Alias of a plain `span`. */
  graph_span?: Duration;
  /** Chart height in px (default 180). */
  height?: number;
  /** Data refresh interval; false: only on load and reconnect. */
  refresh?: Duration | false;
  /** false: entity changes do not redraw the chart (history, `state:` and `list:` datasets wait for a refresh). */
  live?: boolean;
  header?: readonly HeaderItemConfig[];
  data?: DatasetsConfig;
  marks?: readonly MarkEntry[];
  scales?: ScalesConfig;
  color?: ColorConfig;
  facet?: FacetConfig;
  tooltip?: false | TooltipConfig;
  /** false: no axes or grid (sparkline). */
  guides?: boolean;
  margin?: number | Readonly<Partial<Record<'top' | 'right' | 'bottom' | 'left', number>>>;
  clip?: boolean;
  theme?: ThemeConfig;
  /** TanStack focus; default group-x with series marks. */
  focus?: FocusPreset;
  /** Series highlighting on focus; default `series` when one plot draws two or more series. `false` = `none`. */
  highlight?: HighlightMode | false;
  /** The JS escape hatch: a function body returning a TanStack spec or definition. */
  definition?: string;
  /** The accessible description and the table view. */
  accessibility?: AccessibilityConfig;
  /** Tap, pin, zoom, brush and sync. */
  interactions?: InteractionsConfig;
  /** How the legend (`color.legend`) behaves. */
  legend?: CardLegendConfig;
}

/**
 * The checks setConfig makes before anything else: a config, with datasets and marks (or a definition), and
 * datasets that make sense on their own (see checkDatasets). Pipeline steps are checked when they run.
 */
export function parseCardConfig(raw: unknown): CardConfig {
  if (!raw) throw new Error('Invalid configuration');
  // The trust boundary: past these checks the config is read as typed, defensively where it matters.
  const config = raw as CardConfig;
  if (!config.data && !config.definition) throw new Error('Missing `data:` (datasets)');
  if (!config.marks && !config.definition) throw new Error('Missing `marks:` (chart layers)');
  checkDatasets(config.data);
  checkAccessibility(config.accessibility);
  highlightMode(config);
  checkInteractions(config);
  checkLegend(config.legend);
  return config;
}

/** The card's `highlight:` (undefined: the default; `false` is `none`); any other value is a config error. */
export function highlightMode(config: CardConfig): HighlightMode | undefined {
  const h: unknown = config.highlight;
  if (h === undefined) return undefined;
  if (h === false) return 'none';
  if (typeof h === 'string' && (HIGHLIGHT_MODES as readonly string[]).includes(h)) return h as HighlightMode;
  throw new Error(`highlight: ${quote(h)} is not ${HIGHLIGHT_MODES.join(' or ')}`);
}

const quote = (v: unknown): string => JSON.stringify(v) ?? String(v);

/**
 * Entities that the config's expressions read by name (`hass.states['input_number.limit']`): dataset `transform`,
 * `filter` and `fields`, and every expression of a mark (`values`, channels). The card redraws when one of them
 * changes; a name built at run time is not found (see statesRead).
 */
export function expressionEntities(config: Pick<CardConfig, 'data' | 'marks'>): string[] {
  return entitiesReadIn([...datasetExpressions(config.data), config.marks]);
}

// --- Checks made while the chart is built (with the data and the registered custom marks) ------------------------

/** A mark name that is neither built in nor registered. */
export function unknownMark(name: string): Error {
  return new Error(`unknown mark "${name}"`);
}

/** A mark's `data:` names no dataset. */
export function noDataset(key: unknown): Error {
  return new Error(`no dataset "${String(key)}" in data:`);
}

/** `curve:` on a mark without a curve option; `marks` are the ones with one. */
export function noCurveOption(name: string, marks: readonly string[]): Error {
  return new Error(`mark "${name}" has no curve option; curve works on ${marks.join(', ')}`);
}

export function isCurveName(name: string): name is CurveName {
  return (CURVE_NAMES as readonly string[]).includes(name);
}

/** A curve name from YAML, checked. */
export function curveName(name: string): CurveName {
  if (!isCurveName(name)) throw new Error(`unknown curve "${name}" (${CURVE_NAMES.join(', ')})`);
  return name;
}

/** A scale type from YAML, checked. */
export function scaleType(type: unknown): ScaleType {
  const known = SCALE_TYPES.find((t) => t === type);
  if (!known) throw new Error(`unknown scale type "${String(type)}" (${SCALE_TYPES.join(', ')})`);
  return known;
}

export function isMarkName(name: string): name is MarkName {
  return (MARK_NAMES as readonly string[]).includes(name);
}

export function isDatalessMarkName(name: string): name is DatalessMarkName {
  return (DATALESS_MARK_NAMES as readonly string[]).includes(name);
}
