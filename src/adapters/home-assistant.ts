// The Home Assistant side of the ports: history and statistics over the websocket (hass.callWS), weather
// forecasts by subscription (hass.connection), entity names, units, attributes and current states from hass.states.
// Also the parts of the `hass` object the card reads.

import type {
  EntityInfo, EntityState, ForecastItem, ForecastSource, HistoryQuery, HistorySource, RecordedState, StatisticPoint,
  StatisticsQuery,
} from '../application/ports.ts';
import { isRecord, ownValue } from '../domain/objects.ts';
import type { LocaleSettings } from './format.ts';

export interface HassEntity {
  state: string;
  attributes?: Readonly<Record<string, unknown>>;
  /** ISO 8601 times of the last state change and of the last update (state or attributes). */
  last_changed?: string;
  last_updated?: string;
}

/** The parts of home-assistant-js-websocket's Connection the card uses. */
export interface HassConnection {
  /** Resolves to the unsubscribe function once Home Assistant has accepted the subscription. */
  subscribeMessage(
    callback: (message: unknown) => void,
    message: Readonly<Record<string, unknown>>,
    options?: { resubscribe?: boolean },
  ): Promise<() => unknown>;
}

/** The parts of Home Assistant's `hass` object the card uses. */
export interface Hass {
  states?: Readonly<Record<string, HassEntity>>;
  locale?: LocaleSettings;
  /** False while the websocket is down. */
  connected?: boolean;
  connection?: HassConnection;
  themes?: { theme?: string; darkMode?: boolean };
  selectedTheme?: { theme?: string } | null;
  callWS(message: Readonly<Record<string, unknown>>): Promise<unknown>;
}

// history/history_during_period with minimal_response: `s` state, `a` attributes, `lu` last updated and `lc` last
// changed, in seconds.
interface CompressedState {
  s?: unknown;
  a?: Readonly<Record<string, unknown>>;
  lu?: number;
  lc?: number;
}

// recorder/statistics_during_period: `start` in ms (a date string in older versions), one field per type.
type StatisticRow = { start?: number | string } & Readonly<Record<string, unknown>>;

const iso = (t: number): string => new Date(t).toISOString();

function decodeState(p: CompressedState): RecordedState {
  return { time: Math.round(Number(p.lu ?? p.lc) * 1000), state: p.s, attributes: p.a };
}

function decodeStatistic(p: StatisticRow, stat: string): StatisticPoint {
  return { start: typeof p.start === 'number' ? p.start : Date.parse(String(p.start)), value: ownValue(p, stat) };
}

// Websocket answers are maps entity → list; anything else reads as no data.
function entityLists<T>(answer: unknown): [string, readonly T[]][] {
  if (!answer || typeof answer !== 'object') return [];
  return Object.entries(answer).map(([entity, list]): [string, readonly T[]] => [entity, Array.isArray(list) ? list : []]);
}

export function homeAssistantHistory(hass: Hass): HistorySource {
  return {
    async history({ entities, start, end, attributes }: HistoryQuery) {
      const answer = await hass.callWS({
        type: 'history/history_during_period',
        start_time: iso(start),
        end_time: iso(end),
        entity_ids: entities,
        minimal_response: !attributes,
        no_attributes: !attributes,
        significant_changes_only: false,
      });
      return Object.fromEntries(entityLists<CompressedState>(answer).map(([entity, states]) => [
        entity,
        states.map(decodeState).filter((s) => Number.isFinite(s.time)).sort((a, b) => a.time - b.time),
      ]));
    },
    async statistics({ ids, start, end, period, stat }: StatisticsQuery) {
      const answer = await hass.callWS({
        type: 'recorder/statistics_during_period',
        start_time: iso(start),
        end_time: iso(end),
        statistic_ids: ids,
        period,
        types: [stat],
      });
      return Object.fromEntries(entityLists<StatisticRow>(answer).map(([id, rows]) => [id, rows.map((p) => decodeStatistic(p, stat))]));
    },
  };
}

// A state object of hass.states, decoded; a missing time is NaN (last_updated defaults to last_changed, as in Home
// Assistant's own state objects).
function decodeEntityState(st: HassEntity): EntityState {
  const lastChanged = Date.parse(String(st.last_changed ?? ''));
  const lastUpdated = st.last_updated === undefined ? lastChanged : Date.parse(String(st.last_updated));
  return { state: st.state, attributes: isRecord(st.attributes) ? st.attributes : {}, lastChanged, lastUpdated };
}

export function homeAssistantEntities(hass: Pick<Hass, 'states'> | null | undefined): EntityInfo {
  const attribute = (entity: string, name: string): unknown => ownValue(ownValue(hass?.states, entity)?.attributes, name);
  return {
    state: (entity) => {
      const st = ownValue(hass?.states, entity);
      return isRecord(st) ? decodeEntityState(st) : undefined;
    },
    friendlyName: (entity) => {
      const name = attribute(entity, 'friendly_name');
      return name ? String(name) : undefined;
    },
    unit: (entity) => {
      const unit = attribute(entity, 'unit_of_measurement');
      return unit == null ? undefined : String(unit);
    },
    attribute,
  };
}

// A weather/subscribe_forecast event: {type, forecast: [...]}; a missing or null forecast reads as none.
function forecastOf(event: unknown): ForecastItem[] {
  const forecast = isRecord(event) ? event['forecast'] : undefined;
  return Array.isArray(forecast) ? forecast.filter(isRecord) : [];
}

// An unsubscribe call that may throw or reject (the connection is gone, Home Assistant no longer knows the id).
function quietly(unsubscribe: () => unknown): void {
  try {
    Promise.resolve(unsubscribe()).catch(() => {});
  } catch {
    // nothing to undo
  }
}

/**
 * Forecasts over weather/subscribe_forecast. The card resubscribes when the connection comes back, so the
 * library's own resubscription is off; events after unsubscribing are dropped, and a subscription Home Assistant
 * accepts after that is ended at once.
 */
export function homeAssistantForecasts(hass: Pick<Hass, 'connection'>): ForecastSource {
  return {
    subscribe(entity, type, listener, onError) {
      const connection = hass.connection;
      let active = true;
      let unsubscribe: (() => unknown) | null = null;
      if (!connection) {
        onError(new Error('no websocket connection for weather forecasts'));
        return () => {};
      }
      const message = { type: 'weather/subscribe_forecast', entity_id: entity, forecast_type: type };
      const onEvent = (event: unknown): void => {
        if (active) listener(forecastOf(event));
      };
      // A promise also when subscribeMessage throws, so every failure reaches onError.
      new Promise<() => unknown>((resolve) => {
        resolve(connection.subscribeMessage(onEvent, message, { resubscribe: false }));
      }).then((unsub) => {
        if (active) unsubscribe = unsub;
        else quietly(unsub);
      }, (e: unknown) => {
        if (active) onError(e);
      });
      return () => {
        active = false;
        if (unsubscribe) quietly(unsubscribe);
        unsubscribe = null;
      };
    },
  };
}
