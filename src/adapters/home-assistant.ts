// The Home Assistant side of the ports: history and statistics over the websocket (hass.callWS), entity names and
// units from hass.states. Also the parts of the `hass` object the card reads.

import type { EntityInfo, HistoryQuery, HistorySource, RecordedState, StatisticPoint, StatisticsQuery } from '../application/ports.ts';
import { ownValue } from '../domain/objects.ts';
import type { LocaleSettings } from './format.ts';

export interface HassEntity {
  state: string;
  attributes?: Readonly<Record<string, unknown>>;
}

/** The parts of Home Assistant's `hass` object the card uses. */
export interface Hass {
  states?: Readonly<Record<string, HassEntity>>;
  locale?: LocaleSettings;
  /** False while the websocket is down. */
  connected?: boolean;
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

export function homeAssistantEntities(hass: Pick<Hass, 'states'> | null | undefined): EntityInfo {
  const attribute = (entity: string, name: string): unknown => ownValue(ownValue(hass?.states, entity)?.attributes, name);
  return {
    friendlyName: (entity) => {
      const name = attribute(entity, 'friendly_name');
      return name ? String(name) : undefined;
    },
    unit: (entity) => {
      const unit = attribute(entity, 'unit_of_measurement');
      return unit == null ? undefined : String(unit);
    },
  };
}
