// What every part of a chart build reads: the card config, the rows, the window, formatting and the helpers given
// to expressions and custom marks. Also the two ways YAML text becomes behaviour here: "= …" channels and formats.

import type * as tc from '@tanstack/charts';
import type { ChartCursorBinding, ChartKey, ChartTheme, ChartValue, StaticChartDefinition } from '@tanstack/charts';
import type { LinearScale } from '@tanstack/charts/scales/linear';
import type { EntityInfo } from '../../../core/application/ports.ts';
import type { CardConfig, FormatConfig } from '../../domain/config.ts';
import { compileChartExpression, type ExpressionFormat, isExpression } from '../../../core/domain/expression.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import type { ChartWindow } from '../../../core/domain/time.ts';
import type { ZoomWindow } from '../../domain/zoom.ts';
import type { Formatter } from '../../../core/adapters/format.ts';
import type { Helpers } from './helpers.ts';
import type { TimeScaleFactory } from './local-time-scale.ts';

// The loose boundary of this adapter: TanStack marks are generic over their rows and scale values, and the card
// builds them from YAML at runtime, so every mark the card handles has this erased type.
export type AnyMark = tc.ChartMark<any, any, any, any, any, any, any>;

/**
 * Options written in YAML that go to TanStack as they are (axis presentation, legends, layouts, viewports):
 * TanStack reads them, the card only adds to them. The one place such YAML takes a TanStack option type.
 */
export function asTanStackOptions<T>(options: unknown): T {
  return options as T;
}

/** A custom mark registered on window.chartGrammarCard.marks: (rows, options, {tc, helpers, hass}) → mark. */
export type CustomMark = (
  rows: readonly unknown[],
  options: Record<string, unknown>,
  context: { tc: typeof tc; helpers: Helpers; hass: unknown },
) => AnyMark;

/** What mountChart gets: a static TanStack definition with the DOM tooltip (a JS `definition` may return anything). */
export type CardDefinition = StaticChartDefinition<unknown, ChartValue, ChartValue, 'dom'>;

/** The theme the card builds with (a facet cell may not set a focus ring, so the card never does). */
export type CardTheme = Omit<ChartTheme, 'focusRing'>;

/**
 * What the card on screen adds to a build: the state of its interactions (zoom, hidden series) and its sync cursor.
 * Without a card (tests, examples), everything is as configured.
 */
export interface ChartView {
  /** The zoom window of the x axis, null for the whole window; undefined: `scales.x.viewport` as written. */
  readonly zoom?: ZoomWindow | null;
  /** Series hidden from the legend, by their legend value as text. */
  readonly hidden?: ReadonlySet<string>;
  /** A legend item was pressed: its series is to be shown (`visible`) or hidden. */
  readonly onLegendToggle?: (value: ChartKey, visible: boolean) => void;
  /** The cursor of the card's sync group (`interactions.sync`). */
  readonly cursor?: ChartCursorBinding | null;
}

export interface CardContext {
  readonly config: CardConfig;
  /** The card's rows per dataset (a facet cell builds its marks from its own copy). */
  readonly data: Datasets;
  readonly range: ChartWindow;
  /** Home Assistant, as expressions and custom marks see it. */
  readonly hass: unknown;
  readonly entities: EntityInfo;
  readonly fmt: Formatter;
  /** `fmt` in expressions: fmt(v, decimals), fmt.date(d, pattern), fmt.time(d), fmt.day(d), fmt.month(d). */
  readonly num: ExpressionFormat;
  readonly theme: CardTheme;
  /** helpers.scaleTime is the card's local-time scale, with its tick labels. */
  readonly helpers: Helpers & { scaleTime: TimeScaleFactory };
  /** Linear scale with tick labels in the user's number format. */
  readonly scaleLinear: () => LinearScale;
  /** Registered custom marks by name (non-functions are ignored). */
  readonly customMarks: Readonly<Record<string, unknown>>;
  /** Windows over two days show dates in ticks and tooltip headings. */
  readonly longWindow: boolean;
  /** The card's interactions on screen. */
  readonly view: ChartView;
}

/** A channel accessor as TanStack calls it, and the card too (without a context). */
export type Accessor = (d: unknown, ctx?: unknown) => unknown;

/** A channel expression → its accessor over the row `d` (and TanStack's `ctx`, `hass`, `fmt`). */
export function expressionChannel(ctx: CardContext, text: string): Accessor {
  const f = compileChartExpression<[d: unknown, ctx: unknown, hass: unknown]>(text, ['d', 'ctx', 'hass']);
  return (d, c) => f(d, c, ctx.hass, ctx.num);
}

/** "= expression" → a channel accessor (see expressionChannel); anything else unchanged. */
export function channel(ctx: CardContext, v: unknown): unknown {
  return isExpression(v) ? expressionChannel(ctx, v) : v;
}

/**
 * Tick / legend format from YAML: "= expression" over `v`, a time pattern ("HH:mm") or {unit, precision}. A pattern
 * formats Dates, and the labels of `dates` (category slots: "Jan 2026") as the date they stand for.
 */
export function formatOf<F>(
  ctx: CardContext,
  v: FormatConfig | null | undefined,
  fallback: F,
  dates: ReadonlyMap<unknown, Date> | null = null,
): ((x: unknown) => string) | F {
  if (v == null) return fallback;
  if (isExpression(v)) {
    const f = compileChartExpression<[v: unknown]>(v, ['v']);
    return (x) => String(f(x, ctx.num));
  }
  if (typeof v === 'string') {
    const pattern = ctx.fmt.pattern(v);
    return dates ? (x) => pattern(dates.get(x) ?? x) : pattern;
  }
  if (typeof v === 'object') return (x) => ctx.fmt.withUnit(ctx.num(x, v.precision ?? 1), v.unit);
  return fallback;
}
