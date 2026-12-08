// Card config + rows → the TanStack chart definition: the JS `definition`, small multiples (`facet`) or one chart
// of the configured marks. No DOM here, so it runs in tests.
//
// Mark entries are one-key objects `{markName: options}` passed 1:1 to the TanStack function of that name. A string
// starting with "=" is a JS expression: in channels it receives `d` (the row), in formats `v` (the value).

import * as tc from '@tanstack/charts';
import type { EntityInfo } from '../../../core/application/ports.ts';
import type { CardConfig, FocusPreset } from '../../domain/config.ts';
import { entitiesOf } from '../../../core/domain/datasets.ts';
import { dictionary, ownValue } from '../../../core/domain/objects.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import type { ChartWindow } from '../../../core/domain/time.ts';
import type { Formatter } from '../../../core/adapters/format.ts';
import { textsFor } from '../texts.ts';
import { describeChart, type TableModel, tableModel, windowText } from './accessible.ts';
import { asTanStackOptions, type CardContext, type CardDefinition, type CardTheme, type ChartView } from './context.ts';
import { type DataSeries, dataSeries, pointSeries } from './data-series.ts';
import { definitionChart } from './definition.ts';
import { facetChart } from './facet.ts';
import { DEFAULT_THEME, HELPERS } from './helpers.ts';
import type { HighlightPlan } from './highlight.ts';
import { isMidnight, scaleTime, type TimeTickLabel } from './local-time-scale.ts';
import { scaleLinearLocale } from './scales.ts';
import { buildSpec, type CardSpec } from './spec.ts';
import { fieldName, fieldValue, markDatasetKey } from './mark-data.ts';
import {
  type AtLookup, atLookup, type CardTooltip, cardTooltip, markDescription, type TooltipMarks, type TooltipPoint,
} from './tooltip.ts';

export type { CardDefinition, ChartView } from './context.ts';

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
  /** The card's interactions on screen (zoom, hidden series, sync cursor); none: as configured. */
  view?: ChartView;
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

  constructor({ config, data, range, hass, entities, fmt, theme = DEFAULT_THEME, customMarks = {}, view = {} }: ChartBuilderInput) {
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
      view,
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
      return this.#synced(asTanStackOptions<CardDefinition>(definitionChart(this.#ctx, config.definition)));
    }
    if (config.facet) {
      const { definition, marks, highlight } = facetChart(this.#ctx, config.facet);
      this.#marks = marks;
      this.#focus = undefined;
      this.#highlight = highlight;
      return this.#synced(definition);
    }
    return tc.defineChart(this.spec());
  }

  // A definition with the card's sync cursor; one TanStack cannot add it to (a definition's own shape) without.
  #synced(definition: CardDefinition): CardDefinition {
    const cursor = this.#ctx.view.cursor;
    if (!cursor) return definition;
    try {
      return asTanStackOptions<CardDefinition>(tc.defineChart(definition, { cursor }));
    } catch {
      return definition;
    }
  }

  /**
   * The entity of a focused point, for its more-info dialog: its row's `entity` (history, statistics, lists, forecasts,
   * states, intervals), else the column's entity of wide rows (`history: {pv: sensor.pv, …}`) by the mark's value
   * field; null for rows of no single entity (literal rows, groups of a pipeline).
   */
  entityOf(point: Pick<TooltipPoint, 'markId' | 'datum'>): string | null {
    const own = fieldValue(point.datum, 'entity');
    if (typeof own === 'string' && own) return own;
    const desc = markDescription(this.#marks, String(point.markId));
    if (!desc) return null;
    const key = markDatasetKey(this.#ctx, desc.o);
    const dataset = key === null ? undefined : ownValue(this.#ctx.config.data, key);
    const source = dataset?.history ?? dataset?.statistics;
    const columns = source === undefined ? null : entitiesOf(source).columns;
    if (!columns) return null;
    // A difference has two value fields: its comparison line is `y1`, its primary line `y2` (TanStack's point ids).
    const axis = desc.name.endsWith('X') ? 'x' : 'y';
    const id = String(point.markId);
    const end = id.endsWith(':comparison') ? '1' : id.endsWith(':primary') ? '2' : '';
    const field = fieldName(desc.o[`${axis}${end}`]) ?? fieldName(desc.o[`${axis}1`]) ?? fieldName(desc.o[`${axis}2`]);
    return field === null ? null : ownValue(columns, field) ?? null;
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
