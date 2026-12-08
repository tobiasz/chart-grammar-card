// What loading datasets needs from the outside: recorded history and statistics, entity names, attributes and current
// states, and weather forecasts, which Home Assistant provides (adapters/home-assistant.ts; the shapes here are its data
// decoded, not its wire format), and the pipeline's transforms, which TanStack Charts runs
// (adapters/tanstack/transforms.ts).

import type { ForecastType } from '../domain/datasets.ts';
import type { PipelineStep } from '../domain/pipeline.ts';
import type { Row } from '../domain/rows.ts';

/** One recorded state of an entity. */
export interface RecordedState {
  /** When the state was recorded, in ms. */
  time: number;
  state: unknown;
  attributes?: Readonly<Record<string, unknown>>;
}

export interface HistoryQuery {
  entities: readonly string[];
  /** Range in ms; the answer starts with the state at `start`. */
  start: number;
  end: number;
  /** Include attributes (slower): a dataset reads an attribute's history. */
  attributes: boolean;
}

/** One long-term statistics period. */
export interface StatisticPoint {
  /** Period start in ms (NaN when it could not be read). */
  start: number;
  /** The requested statistic of the period, as recorded. */
  value: unknown;
}

export interface StatisticsQuery {
  ids: readonly string[];
  start: number;
  end: number;
  period: string;
  stat: string;
}

export interface HistorySource {
  /** States per entity, sorted by time; entities without history are missing. */
  history(query: HistoryQuery): Promise<Readonly<Record<string, readonly RecordedState[]>>>;
  /** Periods per statistic id; ids without statistics are missing. */
  statistics(query: StatisticsQuery): Promise<Readonly<Record<string, readonly StatisticPoint[]>>>;
}

/** An entity's current state, decoded. */
export interface EntityState {
  state: unknown;
  attributes: Readonly<Record<string, unknown>>;
  /** When the state last changed, and when it (or an attribute) was last updated, in ms; NaN when unknown. */
  lastChanged: number;
  lastUpdated: number;
}

export interface EntityInfo {
  /** The entity's display name, if it has one. */
  friendlyName(entity: string): string | undefined;
  /** The entity's unit of measurement, if it has one. */
  unit(entity: string): string | undefined;
  /** The current value of one of the entity's attributes (`list:` datasets read lists from them). */
  attribute(entity: string, name: string): unknown;
  /** The entity's current state with all its attributes (`state:` datasets, live history); undefined without one. */
  state(entity: string): EntityState | undefined;
}

/** One item of a weather forecast: `datetime`, `temperature`, `templow`, `condition`, … as Home Assistant sends it. */
export type ForecastItem = Readonly<Record<string, unknown>>;

export interface ForecastSource {
  /**
   * Calls `listener` with every forecast of the entity and type until the returned function is called (and never
   * after); `onError` when the subscription fails.
   */
  subscribe(
    entity: string,
    type: ForecastType,
    listener: (forecast: readonly ForecastItem[]) => void,
    onError: (error: unknown) => void,
  ): () => void;
}

/** Runs one pipeline step over rows. */
export interface TransformRunner {
  run(step: PipelineStep, rows: readonly Row[]): readonly Row[];
}
