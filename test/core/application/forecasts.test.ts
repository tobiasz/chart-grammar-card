// The forecast feed (src/core/application/forecasts.ts) over a fake ForecastSource: one subscription per (entity,
// type), the latest forecast of each, nothing from subscriptions that were ended or replaced, retries after a failure.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ForecastFeed } from '../../../src/core/application/forecasts.ts';
import type { ForecastItem, ForecastSource } from '../../../src/core/application/ports.ts';
import type { ForecastKey } from '../../../src/core/domain/datasets.ts';

interface Subscription {
  entity: string;
  type: string;
  send(forecast: readonly ForecastItem[]): void;
  fail(e: unknown): void;
  ended: boolean;
}

function fakeSource(): ForecastSource & { all: Subscription[]; running: () => string[] } {
  const all: Subscription[] = [];
  return {
    all,
    running: () => all.filter((s) => !s.ended).map((s) => `${s.entity} ${s.type}`),
    subscribe(entity, type, listener, onError) {
      const s: Subscription = { entity, type, send: listener, fail: onError, ended: false };
      all.push(s);
      return () => {
        assert.equal(s.ended, false, 'ended once');
        s.ended = true;
      };
    },
  };
}

const HOME_HOURLY: ForecastKey = { entity: 'weather.home', type: 'hourly' };
const HOME_DAILY: ForecastKey = { entity: 'weather.home', type: 'daily' };

describe('forecast feed', () => {
  it('subscribes once per key, keeps the latest forecast and reports each one', () => {
    const source = fakeSource();
    const updates: ForecastKey[] = [];
    const feed = new ForecastFeed((key) => updates.push(key), assert.fail);
    feed.sync(source, [HOME_HOURLY, HOME_DAILY]);
    feed.sync(source, [HOME_HOURLY, HOME_DAILY]);
    assert.deepEqual(source.running(), ['weather.home hourly', 'weather.home daily']);
    assert.equal(feed.subscribed, 2);
    assert.equal(feed.latest('weather.home', 'hourly'), undefined);
    source.all[0]?.send([{ temperature: 1 }]);
    source.all[0]?.send([{ temperature: 2 }]);
    assert.deepEqual(feed.latest('weather.home', 'hourly'), [{ temperature: 2 }]);
    assert.equal(feed.latest('weather.home', 'daily'), undefined);
    assert.deepEqual(updates, [HOME_HOURLY, HOME_HOURLY]);
  });

  it('ends the subscriptions of keys no longer needed and forgets their forecasts', () => {
    const source = fakeSource();
    const feed = new ForecastFeed(() => {}, assert.fail);
    feed.sync(source, [HOME_HOURLY, HOME_DAILY]);
    source.all[0]?.send([{ temperature: 1 }]);
    source.all[1]?.send([{ temperature: 5 }]);
    feed.sync(source, [HOME_DAILY]);
    assert.deepEqual(source.running(), ['weather.home daily']);
    assert.equal(feed.latest('weather.home', 'hourly'), undefined);
    assert.deepEqual(feed.latest('weather.home', 'daily'), [{ temperature: 5 }]);
  });

  it('close ends everything and ignores late events; the forecasts stay until the next sync', () => {
    const source = fakeSource();
    let updates = 0;
    const feed = new ForecastFeed(() => { updates += 1; }, assert.fail);
    feed.sync(source, [HOME_HOURLY]);
    source.all[0]?.send([{ temperature: 1 }]);
    feed.close();
    assert.deepEqual(source.running(), []);
    source.all[0]?.send([{ temperature: 9 }]);
    assert.equal(updates, 1, 'no update from an ended subscription');
    assert.deepEqual(feed.latest('weather.home', 'hourly'), [{ temperature: 1 }]);
    // Resubscribing (the connection is back): a new subscription; the old one stays silent.
    feed.sync(source, [HOME_HOURLY]);
    assert.equal(source.all.length, 2);
    source.all[0]?.send([{ temperature: 9 }]);
    source.all[1]?.send([{ temperature: 3 }]);
    assert.deepEqual(feed.latest('weather.home', 'hourly'), [{ temperature: 3 }]);
    assert.equal(updates, 2);
  });

  it('reports a failed subscription once and tries again on the next sync', () => {
    const source = fakeSource();
    const errors: unknown[] = [];
    const feed = new ForecastFeed(() => {}, (e, key) => errors.push([e, key]));
    feed.sync(source, [HOME_HOURLY]);
    source.all[0]?.fail('not supported');
    source.all[0]?.fail('again');
    assert.deepEqual(errors, [['not supported', HOME_HOURLY]]);
    assert.equal(feed.subscribed, 0);
    feed.sync(source, [HOME_HOURLY]);
    assert.equal(source.all.length, 2);
  });

  it('handles a source that answers or fails while subscribing', () => {
    const errors: unknown[] = [];
    const failing: ForecastSource = { subscribe: (_e, _t, _l, onError) => { onError('no connection'); return () => assert.fail('nothing to end'); } };
    const feed = new ForecastFeed(() => {}, (e) => errors.push(e));
    feed.sync(failing, [HOME_HOURLY]);
    assert.deepEqual(errors, ['no connection']);
    let ended = 0;
    const eager: ForecastSource = { subscribe: (_e, _t, listener) => { listener([{ temperature: 4 }]); return () => { ended += 1; }; } };
    const other = new ForecastFeed(() => other.close(), assert.fail);
    other.sync(eager, [HOME_HOURLY]);
    assert.deepEqual(other.latest('weather.home', 'hourly'), [{ temperature: 4 }]);
    assert.equal(ended, 1, 'ended during subscribe: ended as soon as the source answered');
  });
});
