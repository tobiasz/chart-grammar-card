// The card's two steps as the card composes them, for tests: datasets loaded over Home Assistant's websocket (and
// its forecast subscriptions), and a ChartBuilder for a hass object.

import { createFormatter } from '../../src/core/adapters/format.ts';
import { type Hass, homeAssistantEntities, homeAssistantForecasts, homeAssistantHistory } from '../../src/core/adapters/home-assistant.ts';
import { ChartBuilder, type ChartBuilderInput } from '../../src/chart/adapters/tanstack/chart-builder.ts';
import { tanstackTransforms } from '../../src/core/adapters/tanstack/transforms.ts';
import { ForecastFeed } from '../../src/core/application/forecasts.ts';
import { type ForecastLookup, loadDatasets } from '../../src/core/application/load-datasets.ts';
import { type DatasetConfig, forecastKeys } from '../../src/core/domain/datasets.ts';
import type { DateLabels } from '../../src/core/domain/rows.ts';
import type { ChartWindow } from '../../src/core/domain/time.ts';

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

/** The first forecast of every forecast dataset, subscribed over hass.connection and unsubscribed again. */
export async function firstForecasts(hass: Pick<Hass, 'connection'>, data: Readonly<Record<string, DatasetConfig>> | undefined): Promise<ForecastLookup> {
  const keys = forecastKeys(data);
  if (!keys.length) return () => undefined;
  let feed: ForecastFeed | undefined;
  await new Promise<void>((resolve, reject) => {
    feed = new ForecastFeed(() => {
      if (keys.every((k) => feed?.latest(k.entity, k.type))) resolve();
    }, reject);
    feed.sync(homeAssistantForecasts(hass), keys);
  });
  feed?.close();
  return feed ? feed.latest : () => undefined;
}

/** loadDatasets over a hass object, as the card composes it (forecasts: the first one of each). */
export async function fetchData(
  hass: Hass,
  data: Readonly<Record<string, DatasetConfig>> | undefined,
  window: ChartWindow,
  labels: DateLabels = createFormatter(hass.locale),
): Promise<Record<string, TestRow[]>> {
  const forecasts = await firstForecasts(hass, data);
  const rows = await loadDatasets(data, window, {
    source: homeAssistantHistory(hass), entities: homeAssistantEntities(hass), labels, transforms: tanstackTransforms, forecasts,
  });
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
