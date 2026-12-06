// The card's two steps as the card composes them, for tests: datasets loaded over Home Assistant's websocket, and
// a ChartBuilder for a hass object.

import { createFormatter } from '../../src/adapters/format.ts';
import { type Hass, homeAssistantEntities, homeAssistantHistory } from '../../src/adapters/home-assistant.ts';
import { ChartBuilder, type ChartBuilderInput } from '../../src/adapters/tanstack/chart-builder.ts';
import { loadDatasets } from '../../src/application/load-datasets.ts';
import type { DatasetConfig } from '../../src/domain/config.ts';
import type { DateLabels } from '../../src/domain/rows.ts';
import type { ChartWindow } from '../../src/domain/time.ts';

/** Rows as the tests read them: value rows, wide rows and interval rows in one loose shape. */
export type TestRow = {
  t: Date;
  v: number | null;
  entity: string;
  series: string;
  hour: number;
  day: string;
  weekday: string;
  start: Date;
  end: Date;
  state: unknown;
} & Record<string, unknown>;

/** loadDatasets over a hass object (what fetchData was before the TypeScript port). */
export async function fetchData(
  hass: Hass,
  data: Readonly<Record<string, DatasetConfig>> | undefined,
  window: ChartWindow,
  labels: DateLabels = createFormatter(hass.locale),
): Promise<Record<string, TestRow[]>> {
  const rows = await loadDatasets(data, window, { source: homeAssistantHistory(hass), entities: homeAssistantEntities(hass), labels });
  return rows as Record<string, TestRow[]>;
}

/** A partial hass for tests: entity states may lack a state; `hass` itself as the card passes it on. */
export interface TestHass {
  locale?: Hass['locale'];
  states?: Record<string, { state?: string; attributes?: Record<string, unknown> }>;
}

/** A ChartBuilder as the card makes it: units from hass.states, numbers and dates in hass.locale. */
export function builderFor({ hass, ...input }: Omit<ChartBuilderInput, 'entities' | 'fmt' | 'hass'> & { hass?: TestHass }): ChartBuilder {
  const states = hass?.states as Hass['states'];
  return new ChartBuilder({ ...input, hass, entities: homeAssistantEntities({ states }), fmt: createFormatter(hass?.locale) });
}
