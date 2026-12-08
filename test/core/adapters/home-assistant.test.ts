// The Home Assistant side of the new ports (src/core/adapters/home-assistant.ts): attributes from hass.states and
// weather forecasts over weather/subscribe_forecast, with the races of a subscription that is ended early.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ForecastItem } from '../../../src/core/application/ports.ts';
import { type HassConnection, homeAssistantEntities, homeAssistantForecasts } from '../../../src/core/adapters/home-assistant.ts';

const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
const never = (what: string) => (): void => assert.fail(`unexpected ${what}`);

interface FakeSubscription {
  message: Readonly<Record<string, unknown>>;
  options: unknown;
  emit(event: unknown): void;
  unsubscribed: number;
  accept(): void;
  reject(e: unknown): void;
}

/** A connection whose subscriptions wait for accept() / reject(); emit() calls the callback whatever the state. */
function fakeConnection(): HassConnection & { subscriptions: FakeSubscription[] } {
  const subscriptions: FakeSubscription[] = [];
  return {
    subscriptions,
    subscribeMessage(callback, message, options) {
      return new Promise((resolve, reject) => {
        const s: FakeSubscription = {
          message, options, emit: callback, unsubscribed: 0,
          accept: () => resolve(() => { s.unsubscribed += 1; return Promise.reject(new Error('subscription not found')); }),
          reject,
        };
        subscriptions.push(s);
      });
    },
  };
}

describe('home assistant: entities', () => {
  it('reads attributes as they are, missing entities and attributes as undefined', () => {
    const list = [{ start: 'x', value: 1 }];
    const entities = homeAssistantEntities({ states: { 'sensor.p': { state: '1', attributes: { raw_today: list, friendly_name: 'Price' } } } });
    assert.equal(entities.attribute('sensor.p', 'raw_today'), list);
    assert.equal(entities.attribute('sensor.p', 'raw_tomorrow'), undefined);
    assert.equal(entities.attribute('sensor.missing', 'raw_today'), undefined);
    assert.equal(entities.attribute('sensor.p', 'constructor'), undefined);
    assert.equal(homeAssistantEntities(null).attribute('sensor.p', 'x'), undefined);
  });

  it('decodes current states with their times; last_updated defaults to last_changed', () => {
    const changed = '2026-12-06T08:00:00+00:00';
    const entities = homeAssistantEntities({
      states: {
        'sensor.a': { state: '3', attributes: { x: 1 }, last_changed: changed, last_updated: '2026-12-06T09:00:00Z' },
        'sensor.b': { state: 'on', last_changed: changed },
        'sensor.c': { state: '1' },
      },
    });
    assert.deepEqual(entities.state('sensor.a'), { state: '3', attributes: { x: 1 }, lastChanged: Date.UTC(2026, 11, 6, 8), lastUpdated: Date.UTC(2026, 11, 6, 9) });
    assert.deepEqual(entities.state('sensor.b'), { state: 'on', attributes: {}, lastChanged: Date.UTC(2026, 11, 6, 8), lastUpdated: Date.UTC(2026, 11, 6, 8) });
    assert.ok(Number.isNaN(entities.state('sensor.c')?.lastUpdated));
    assert.equal(entities.state('sensor.missing'), undefined);
    assert.equal(entities.state('constructor'), undefined);
  });
});

describe('home assistant: forecasts', () => {
  it('subscribes with weather/subscribe_forecast without the library resubscribing, and passes forecasts on', async () => {
    const connection = fakeConnection();
    const got: (readonly ForecastItem[])[] = [];
    const stop = homeAssistantForecasts({ connection }).subscribe('weather.home', 'daily', (f) => got.push(f), never('error'));
    const [s] = connection.subscriptions;
    assert.ok(s);
    assert.deepEqual(s.message, { type: 'weather/subscribe_forecast', entity_id: 'weather.home', forecast_type: 'daily' });
    assert.deepEqual(s.options, { resubscribe: false });
    s.accept();
    await flush();
    s.emit({ type: 'daily', forecast: [{ datetime: '2026-12-06T11:00:00+00:00', temperature: 4 }, 'junk'] });
    s.emit({ type: 'daily', forecast: null });
    s.emit(null);
    assert.deepEqual(got, [[{ datetime: '2026-12-06T11:00:00+00:00', temperature: 4 }], [], []]);
    stop();
    await flush();
    assert.equal(s.unsubscribed, 1, 'unsubscribed once; the rejection is swallowed');
    s.emit({ type: 'daily', forecast: [{ temperature: 1 }] });
    assert.equal(got.length, 3, 'nothing after unsubscribing');
    stop();
    assert.equal(s.unsubscribed, 1);
  });

  it('ends a subscription accepted after it was given up, and drops its events', async () => {
    const connection = fakeConnection();
    const got: unknown[] = [];
    const stop = homeAssistantForecasts({ connection }).subscribe('weather.home', 'hourly', (f) => got.push(f), never('error'));
    stop();
    const [s] = connection.subscriptions;
    s?.emit({ forecast: [{ temperature: 1 }] });
    s?.accept();
    await flush();
    assert.equal(s?.unsubscribed, 1);
    assert.deepEqual(got, []);
  });

  it('reports a failed subscription (unless given up), and a missing connection', async () => {
    const connection = fakeConnection();
    const errors: unknown[] = [];
    const forecasts = homeAssistantForecasts({ connection });
    forecasts.subscribe('weather.home', 'twice_daily', never('forecast'), (e) => errors.push(e));
    const stop = forecasts.subscribe('weather.home', 'hourly', never('forecast'), (e) => errors.push(e));
    stop();
    connection.subscriptions[0]?.reject({ code: 'not_supported', message: 'Forecast type twice_daily is not supported' });
    connection.subscriptions[1]?.reject({ code: 'gone' });
    await flush();
    assert.deepEqual([...errors], [{ code: 'not_supported', message: 'Forecast type twice_daily is not supported' }]);
    const throwing: HassConnection = { subscribeMessage() { throw new Error('socket closed'); } };
    homeAssistantForecasts({ connection: throwing }).subscribe('weather.home', 'hourly', never('forecast'), (e) => errors.push(e));
    homeAssistantForecasts({}).subscribe('weather.home', 'hourly', never('forecast'), (e) => errors.push(e));
    await flush();
    assert.deepEqual(errors.slice(1).map((e) => (e instanceof Error ? e.message : e)), ['no websocket connection for weather forecasts', 'socket closed']);
  });
});
