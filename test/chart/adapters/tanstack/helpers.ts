// Shared setup of the chart-building tests: a window on 2026-12-05 (local time; npm test sets three time zones),
// a Polish hass, rows per hour, and a build laid out as a scene the way the card draws it.

import * as tc from '@tanstack/charts';
import { renderChartSvg } from '@tanstack/charts/svg';
import assert from 'node:assert/strict';
import { createFormatter } from '../../../../src/core/adapters/format.ts';
import type { ChartBuilder } from '../../../../src/chart/adapters/tanstack/chart-builder.ts';
import type { ChartView, CustomMark } from '../../../../src/chart/adapters/tanstack/context.ts';
import type { TooltipPoint } from '../../../../src/chart/adapters/tanstack/tooltip.ts';
import type { CardConfig } from '../../../../src/chart/domain/config.ts';
import type { Datasets, Row } from '../../../../src/core/domain/rows.ts';
import type { ChartWindow } from '../../../../src/core/domain/time.ts';
import { builderFor, type TestHass } from '../../../fixtures/pipeline.ts';

// Local time. Window: 2026-12-05 00:00 → 2026-12-06 00:00.
export const START = new Date(2026, 11, 5).getTime();
export const H = 36e5;
export const RANGE: ChartWindow = { start: START, end: START + 24 * H, now: START + 24 * H };
export const PL = createFormatter({ language: 'pl' });
export const hass: TestHass = {
  locale: { language: 'pl' },
  states: {
    'sensor.t': { state: '21', attributes: { unit_of_measurement: '°C', friendly_name: 'Living room' } },
    'input_number.goal': { state: '45', attributes: {} },
  },
};

export const at = (h: number): Date => new Date(START + h * H);
export const series = (values: readonly number[], extra: Row = {}): Row[] => values.map((v, h) => ({ t: at(h), v, hour: h, day: PL.day(at(h)), ...extra }));

/** A config as it comes from YAML, unchecked (for configs the card must reject). */
export const yaml = (config: unknown): CardConfig => config as CardConfig;

export function builder(
  config: CardConfig,
  data: Datasets,
  range: ChartWindow = RANGE,
  extra: { hass?: TestHass; customMarks?: Record<string, CustomMark>; view?: ChartView } = {},
): ChartBuilder {
  return builderFor({ config, data, range, hass: extra.hass ?? hass, customMarks: extra.customMarks, ...(extra.view ? { view: extra.view } : {}) });
}

export function build(config: CardConfig, data: Datasets, range: ChartWindow = RANGE, customMarks?: Record<string, CustomMark>) {
  const b = builder(config, data, range, { customMarks });
  const definition = b.build();
  const scene = tc.createChartScene(definition, { width: 600, height: 220 });
  return { builder: b, definition, scene, svg: renderChartSvg(scene, { ariaLabel: 'test' }) };
}

/** The card's tooltip of a spec, which every non-faceted spec has. */
export function tooltipOf(spec: { tooltip?: { formatGroup: (points: readonly TooltipPoint[]) => string } }): (points: readonly TooltipPoint[]) => string {
  assert.ok(spec.tooltip, 'the spec has the card tooltip');
  return spec.tooltip.formatGroup;
}

// Grouped tooltip text for the points of one mark at a given x (what the user sees on hover).
export function tooltipAt(b: ChartBuilder, data: Datasets, x: Date): string {
  const spec = b.spec(data);
  const scene = tc.createChartScene(tc.defineChart(spec), { width: 600, height: 220 });
  const points = scene.points.filter((p) => +p.xValue === +x);
  return tooltipOf(spec)(points);
}

export type Scene = ReturnType<typeof tc.createChartScene>;

export const sceneOf = (b: ChartBuilder, size = { width: 600, height: 220 }): Scene => tc.createChartScene(b.build(), size);

export const ticksOf = (scene: Scene, axis: string): string[] => scene.scales[axis]?.ticks.map((t) => t.label) ?? [];

export function domainOf(scene: Scene, axis: string): readonly unknown[] {
  const scale = scene.scales[axis];
  assert.ok(scale, `no ${axis} scale`);
  return scale.domain;
}

/** Tick values of a time axis. */
export function dateTicks(scene: Scene, axis: string): Date[] {
  return (scene.scales[axis]?.ticks ?? []).map((t) => {
    assert.ok(t.value instanceof Date, `tick ${String(t.value)} is a date`);
    return t.value;
  });
}
