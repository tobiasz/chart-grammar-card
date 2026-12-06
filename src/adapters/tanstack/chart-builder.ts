// Card config + rows → the TanStack chart definition: the JS `definition`, small multiples (`facet`) or one chart
// of the configured marks. No DOM here, so it runs in tests.
//
// Mark entries are one-key objects `{markName: options}` passed 1:1 to the TanStack function of that name. A string
// starting with "=" is a JS expression: in channels it receives `d` (the row), in formats `v` (the value).

import * as tc from '@tanstack/charts';
import type { EntityInfo } from '../../application/ports.ts';
import type { CardConfig, FocusPreset } from '../../domain/config.ts';
import { dictionary } from '../../domain/objects.ts';
import type { Datasets } from '../../domain/rows.ts';
import type { ChartWindow } from '../../domain/time.ts';
import type { Formatter } from '../format.ts';
import { textsFor } from '../texts.ts';
import { describeChart, type TableModel, tableModel, windowText } from './accessible.ts';
import { asTanStackOptions, type CardContext, type CardDefinition, type CardTheme } from './context.ts';
import { type DataSeries, dataSeries, pointSeries } from './data-series.ts';
import { definitionChart } from './definition.ts';
import { facetChart } from './facet.ts';
import { DEFAULT_THEME, HELPERS } from './helpers.ts';
import type { HighlightPlan } from './highlight.ts';
import { isMidnight, scaleTime, type TimeTickLabel } from './local-time-scale.ts';
import { scaleLinearLocale } from './scales.ts';
import { buildSpec, type CardSpec } from './spec.ts';
import { type AtLookup, atLookup, type CardTooltip, cardTooltip, type TooltipMarks, type TooltipPoint } from './tooltip.ts';

export type { CardDefinition } from './context.ts';

export interface ChartBuilderInput {
  config: CardConfig;
  /** Rows per dataset (from loadDatasets). */
  data: Datasets;
  range: ChartWindow;
  /** Home Assistant, as expressions and custom marks see it. */
  hass?: unknown;
  /** Units for the tooltip. */
  entities: EntityInfo;
  fmt: Formatter;
  /** TanStack theme tokens (the card reads them from CSS variables). */
  theme?: CardTheme;
  /** name → (rows, options, {tc, helpers, hass}) => mark */
  customMarks?: Readonly<Record<string, unknown>>;
}

// Windows over two days show dates in ticks and tooltip headings.
const LONG_WINDOW = 2 * 864e5;

export class ChartBuilder {
  /** `helpers` of definitions and custom marks: the card's helpers with its local-time scale. */
  readonly helpers: CardContext['helpers'];
  readonly #ctx: CardContext;
  // The marks and focus of the last spec built, for tooltip(), and their series (description, table).
  #marks: TooltipMarks = { descriptions: dictionary(), order: [] };
  #focus: FocusPreset | undefined;
  #series: DataSeries[] | null = null;
  #highlight: HighlightPlan | null = null;

  constructor({ config, data, range, hass, entities, fmt, theme = DEFAULT_THEME, customMarks = {} }: ChartBuilderInput) {
    const longWindow = range.end - range.start > LONG_WINDOW;
    // Time tick labels: times; in long windows the date at midnight ("4.12 12:00 5.12", not "4.12 4.12"); the
    // month ("sty 2026") or the year on ticks that step by months or years.
    const timeTick: TimeTickLabel = (d, unit) => {
      if (unit === 'year') return String(d.getFullYear());
      if (unit === 'month') return fmt.month(d);
      return isMidnight(d) && longWindow ? fmt.day(d) : fmt.time(d);
    };
    this.helpers = { ...HELPERS, scaleTime: scaleTime(timeTick) };
    this.#ctx = {
      config,
      data: data || {},
      range,
      hass: hass || { states: {} },
      entities,
      fmt,
      num: fmt.expression,
      theme: { ...theme, ...(config.theme || {}) },
      helpers: this.helpers,
      scaleLinear: scaleLinearLocale(fmt),
      customMarks: customMarks || {},
      longWindow,
    };
  }

  /** The TanStack definition for the whole card. */
  build(): CardDefinition {
    const { config } = this.#ctx;
    this.#series = null;
    if (config.definition) {
      this.#marks = { descriptions: dictionary(), order: [] };
      this.#highlight = null;
      // Whatever the dashboard's JS returned: TanStack checks it when mounting.
      return asTanStackOptions<CardDefinition>(definitionChart(this.#ctx, config.definition));
    }
    if (config.facet) {
      const { definition, marks, highlight } = facetChart(this.#ctx, config.facet);
      this.#marks = marks;
      this.#focus = undefined;
      this.#highlight = highlight;
      return definition;
    }
    return tc.defineChart(this.spec());
  }

  /** The spec of the configured marks over `data` (default: the card's rows), with the card's tooltip. */
  spec(data: Datasets = this.#ctx.data): CardSpec {
    const { spec, marks, focus, highlight } = buildSpec(this.#ctx, data, false);
    this.#marks = marks;
    this.#focus = focus;
    this.#series = null;
    this.#highlight = highlight;
    return spec;
  }

  /** The series of the last build, as the tooltip names and writes them (none for a `definition`). */
  series(): DataSeries[] {
    this.#series ??= dataSeries(this.#ctx, this.#marks, { fill: this.#focus === 'group-x' });
    return this.#series;
  }

  /**
   * The accessible description of the last build, in the formatter's language: the window, and the series with
   * their lowest, highest and current values. A `definition` has the window only (its marks are known after layout),
   * as has a chart whose series cannot be read.
   */
  description(): string {
    const texts = textsFor(this.#ctx.fmt.language);
    const words = `${windowText(this.#ctx, texts)}.`;
    if (this.#ctx.config.definition) return words;
    try {
      return describeChart(this.#ctx, this.series(), texts);
    } catch {
      // A channel expression that fails outside TanStack (it reads TanStack's context): the chart draws anyway.
      return words;
    }
  }

  /** The table view of the last build; a `definition`'s from the points of its scene. */
  table(points: readonly TooltipPoint[] = []): TableModel {
    const texts = textsFor(this.#ctx.fmt.language);
    const series = this.#ctx.config.definition ? pointSeries(this.#ctx, points, texts.value) : this.series();
    return tableModel(this.#ctx, series, texts);
  }

  /** The card's tooltip over the marks of the last build; `fill` defaults to the grouped focus of that build. */
  tooltip({ fill = this.#focus === 'group-x' }: { fill?: boolean } = {}): CardTooltip {
    return cardTooltip(this.#ctx, this.#marks, { fill });
  }

  /** How the last build highlights series on focus (null: not at all), e.g. for a legend's hover emphasis. */
  get highlight(): HighlightPlan | null {
    return this.#highlight;
  }

  /** `at()` of tooltip titles at time x. */
  at(x: unknown): AtLookup {
    return atLookup(this.#ctx.data, x);
  }
}
