// What loading datasets needs from the outside: recorded history and statistics, and entity names. Home Assistant
// provides both (adapters/home-assistant.ts); the shapes here are its data decoded, not its wire format.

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

export interface EntityInfo {
  /** The entity's display name, if it has one. */
  friendlyName(entity: string): string | undefined;
  /** The entity's unit of measurement, if it has one. */
  unit(entity: string): string | undefined;
}
