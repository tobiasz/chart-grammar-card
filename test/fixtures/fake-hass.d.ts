// Types of fake-hass.js, which stays plain JavaScript: the demo page loads it in the browser without a build.

/** A state in the compressed history format: state, last updated (s) and, when asked for, attributes. */
export interface FakeHistoryState {
  s: string;
  lu: number;
  a?: Record<string, unknown>;
}

export type FakeHistory = Record<string, FakeHistoryState[]>;

/** A statistics period: start and end (ms) and the requested types. */
export type FakeStatistic = { start: number; end: number } & Partial<Record<'mean' | 'min' | 'max' | 'sum' | 'state' | 'change', number>>;

export type FakeStatistics = Record<string, FakeStatistic[]>;

export interface FakeEntityState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;
  last_updated: string;
  context: { id: string };
}

export interface FakeHass {
  /** Every websocket message so far. */
  calls: Record<string, unknown>[];
  locale: { language: string };
  language: string;
  themes: { theme: string; darkMode: boolean };
  states: Record<string, FakeEntityState>;
  callWS(msg: { type: 'history/history_during_period' } & Record<string, unknown>): Promise<FakeHistory>;
  callWS(msg: { type: 'recorder/statistics_during_period' } & Record<string, unknown>): Promise<FakeStatistics>;
  callWS(msg: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** A deterministic fake Home Assistant: `now` fixes the clock (ms or a function), default Date.now. */
export function createFakeHass(options?: { now?: number | (() => number); language?: string }): FakeHass;

/** Entity ids the fake knows. */
export const FAKE_ENTITIES: string[];
