// The dataset use case through the Home Assistant adapter over a fake websocket, so the queries it sends are
// checked along with the rows it builds.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFormatter } from '../../../src/core/adapters/format.ts';
import { type Hass, homeAssistantEntities, homeAssistantHistory } from '../../../src/core/adapters/home-assistant.ts';
import { tanstackTransforms } from '../../../src/core/adapters/tanstack/transforms.ts';
import { advanceRecorded, buildDatasets, fetchRecorded, type ForecastLookup, type LiveState } from '../../../src/core/application/load-datasets.ts';
import type { DatasetConfig } from '../../../src/core/domain/datasets.ts';
import { chartWindow, type ChartWindow, durationKey, NO_DURATION } from '../../../src/core/domain/time.ts';
import { createFakeHass } from '../../fixtures/fake-hass.js';
import { fetchData as load, type TestHass, type TestRow } from '../../fixtures/pipeline.ts';

const PL = createFormatter({ language: 'pl' });

// Times are local: npm test runs the suite in Europe/Warsaw, America/New_York and Asia/Kolkata (+5:30), so
// expectations are written in local time. T0 = Saturday 2026-12-05 12:00 local.
const T0 = new Date(2026, 11, 5, 12).getTime();
const MIN = 6e4;
const H = 36e5;
const D = 864e5;
const sec = (ms: number): number => ms / 1000;
const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m, d, h, min).getTime();
// 2026 DST changes: US (8.03, 1.11) and EU (29.03, 25.10). Each zone with DST has a 23 h and a 25 h day here.
const DST_DATES = [[2026, 2, 8], [2026, 2, 29], [2026, 9, 25], [2026, 10, 1]] as const;
const HAS_DST = new Date(2026, 0, 1).getTimezoneOffset() !== new Date(2026, 6, 1).getTimezoneOffset();

type Message = Readonly<Record<string, unknown>>;
interface Recorded {
  s: string;
  lu: number;
  a?: Record<string, unknown>;
}
interface RecordingHass extends Hass {
  calls: Message[];
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const timeOf = (v: unknown): number => Date.parse(String(v));
const call = (hass: RecordingHass, i: number): Message => hass.calls[i] ?? {};

// Fake hass: records websocket calls, answers history/statistics from fixtures.
function fakeHass({ history = {}, statistics = {}, states = {} }: {
  history?: Record<string, Recorded[]>;
  statistics?: Record<string, Record<string, number>[]>;
  states?: TestHass['states'];
} = {}): RecordingHass {
  const calls: Message[] = [];
  return {
    calls,
    states: states as Hass['states'],
    async callWS(msg) {
      calls.push(msg);
      if (msg['type'] === 'history/history_during_period') {
        const out: Record<string, Recorded[]> = {};
        for (const e of ids(msg['entity_ids'])) if (history[e]) out[e] = history[e];
        return out;
      }
      if (msg['type'] === 'recorder/statistics_during_period') {
        const out: Record<string, Record<string, number>[]> = {};
        for (const e of ids(msg['statistic_ids'])) if (statistics[e]) out[e] = statistics[e];
        return out;
      }
      throw new Error(`unexpected ${String(msg['type'])}`);
    },
  };
}

// The datasets of `data`, keyed as in the config (rows in the loose test shape).
function fetchData<K extends string>(hass: Hass, data: Record<K, DatasetConfig>, w: ChartWindow, labels = PL): Promise<Record<K, TestRow[]>> {
  return load(hass, data, w, labels) as Promise<Record<K, TestRow[]>>;
}

const okno = (start: number, end: number, now = end): ChartWindow => ({ start, end, now });
const rel = (rows: readonly TestRow[], t0: number, unit = MIN): [number, unknown][] => rows.map((r) => [(+r.t - t0) / unit, r.v]);

describe('history', () => {
  it('returns raw points with derived fields and friendly name', async () => {
    const hass = fakeHass({
      history: { 'sensor.t': [{ s: '21.5', lu: sec(T0) }, { s: '22', lu: sec(T0 + 30 * MIN) }] },
      states: { 'sensor.t': { attributes: { friendly_name: 'Living room' } } },
    });
    const d = await fetchData(hass, { t: { history: 'sensor.t' } }, okno(T0, T0 + H));
    // the last state holds until the data end: a final point at the window end (= now)
    assert.deepEqual(d.t.map((r) => [(+r.t - T0) / MIN, r.v]), [[0, 21.5], [30, 22], [60, 22]]);
    assert.equal(d.t[0]?.series, 'Living room');
    assert.equal(d.t[0]?.hour, 12);
    assert.equal(d.t[0]?.day, '5.12');
    assert.equal(d.t[0]?.weekday, 'sob.');
    assert.ok(d.t[0]?.t instanceof Date);
  });

  it('clamps the first point to the window start', async () => {
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '20', lu: sec(T0 - 5 * H) }] } });
    const d = await fetchData(hass, { t: { history: 'sensor.t' } }, okno(T0, T0 + H));
    assert.equal(d.t[0]?.t.getTime(), T0);
  });

  it('resamples into aligned buckets and carries the last value forward', async () => {
    const hass = fakeHass({
      history: { 'sensor.t': [{ s: '10', lu: sec(T0 + 1 * MIN) }, { s: '20', lu: sec(T0 + 5 * MIN) }, { s: '40', lu: sec(T0 + 20 * MIN) }] },
    });
    const d = await fetchData(hass, { t: { history: 'sensor.t', resample: '15min' } }, okno(T0, T0 + 45 * MIN));
    assert.deepEqual(d.t.map((r) => [(r.t.getTime() - T0) / MIN, r.v]), [[0, 15], [15, 40], [30, 40], [45, 40]]);
  });

  it('supports resample func and fill modes', async () => {
    const history = { 'sensor.t': [{ s: '10', lu: sec(T0) }, { s: '30', lu: sec(T0 + 5 * MIN) }] };
    const max = await fetchData(fakeHass({ history }), { t: { history: 'sensor.t', resample: { every: '15min', func: 'max' } } }, okno(T0, T0 + 30 * MIN));
    assert.deepEqual(max.t.map((r) => r.v), [30, 30, 30]);
    const nul = await fetchData(fakeHass({ history }), { t: { history: 'sensor.t', resample: { every: '15min', fill: 'null' } } }, okno(T0, T0 + 30 * MIN));
    assert.deepEqual(nul.t.map((r) => r.v), [20, null, null]);
    const zero = await fetchData(fakeHass({ history }), { t: { history: 'sensor.t', resample: { every: '15min', fill: 'zero' } } }, okno(T0, T0 + 30 * MIN));
    assert.deepEqual(zero.t.map((r) => r.v), [20, 0, 0]);
  });

  it('turns unavailable states and null transforms into gaps', async () => {
    const hass = fakeHass({
      history: { 'sensor.t': [{ s: '5', lu: sec(T0) }, { s: 'unavailable', lu: sec(T0 + 16 * MIN) }, { s: '0', lu: sec(T0 + 31 * MIN) }, { s: '8', lu: sec(T0 + 46 * MIN) }] },
    });
    const d = await fetchData(hass, { t: { history: 'sensor.t', transform: 'v > 0 ? v : null', resample: '15min' } }, okno(T0, T0 + 60 * MIN));
    assert.deepEqual(d.t.map((r) => r.v), [5, null, null, 8, 8]);
  });

  it('applies transform before resample and filter last', async () => {
    const hass = fakeHass({ history: { 'sensor.p': [{ s: '1500', lu: sec(T0) }, { s: '500', lu: sec(T0 + 20 * MIN) }] } });
    const d = await fetchData(hass, { p: { history: 'sensor.p', transform: 'v / 1000', resample: '15min', filter: 'v > 1' } }, okno(T0, T0 + 30 * MIN));
    assert.deepEqual(d.p.map((r) => r.v), [1.5]);
  });

  it('builds long rows for a list of entities with names', async () => {
    const hass = fakeHass({
      history: { 'sensor.a': [{ s: '1', lu: sec(T0) }], 'sensor.b': [{ s: '2', lu: sec(T0) }] },
    });
    const d = await fetchData(hass, { x: { history: ['sensor.a', 'sensor.b'], names: { 'sensor.a': 'A', 'sensor.b': 'B' } } }, okno(T0, T0 + H));
    assert.deepEqual(d.x.map((r) => [r.series, r.v]), [['A', 1], ['A', 1], ['B', 2], ['B', 2]]);
  });

  it('builds wide rows with per-column transforms and shared Date objects', async () => {
    const hass = fakeHass({
      history: { 'sensor.pv': [{ s: '2', lu: sec(T0) }], 'sensor.dom': [{ s: '1500', lu: sec(T0) }] },
    });
    const d = await fetchData(
      hass,
      { moc: { history: { pv: 'sensor.pv', dom: 'sensor.dom' }, resample: '30min', transform: { dom: 'v / 1000' } } },
      okno(T0, T0 + H),
    );
    assert.deepEqual(d.moc.map((r) => [r['pv'], r['dom']]), [[2, 1.5], [2, 1.5], [2, 1.5]]);
    // the same instant is the same Date object across datasets (grouped tooltip relies on it)
    const d2 = await fetchData(
      fakeHass({ history: { 'sensor.a': [{ s: '1', lu: sec(T0) }], 'sensor.b': [{ s: '2', lu: sec(T0) }] } }),
      { a: { history: 'sensor.a', resample: '30min' }, b: { history: 'sensor.b', resample: '30min' } },
      okno(T0, T0 + H),
    );
    assert.equal(d2.a[1]?.t, d2.b[1]?.t);
  });

  it('reads attribute history and requests attributes', async () => {
    const hass = fakeHass({ history: { 'climate.x': [{ s: 'heat', a: { temperature: 21 }, lu: sec(T0) }] } });
    const d = await fetchData(hass, { goal: { history: 'climate.x', attribute: 'temperature' } }, okno(T0, T0 + H));
    assert.equal(d.goal[0]?.v, 21);
    assert.equal(call(hass, 0)['no_attributes'], false);
  });

  it('makes intervals from matching states, open interval ends at now', async () => {
    const hass = fakeHass({
      history: { 'switch.x': [{ s: 'off', lu: sec(T0) }, { s: 'on', lu: sec(T0 + 10 * MIN) }, { s: 'off', lu: sec(T0 + 20 * MIN) }, { s: 'on', lu: sec(T0 + 40 * MIN) }] },
    });
    const d = await fetchData(hass, { on: { history: 'switch.x', as: 'intervals', when: 'on' } }, okno(T0, T0 + 2 * H, T0 + H));
    assert.deepEqual(d.on.map((r) => [(+r.start - T0) / MIN, (+r.end - T0) / MIN]), [[10, 20], [40, 60]]);
  });

  it('keeps future part of the window empty', async () => {
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '1', lu: sec(T0) }] } });
    const d = await fetchData(hass, { t: { history: 'sensor.t', resample: '30min' } }, okno(T0, T0 + 4 * H, T0 + H));
    assert.equal(d.t.at(-1)?.t.getTime(), T0 + H);
    assert.equal(timeOf(call(hass, 0)['end_time']), T0 + H);
  });

  it('overlays an offset dataset onto the current window', async () => {
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '3', lu: sec(T0 - 24 * H + 10 * MIN) }] } });
    const d = await fetchData(hass, { w: { history: 'sensor.t', offset: '-1d' } }, okno(T0, T0 + H));
    assert.equal(timeOf(call(hass, 0)['start_time']), T0 - 24 * H);
    assert.equal(timeOf(call(hass, 0)['end_time']), T0 + H - 24 * H);
    assert.equal(d.w[0]?.t.getTime(), T0 + 10 * MIN);
  });

  it('moves a dataset offset by the calendar: yesterday\'s midnight lands on today\'s across a DST change', async () => {
    for (const [y, m, d] of DST_DATES) {
      const today = local(y, m, d + 1);
      const yesterday = local(y, m, d);
      // States at 01:00 (before the change at 02:00), 06:00 and 12:00 yesterday.
      const hass = fakeHass({ history: { 'sensor.t': [1, 6, 12].map((h) => ({ s: String(h), lu: sec(local(y, m, d, h)) })) } });
      const w = await fetchData(hass, { w: { history: 'sensor.t', offset: '-1d' } }, okno(today, local(y, m, d + 2)));
      assert.equal(timeOf(call(hass, 0)['start_time']), yesterday);
      assert.deepEqual(w.w.slice(0, 3).map((r) => [r.t.getTime(), r.v]), [1, 6, 12].map((h) => [local(y, m, d + 1, h), h]));
    }
  });

  it('takes offsets and resample buckets in months and years, by the calendar', async () => {
    // Monthly statistics of two years; the window is this year (2026), last year laid over it with offset: -1y.
    const months = Array.from({ length: 24 }, (_, i) => ({ start: local(2025, i, 1), change: 100 + i }));
    const hass = fakeHass({ statistics: { 'sensor.e': months } });
    const range = chartWindow({ span: { length: '1y', start: 'year' } }, local(2026, 11, 6, 12));
    const d = await fetchData(hass, {
      now: { statistics: 'sensor.e', period: 'month', stat: 'change' },
      before: { statistics: 'sensor.e', period: 'month', stat: 'change', offset: '-1y' },
    }, range);
    // Last year's window is the whole of 2025; this year's data ends at now.
    assert.deepEqual([timeOf(call(hass, 0)['start_time']), timeOf(call(hass, 0)['end_time'])], [local(2026, 0, 1), local(2026, 11, 6, 12)]);
    assert.deepEqual([timeOf(call(hass, 1)['start_time']), timeOf(call(hass, 1)['end_time'])], [local(2025, 0, 1), local(2026, 0, 1)]);
    assert.deepEqual(d.before.slice(0, 3).map((r) => [r.t.getTime(), r['month'], r['year']]), [
      [local(2026, 0, 1), 'sty 2026', 2026], [local(2026, 1, 1), 'lut 2026', 2026], [local(2026, 2, 1), 'mar 2026', 2026],
    ]);
    // The same month a year apart: January 2025 on January 2026 (this fake answers every period, unfiltered).
    assert.deepEqual(d.before.slice(0, 12).map((r) => r.v), months.slice(0, 12).map((p) => p.change));
    assert.equal(d.now.find((r) => +r.t === local(2026, 0, 1))?.v, 112);
    // History resampled by months: buckets on the 1st, the state held across months without changes.
    const history = fakeHass({ history: { 'sensor.t': [{ s: '1', lu: sec(local(2025, 10, 20)) }, { s: '3', lu: sec(local(2026, 1, 10)) }] } });
    const monthly = await fetchData(history, { m: { history: 'sensor.t', resample: { every: '1mo', func: 'max' } } }, okno(local(2025, 11, 1), local(2026, 3, 1), local(2026, 5, 1)));
    assert.deepEqual(monthly.m.map((r) => [r.t.getMonth(), r.v]), [[11, 1], [0, 1], [1, 3], [2, 3]]);
    const quarters = await fetchData(history, { q: { history: 'sensor.t', resample: '3mo' } }, okno(local(2025, 9, 1), local(2026, 3, 1), local(2026, 5, 1)));
    assert.deepEqual(quarters.q.map((r) => r.t.getTime()), [local(2025, 9, 1), local(2026, 0, 1)]);
  });

  it('queries once per offset', async () => {
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '1', lu: sec(T0) }] } });
    await fetchData(hass, { a: { history: 'sensor.t' }, b: { history: 'sensor.t' }, c: { history: 'sensor.t', offset: '-1d' } }, okno(T0, T0 + H));
    assert.equal(hass.calls.length, 2);
  });
});

describe('resample', () => {
  it('carries the last state of a bucket, not its aggregate (fill: last)', async () => {
    // A washer: 5 → 1800 → 2100 → 400 → 0 W within 14 minutes, then off.
    const t0 = local(2026, 11, 5, 20);
    const states = [[0, '5'], [2, '1800'], [5, '2100'], [9, '400'], [14, '0']] as const;
    const hass = fakeHass({ history: { 'sensor.washer': states.map(([m, v]) => ({ s: v, lu: sec(t0 + m * MIN) })) } });
    const d = await fetchData(hass, { p: { history: 'sensor.washer', resample: '15min' } }, okno(t0, t0 + H));
    assert.deepEqual(rel(d.p, t0), [[0, 861], [15, 0], [30, 0], [45, 0], [60, 0]]);
    // max: the bucket shows the peak, the next ones the state it ended in
    const max = await fetchData(hass, { p: { history: 'sensor.washer', resample: { every: '15min', func: 'max' } } }, okno(t0, t0 + 30 * MIN));
    assert.deepEqual(max.p.map((r) => r.v), [2100, 0, 0]);
  });

  it('carries null when a bucket ends unavailable', async () => {
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '5', lu: sec(T0) }, { s: 'unavailable', lu: sec(T0 + 10 * MIN) }, { s: '8', lu: sec(T0 + 35 * MIN) }] } });
    const d = await fetchData(hass, { t: { history: 'sensor.t', resample: '15min' } }, okno(T0, T0 + 45 * MIN));
    assert.deepEqual(rel(d.t, T0), [[0, 5], [15, null], [30, 8], [45, 8]]);
  });

  it('aligns buckets to the local clock, days to local midnight and weeks to Monday', async () => {
    // Window start at an odd time: Tuesday 1.12 07:37 local, 16 days.
    const s = local(2026, 11, 1, 7, 37);
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '1', lu: sec(s - D) }] } });
    const cases: Record<string, [number | null, (d: Date) => boolean]> = {
      '15min': [local(2026, 11, 1, 7, 30), (d) => d.getMinutes() % 15 === 0],
      '1h': [local(2026, 11, 1, 7), (d) => d.getMinutes() === 0],
      '6h': [local(2026, 11, 1, 6), (d) => d.getHours() % 6 === 0 && d.getMinutes() === 0],
      '1d': [local(2026, 11, 1), (d) => d.getHours() === 0 && d.getMinutes() === 0],
      '1w': [local(2026, 10, 30), (d) => d.getDay() === 1 && d.getHours() === 0 && d.getMinutes() === 0],
      '7d': [local(2026, 10, 30), (d) => d.getDay() === 1 && d.getHours() === 0 && d.getMinutes() === 0],
      '2d': [null, (d) => d.getHours() === 0 && d.getMinutes() === 0],
    };
    for (const [every, [first, aligned]] of Object.entries(cases)) {
      const d = await fetchData(hass, { t: { history: 'sensor.t', resample: every } }, okno(s, s + 16 * D, s + 30 * D));
      assert.ok(d.t.length > 1, every);
      if (first !== null) assert.equal(d.t[0]?.t.getTime(), first, `${every}: first bucket ${d.t[0]?.t}`);
      for (const r of d.t) assert.ok(aligned(r.t) && r.t.getSeconds() === 0, `${every}: bucket at ${r.t}`);
    }
    // 1d: one bucket per local day, labelled with its own day
    const days = await fetchData(hass, { t: { history: 'sensor.t', resample: { every: '1d', func: 'max' } } }, okno(local(2026, 11, 1), local(2026, 11, 4), local(2026, 11, 10)));
    assert.deepEqual(days.t.map((r) => r.day), ['1.12', '2.12', '3.12']);
  });

  it('keeps local boundaries on DST days (23 or 25 hourly buckets, 6 h at 0/6/12/18)', async () => {
    const counts: number[] = [];
    for (const [y, m, dd] of DST_DATES) {
      const start = local(y, m, dd);
      const end = local(y, m, dd + 1);
      const hass = fakeHass({ history: { 'sensor.t': [{ s: '1', lu: sec(start - H) }, { s: '2', lu: sec(start + 12 * H) }] } });
      const past = (every: string): Promise<TestRow[]> => fetchData(hass, { t: { history: 'sensor.t', resample: every } }, okno(start, end, end + 5 * H)).then((d) => d.t);
      const hourly = await past('1h');
      assert.equal(hourly.length, (end - start) / H);
      assert.equal(hourly[0]?.t.getTime(), start);
      hourly.forEach((r, i) => {
        assert.equal(r.t.getMinutes(), 0);
        if (i) assert.equal(+r.t - Number(hourly[i - 1]?.t), H);
      });
      counts.push(hourly.length);
      assert.equal((await past('15min')).length, (end - start) / (15 * MIN));
      assert.deepEqual((await past('6h')).map((r) => r.t.getHours()), [0, 6, 12, 18]);
      // daily buckets over a week around the change: every one at local midnight
      const week = await fetchData(hass, { t: { history: 'sensor.t', resample: '1d' } }, okno(local(y, m, dd - 3), local(y, m, dd + 4), local(y, m, dd + 9)));
      assert.deepEqual(week.t.map((r) => r.t.getTime()), [-3, -2, -1, 0, 1, 2, 3].map((k) => local(y, m, dd + k)));
    }
    if (HAS_DST) assert.ok(counts.includes(23) && counts.includes(25), `no DST day exercised: ${counts}`);
  });

  it('stops before the bucket at the window end, unless the data ends at now', async () => {
    const s = local(2026, 11, 4);
    const e = local(2026, 11, 5);
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '1', lu: sec(s - H) }] } });
    const run = (now: number): Promise<TestRow[]> => fetchData(hass, { t: { history: 'sensor.t', resample: '1h' } }, okno(s, e, now)).then((d) => d.t);
    // a past window (yesterday): 24 buckets, none at the next midnight (outside the domain)
    const past = await run(e + 5 * H);
    assert.equal(past.length, 24);
    assert.equal(past.at(-1)?.t.getTime(), local(2026, 11, 4, 23));
    assert.equal(past.at(-1)?.day, '4.12');
    // a window ending now, exactly on a boundary: the bucket at now holds the current state
    const live = await run(e);
    assert.equal(live.length, 25);
    assert.equal(live.at(-1)?.t.getTime(), e);
    // a window ending in the future: buckets up to the one containing now
    assert.equal((await run(s + 12 * H)).at(-1)?.t.getTime(), s + 12 * H);
    assert.equal((await run(s + 12 * H + 20 * MIN)).at(-1)?.t.getTime(), s + 12 * H);
  });

  it('reduces buckets with hundreds of thousands of values', async () => {
    const n = 200000;
    const rows = Array.from({ length: n }, (_, i) => ({ s: String((i * 7919) % 1000), lu: sec(T0 + i * 10) }));
    const hass = fakeHass({ history: { 'sensor.fast': rows } });
    for (const [func, v] of [['min', 0], ['max', 999], ['sum', ((n / 1000) * 999 * 1000) / 2]] as const) {
      const d = await fetchData(hass, { x: { history: 'sensor.fast', resample: { every: '1h', func } } }, okno(T0, T0 + H, T0 + 2 * H));
      assert.deepEqual(d.x.map((r) => r.v), [v], func);
    }
  });
});

describe('dataset span and the shared history query', () => {
  it('starts each dataset at its own span, with the state at its start', async () => {
    // Hourly states 0…23 over the last day; `recent` is the last 2 h of the same entity in the same query.
    const start = T0 - 24 * H;
    const hass = fakeHass({
      history: {
        'sensor.t': Array.from({ length: 24 }, (_, i) => ({ s: String(i), lu: sec(start + i * H) })),
        'switch.x': Array.from({ length: 24 }, (_, i) => ({ s: i % 2 ? 'on' : 'off', lu: sec(start + i * H) })),
      },
    });
    const s0 = T0 - 2 * H;
    const d = await fetchData(hass, {
      all: { history: ['sensor.t', 'switch.x'] },
      recent: { history: 'sensor.t', span: '2h' },
      hourly: { history: 'sensor.t', span: '2h', resample: '1h' },
      on: { history: 'switch.x', span: '2h', as: 'intervals' },
    }, okno(start, T0));
    assert.equal(hass.calls.length, 1);
    assert.equal(timeOf(call(hass, 0)['start_time']), start);
    assert.deepEqual(d.recent.map((r) => [(+r.t - s0) / H, r.v]), [[0, 22], [1, 23], [2, 23]]);
    assert.deepEqual(d.hourly.map((r) => [(+r.t - s0) / H, r.v]), [[0, 22], [1, 23], [2, 23]]);
    assert.deepEqual(d.on.map((r) => [(+r.start - s0) / H, (+r.end - s0) / H]), [[1, 2]]);
    assert.equal(d.all.filter((r) => r.entity === 'sensor.t').length, 25);
  });

  it('measures a dataset span back from the data end (now), not from a future window end', async () => {
    const now = local(2026, 11, 5, 14, 37);
    const range = chartWindow({ span: { length: '24h', start: 'day' } }, now);
    assert.deepEqual([range.start, range.end], [local(2026, 11, 5), local(2026, 11, 6)]);
    const history = (msg: Message): Record<string, Recorded[]> => ({
      'sensor.t': [{ s: '1', lu: sec(timeOf(msg['start_time'])) }, { s: '2', lu: sec(now - 3 * H) }, { s: '3', lu: sec(now - H) }],
    });
    const calls: Message[] = [];
    const hass: RecordingHass = { states: {}, calls, async callWS(msg) { calls.push(msg); return history(msg); } };
    const expected = [[-6, 1], [-3, 2], [-1, 3], [0, 3]];
    const alone = await fetchData(hass, { last6h: { history: 'sensor.t', span: '6h' } }, range);
    assert.deepEqual(alone.last6h.map((r) => [(+r.t - now) / H, r.v]), expected);
    assert.equal(timeOf(call(hass, 0)['start_time']), now - 6 * H);
    const both = await fetchData(hass, { all: { history: 'sensor.t' }, last6h: { history: 'sensor.t', span: '6h' } }, range);
    assert.deepEqual(both.last6h.map((r) => [(+r.t - now) / H, r.v]), expected);
    assert.ok(both.all.every((r) => +r.t <= now));
  });

  it('matches the full dataset of the realistic fake hass', async () => {
    const now = local(2026, 11, 6, 14, 45);
    const hass = createFakeHass({ now });
    const range = chartWindow({ span: '24h' }, now);
    const d = await fetchData(hass, {
      all: { history: 'sensor.house_power' },
      recent: { history: 'sensor.house_power', span: '2h' },
      quarters: { history: 'sensor.house_power', span: '2h', resample: '15min' },
    }, range);
    const s0 = now - 2 * H;
    const times = d.recent.map((r) => r.t.getTime());
    assert.equal(times[0], s0);
    assert.equal(times.at(-1), now);
    assert.ok(times.every((t, i) => !i || t > Number(times[i - 1])), 'strictly increasing');
    // the state at s0 is the last state of the full dataset at or before s0
    const before = d.all.filter((r) => +r.t <= s0).at(-1);
    assert.equal(d.recent[0]?.v, before?.v);
    assert.deepEqual(d.recent.slice(1, -1).map((r) => r.v), d.all.filter((r) => +r.t > s0 && +r.t < now).map((r) => r.v));
    assert.equal(d.quarters[0]?.t.getTime(), s0);
    assert.equal(d.quarters.length, 9);
  });
});

describe('raw history ends at the data end', () => {
  it('adds the last state at the window end, or at now when the window ends in the future', async () => {
    const hass = fakeHass({ history: { 'sensor.t': [{ s: '20', lu: sec(T0 - 5 * H) }, { s: '21', lu: sec(T0 + 10 * MIN) }] } });
    const past = await fetchData(hass, { t: { history: 'sensor.t' } }, okno(T0, T0 + 3 * H, T0 + 5 * H));
    assert.deepEqual(past.t.map((r) => [(+r.t - T0) / MIN, r.v]), [[0, 20], [10, 21], [180, 21]]);
    const future = await fetchData(hass, { t: { history: 'sensor.t', transform: 'v * 10' } }, okno(T0, T0 + 3 * H, T0 + H));
    assert.deepEqual(future.t.map((r) => [(+r.t - T0) / MIN, r.v]), [[0, 200], [10, 210], [60, 210]]);
  });

  it('does not extend a gap, and shifts the end of an offset dataset', async () => {
    const gap = fakeHass({ history: { 'sensor.t': [{ s: '1', lu: sec(T0) }, { s: 'unavailable', lu: sec(T0 + 10 * MIN) }] } });
    const d = await fetchData(gap, { t: { history: 'sensor.t' } }, okno(T0, T0 + H));
    assert.deepEqual(d.t.map((r) => [(+r.t - T0) / MIN, r.v]), [[0, 1], [10, null]]);
    const offset = fakeHass({ history: { 'sensor.t': [{ s: '3', lu: sec(T0 - 24 * H + 10 * MIN) }] } });
    const w = await fetchData(offset, { w: { history: 'sensor.t', offset: '-1d' } }, okno(T0, T0 + H));
    assert.deepEqual(w.w.map((r) => [(+r.t - T0) / MIN, r.v]), [[10, 3], [60, 3]]);
  });
});

describe('intervals', () => {
  it('starts a new interval when the state changes between two matching states', async () => {
    const hass = fakeHass({
      history: { 'climate.x': [{ s: 'off', lu: sec(T0) }, { s: 'heat', lu: sec(T0 + 10 * MIN) }, { s: 'heat', lu: sec(T0 + 15 * MIN) }, { s: 'cool', lu: sec(T0 + 20 * MIN) }, { s: 'off', lu: sec(T0 + 30 * MIN) }, { s: 'cool', lu: sec(T0 + 40 * MIN) }] },
    });
    const d = await fetchData(hass, { m: { history: 'climate.x', as: 'intervals', when: ['heat', 'cool'] } }, okno(T0, T0 + H));
    assert.deepEqual(d.m.map((r) => [(+r.start - T0) / MIN, (+r.end - T0) / MIN, r.state]), [[10, 20, 'heat'], [20, 30, 'cool'], [40, 60, 'cool']]);
  });

  it('reads when: true / false (unquoted on / off in a YAML-mode dashboard) as on / off', async () => {
    const hass = fakeHass({ history: { 'switch.x': [{ s: 'on', lu: sec(T0) }, { s: 'off', lu: sec(T0 + 20 * MIN) }] } });
    const on = await fetchData(hass, { m: { history: 'switch.x', as: 'intervals', when: true } }, okno(T0, T0 + H));
    assert.deepEqual(on.m.map((r) => [(+r.start - T0) / MIN, (+r.end - T0) / MIN, r.state]), [[0, 20, 'on']]);
    const off = await fetchData(hass, { m: { history: 'switch.x', as: 'intervals', when: [false] } }, okno(T0, T0 + H));
    assert.deepEqual(off.m.map((r) => [(+r.start - T0) / MIN, (+r.end - T0) / MIN, r.state]), [[20, 60, 'off']]);
  });
});

describe('wide rows', () => {
  it('carries the last state of each column into rows from the other columns', async () => {
    const hass = fakeHass({
      history: {
        'sensor.pv': [{ s: '0', lu: sec(T0) }, { s: '1', lu: sec(T0 + 60 * MIN) }],
        'sensor.house': [{ s: '5', lu: sec(T0 + 10 * MIN) }, { s: 'unavailable', lu: sec(T0 + 70 * MIN) }],
      },
    });
    const d = await fetchData(hass, { m: { history: { pv: 'sensor.pv', house: 'sensor.house' } } }, okno(T0, T0 + 2 * H, T0 + 5 * H));
    assert.deepEqual(d.m.map((r) => [(+r.t - T0) / MIN, r['pv'], r['house']]), [[0, 0, undefined], [10, 0, 5], [60, 1, 5], [70, 1, null], [120, 1, null]]);
  });

  it('does not invent missing statistics periods', async () => {
    const hass = fakeHass({ statistics: { 'sensor.a': [{ start: T0, mean: 1 }, { start: T0 + H, mean: 2 }], 'sensor.b': [{ start: T0, mean: 5 }] } });
    const d = await fetchData(hass, { s: { statistics: { a: 'sensor.a', b: 'sensor.b' } } }, okno(T0, T0 + 2 * H));
    assert.deepEqual(d.s.map((r) => [(+r.t - T0) / H, r['a'], r['b']]), [[0, 1, 5], [1, 2, undefined]]);
  });
});

describe('statistics', () => {
  it('maps statistics with names, transform and offset', async () => {
    const hass = fakeHass({
      statistics: {
        'sensor.cost': [{ start: T0 - 24 * H, change: 10 }, { start: T0, change: 12 }],
        'sensor.comp': [{ start: T0, change: 0.5 }],
      },
    });
    const d = await fetchData(
      hass,
      { k: { statistics: ['sensor.cost', 'sensor.comp'], period: 'day', stat: 'change', names: { 'sensor.cost': 'bought', 'sensor.comp': 'sold' } } },
      okno(T0 - 2 * 24 * H, T0 + H),
    );
    assert.deepEqual(d.k.map((r) => [r.series, r.v]), [['bought', 10], ['bought', 12], ['sold', 0.5]]);
    assert.equal(call(hass, 0)['period'], 'day');
    assert.deepEqual(call(hass, 0)['types'], ['change']);
  });

  it('shifts statistics by offset', async () => {
    const hass = fakeHass({ statistics: { 'sensor.x': [{ start: T0 - 24 * H, mean: 5 }] } });
    const d = await fetchData(hass, { s: { statistics: 'sensor.x', offset: '-1d' } }, okno(T0 - H, T0 + H));
    assert.equal(d.s[0]?.t.getTime(), T0);
  });

  it('fetches statistics in parallel with each other and with history', async () => {
    let inFlight = 0;
    let most = 0;
    const hass: Hass = {
      states: {},
      async callWS() {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        inFlight -= 1;
        return {};
      },
    };
    const d = await fetchData(hass, { a: { statistics: 'sensor.a' }, b: { statistics: 'sensor.b', period: 'day' }, h: { history: 'sensor.h' } }, okno(T0, T0 + H));
    assert.equal(most, 3);
    assert.deepEqual(d, { a: [], b: [], h: [] });
  });
});

describe('live updates (advanceRecorded)', () => {
  const S = local(2026, 11, 5);
  const history = (states: [number, string, Record<string, unknown>?][]): Recorded[] => states.map(([h, s, a]) => ({ s, lu: sec(S + h * H), ...(a ? { a } : {}) }));
  const config: Record<string, DatasetConfig> = {
    t: { history: 'sensor.t' },
    goal: { history: 'climate.x', attribute: 'temperature' },
    before: { history: 'sensor.y', offset: '-1d' },
    e: { statistics: 'sensor.e', period: 'hour' },
  };
  const deps = { entities: homeAssistantEntities({ states: {} }), labels: PL, transforms: tanstackTransforms };
  async function recorded() {
    const hass = fakeHass({
      history: {
        'sensor.t': history([[0, '1'], [1, '2'], [2, '3']]),
        'climate.x': history([[0, 'heat', { temperature: 21 }]]),
        'sensor.y': history([[-24, '5']]),
      },
      statistics: { 'sensor.e': [0, 1, 2].map((h) => ({ start: S + h * H, mean: h })) },
    });
    return fetchRecorded(config, okno(S, S + 3 * H), homeAssistantHistory(hass));
  }
  const live = (entity: string, h: number, state: string, attributes?: Record<string, unknown>): LiveState => ({ entity, state: { time: S + h * H, state, attributes } });

  it('appends newer states of entities read without an offset, and drops what no longer matters', async () => {
    const r = await recorded();
    const next = advanceRecorded(config, r, okno(S + 1.5 * H, S + 4.5 * H), [
      live('sensor.t', 1.8, '9'), // not newer than the last recorded state (2 h)
      live('sensor.t', 3.5, '4'),
      live('sensor.t', 3.6, '4'), // the same state again
      live('sensor.t', 4, '6'),
      live('sensor.y', 4, '7'), // read only with an offset
      live('sensor.e', 4, '8'), // statistics only
      live('climate.x', 3.5, 'heat', { temperature: 21, hvac: 'on' }), // nothing read changed
      live('climate.x', 4, 'heat', { temperature: 22 }),
    ]);
    const answer = next.histories.get(durationKey(NO_DURATION)) ?? {};
    assert.deepEqual(answer['sensor.t']?.map((x) => [(x.time - S) / H, x.state]), [[1, '2'], [2, '3'], [3.5, '4'], [4, '6']], 'from the state at the window start');
    assert.deepEqual(answer['climate.x']?.map((x) => [(x.time - S) / H, x.attributes?.['temperature']]), [[0, 21], [4, 22]]);
    assert.equal(answer['sensor.y'], undefined);
    assert.equal(next.histories.get(durationKey({ months: 0, ms: -D })), r.histories.get(durationKey({ months: 0, ms: -D })), 'the offset answer as it was');
    assert.equal(next.statistics, r.statistics);
    assert.equal(r.histories.get(durationKey(NO_DURATION))?.['sensor.t']?.length, 3, 'the answer it started from is unchanged');
    // Rows over the new window: the new states, statistics periods that ended before the window dropped.
    const rows = buildDatasets(config, next, deps) as Record<string, TestRow[]>;
    assert.deepEqual(rows['t']?.map((x) => [(+x.t - S) / H, x.v]), [[1.5, 2], [2, 3], [3.5, 4], [4, 6], [4.5, 6]]);
    assert.deepEqual(rows['goal']?.at(-2)?.v, 22);
    assert.deepEqual(rows['e']?.map((x) => (+x.t - S) / H), [1, 2]);
  });
});

describe('rows', () => {
  it('passes literal rows through', async () => {
    const d = await fetchData(fakeHass(), { r: { rows: [{ low: 40, high: 55 }] } }, okno(T0, T0 + H));
    assert.deepEqual(d.r, [{ low: 40, high: 55 }]);
  });
});

describe('list datasets', () => {
  // Hourly prices as a Nordpool-style sensor keeps them: today and tomorrow, {start, end, value} with offsets.
  const isoLocal = (t: number): string => {
    const d = new Date(t);
    const off = -d.getTimezoneOffset();
    const pad = (n: number): string => String(Math.abs(Math.trunc(n))).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
  };
  const DAY0 = local(2026, 11, 6);
  const day = (start: number): { start: string; end: string; value: number }[] => Array.from({ length: 24 }, (_, h) => ({
    start: isoLocal(start + h * H), end: isoLocal(start + (h + 1) * H), value: 0.1 + h / 100,
  }));
  const priceStates = (tomorrow: unknown = day(DAY0 + D)): TestHass['states'] => ({
    'sensor.price': { state: '0.2', attributes: { friendly_name: 'Price', unit_of_measurement: 'EUR/kWh', raw_today: day(DAY0), raw_tomorrow: tomorrow } },
  });

  it('reads the attributes in order, into the future, without a history query', async () => {
    const hass = fakeHass({ states: priceStates() });
    // Today and tomorrow, at 14:45 today: the window reaches 33 h past now.
    const range = chartWindow({ span: { length: '48h', start: 'day' } }, DAY0 + 14.75 * H);
    const d = await fetchData(hass, { p: { list: 'sensor.price', attribute: ['raw_today', 'raw_tomorrow'], fields: { t: 'start', v: 'value' } } }, range);
    assert.equal(hass.calls.length, 0);
    assert.equal(d.p.length, 48);
    assert.deepEqual(d.p.slice(0, 2).map((r) => [(+r.t - DAY0) / H, r.v, r.hour, r.series, r.entity]), [[0, 0.1, 0, 'Price', 'sensor.price'], [1, 0.11, 1, 'Price', 'sensor.price']]);
    assert.equal(+(d.p.at(-1)?.t ?? 0), DAY0 + D + 23 * H);
    assert.equal(d.p.at(-1)?.day, '7.12');
    assert.equal(typeof d.p[0]?.['end'], 'string', 'unmapped keys are copied as they are');
    // Tomorrow not published yet: today only.
    const before = await fetchData(fakeHass({ states: priceStates(null) }), { p: { list: 'sensor.price', attribute: ['raw_today', 'raw_tomorrow'], fields: { t: 'start', v: 'value' } } }, range);
    assert.equal(before.p.length, 24);
  });

  it('clips to the window by t, or by the [start, end) interval when both are mapped', async () => {
    const hass = fakeHass({ states: priceStates() });
    const range = chartWindow({ span: '24h' }, DAY0 + 30.5 * H); // 6:30 yesterday → 6:30 tomorrow
    const byT = await fetchData(hass, { p: { list: 'sensor.price', attribute: ['raw_today', 'raw_tomorrow'], fields: { t: 'start', v: 'value' } } }, range);
    assert.deepEqual([(+(byT.p[0]?.t ?? 0) - DAY0) / H, (+(byT.p.at(-1)?.t ?? 0) - DAY0) / H], [7, 30]);
    const byInterval = await fetchData(hass, { p: { list: 'sensor.price', attribute: ['raw_today', 'raw_tomorrow'], fields: { t: 'start', start: 'start', end: 'end', v: 'value' } } }, range);
    assert.deepEqual([(+(byInterval.p[0]?.t ?? 0) - DAY0) / H, (+(byInterval.p.at(-1)?.t ?? 0) - DAY0) / H], [6, 30]);
    assert.ok(byInterval.p.every((r) => r.start instanceof Date && r.end instanceof Date));
  });

  it('takes a dataset offset, span, transform, filter and names, like other datasets', async () => {
    const hass = fakeHass({ states: priceStates() });
    const range = chartWindow({ span: { length: '24h', start: 'day', offset: '+1d' } }, DAY0 + 14 * H); // tomorrow
    const d = await fetchData(hass, {
      today: { list: 'sensor.price', attribute: 'raw_today', fields: { t: 'start', v: 'value' }, offset: '-1d', transform: 'v * 100', filter: 'v >= 30', names: { 'sensor.price': 'today' } },
      last: { list: 'sensor.price', attribute: 'raw_tomorrow', fields: { t: 'start', v: 'value' }, span: '3h' },
    }, range);
    assert.deepEqual(d.today.map((r) => (+r.t - DAY0 - D) / H), Array.from({ length: 4 }, (_, i) => 20 + i), 'laid over tomorrow, 30 and more');
    assert.ok(Math.abs(Number(d.today[0]?.v) - 30) < 1e-9);
    assert.equal(d.today[0]?.series, 'today');
    // A span counts back from the window end (lists are not capped at now).
    assert.deepEqual(d.last.map((r) => (+r.t - DAY0 - D) / H), [21, 22, 23]);
  });

  it('reads object maps and local times without offset, and several entities as series', async () => {
    const hass = fakeHass({
      states: {
        'sensor.spot': { state: '1', attributes: { friendly_name: 'Spot', prices: { [isoLocal(DAY0 + 10 * H)]: 512, [isoLocal(DAY0 + 11 * H)]: 498 } } },
        'sensor.tariff': { state: '1', attributes: { prices: [{ dtime: '2026-12-06 00:15:00', price: 776.43 }, { dtime: '2026-12-06 00:30:00', price: 760 }] } },
      },
    });
    const range = chartWindow({ span: { length: '24h', start: 'day' } }, DAY0 + 12 * H);
    const d = await fetchData(hass, {
      spot: { list: 'sensor.spot', attribute: 'prices' },
      both: { list: ['sensor.spot', 'sensor.tariff'], attribute: 'prices', fields: { v: '= d.v ?? d.price', t: '= d.t ?? d.dtime' } },
    }, range);
    assert.deepEqual(d.spot.map((r) => [(+r.t - DAY0) / H, r.v]), [[10, 512], [11, 498]]);
    assert.deepEqual(d.both.map((r) => [r.series, (+r.t - DAY0) / H, r.v]), [['Spot', 10, 512], ['Spot', 11, 498], ['sensor.tariff', 0.25, 776.43], ['sensor.tariff', 0.5, 760]]);
  });
});

describe('state datasets', () => {
  const NOW = local(2026, 11, 6, 14, 30);
  const states: TestHass['states'] = {
    'sensor.forecast': {
      state: '412.5',
      attributes: { friendly_name: 'Forecast', unit_of_measurement: 'kWh', expected_by: '2026-12-31', state: 'shadowed' },
      last_changed: new Date(local(2026, 11, 1, 8)).toISOString(),
      last_updated: new Date(local(2026, 11, 6, 14)).toISOString(),
    } as NonNullable<TestHass['states']>[string],
    'binary_sensor.door': { state: 'on', attributes: { friendly_name: 'Door' } },
  };
  const build = <K extends string>(data: Record<K, DatasetConfig>, range = chartWindow({ span: { length: '1y', end: 'month' } }, NOW)) => buildDatasets(data, { window: range, histories: new Map(), statistics: new Map() }, {
    entities: homeAssistantEntities({ states: states as Hass['states'] }), labels: PL, transforms: tanstackTransforms,
  }) as Record<K, TestRow[]>;

  it('gives one row per entity from its current state, at now, with every attribute', () => {
    const d = build({ s: { state: ['sensor.forecast', 'binary_sensor.door', 'sensor.missing'] } });
    assert.equal(d.s.length, 2, 'no row for an entity without a state');
    const [forecast, door] = d.s;
    assert.equal(forecast?.t.getTime(), NOW);
    assert.deepEqual([forecast?.v, forecast?.state, forecast?.['month'], forecast?.series, forecast?.entity], [412.5, '412.5', 'gru 2026', 'Forecast', 'sensor.forecast']);
    assert.equal((forecast?.['last_changed'] as Date).getTime(), local(2026, 11, 1, 8));
    assert.equal((forecast?.['last_updated'] as Date).getTime(), local(2026, 11, 6, 14));
    assert.deepEqual([forecast?.['expected_by'], forecast?.['unit_of_measurement']], ['2026-12-31', 'kWh']);
    assert.deepEqual([door?.v, door?.state, door?.['last_changed']], [null, 'on', null], 'a text state is no number; no times known');
  });

  it('maps fields, transforms v, and has no row in a window that ended before now', () => {
    const d = build({ s: { state: 'sensor.forecast', fields: { v: '= Number(d.state) / 1000', by: 'expected_by' }, transform: 'v * 2' } });
    assert.deepEqual([d.s[0]?.v, d.s[0]?.['by']], [0.825, '2026-12-31']);
    assert.deepEqual(build({ s: { state: 'sensor.forecast' } }, chartWindow({ span: { length: '24h', start: 'day', offset: '-1d' } }, NOW)), { s: [] });
  });
});

describe('hass and range in dataset expressions', () => {
  it('gives transform, fields and filter the current states and the window', () => {
    const NOW = local(2026, 11, 6, 14, 30);
    const range = chartWindow({ span: '24h' }, NOW);
    const entities = homeAssistantEntities({ states: { 'sensor.forecast': { state: '41.25', attributes: {} } } as unknown as Hass['states'] });
    const build = (data: Record<string, DatasetConfig>, hass?: unknown) => buildDatasets(data, { window: range, histories: new Map(), statistics: new Map() }, {
      hass, entities, labels: PL, transforms: tanstackTransforms,
    }) as Record<string, TestRow[]>;
    const hass = { states: { 'input_number.factor': { state: '10' }, 'input_number.limit': { state: '400' } } };
    const d = build({
      s: { state: 'sensor.forecast', transform: "v * Number(hass.states['input_number.factor'].state)", fields: { span: '= range.end - range.start' } },
      over: { from: 's', filter: "d.v > Number(hass.states['input_number.limit'].state) && +d.t === range.now" },
    }, hass);
    assert.deepEqual([d.s?.[0]?.v, d.s?.[0]?.['span']], [412.5, 24 * H]);
    assert.equal(d.over?.length, 1);
    // Without a card there is no hass: an expression reading it fails with its snippet.
    assert.throws(() => build({ s: { state: 'sensor.forecast', filter: "hass.states['input_number.limit']" } }), TypeError);
  });
});

describe('forecast datasets', () => {
  const NOW = local(2026, 11, 6, 14, 30);
  const hourly = [0, 1, 2].map((h) => ({ datetime: new Date(local(2026, 11, 6, 15 + h)).toISOString(), temperature: 3 - h, condition: 'cloudy', precipitation: 0 }));
  const daily = [0, 1].map((k) => ({ datetime: new Date(local(2026, 11, 6 + k)).toISOString(), temperature: 5 + k, templow: -1 - k }));
  const forecasts: ForecastLookup = (entity, type) => (entity !== 'weather.home' ? undefined : type === 'daily' ? daily : type === 'hourly' ? hourly : undefined);
  const range = chartWindow({ span: { length: '48h', start: 'day' } }, NOW);
  const build = <K extends string>(data: Record<K, DatasetConfig>, lookup?: ForecastLookup) => buildDatasets(data, { window: range, histories: new Map(), statistics: new Map() }, {
    entities: homeAssistantEntities({ states: { 'weather.home': { state: 'cloudy', attributes: { friendly_name: 'Home' } } } }),
    labels: PL, transforms: tanstackTransforms, forecasts: lookup,
  }) as Record<K, TestRow[]>;

  it('makes rows of the latest forecast: t from datetime, every key copied, derived fields, no v unless mapped', () => {
    const d = build({ h: { forecast: 'weather.home' }, t: { forecast: 'weather.home', type: 'hourly', fields: { v: 'temperature' } }, d: { forecast: 'weather.home', type: 'daily' } }, forecasts);
    assert.deepEqual(d.h.map((r) => [r.hour, r['temperature'], r['condition'], r.series, 'v' in r]), [[15, 3, 'cloudy', 'Home', false], [16, 2, 'cloudy', 'Home', false], [17, 1, 'cloudy', 'Home', false]]);
    assert.equal(d.h[0]?.['datetime'], hourly[0]?.datetime);
    assert.deepEqual(d.t.map((r) => r.v), [3, 2, 1]);
    assert.deepEqual(d.d.map((r) => [r.day, r['temperature'], r['templow']]), [['6.12', 5, -1], ['7.12', 6, -2]]);
  });

  it('ends before the window end: a forecast at midnight after the window belongs to the next one', () => {
    const three = [0, 1, 2].map((k) => ({ datetime: new Date(local(2026, 11, 6 + k)).toISOString(), temperature: 5 + k }));
    const d = build({ d: { forecast: 'weather.home', type: 'daily' } }, (entity, type) => (entity === 'weather.home' && type === 'daily' ? three : undefined));
    assert.deepEqual(d.d.map((r) => r.day), ['6.12', '7.12']);
  });

  it('has no rows before the first forecast arrives', () => {
    assert.deepEqual(build({ h: { forecast: 'weather.home' } }), { h: [] });
    assert.deepEqual(build({ h: { forecast: 'weather.cabin' } }, forecasts), { h: [] });
  });
});

describe('pipeline and derived datasets', () => {
  // Hourly states 0…47 over two days from Saturday 2026-12-05 00:00.
  const S = local(2026, 11, 5);
  const hourlyHass = (): RecordingHass => fakeHass({
    history: { 'sensor.t': Array.from({ length: 48 }, (_, i) => ({ s: String(i % 24), lu: sec(S + i * H) })) },
    states: { 'sensor.t': { attributes: { friendly_name: 'Bedroom' } } },
  });
  const range = okno(S, S + 48 * H, S + 48 * H);

  it('runs the steps after filter, a duration size at the resample step', async () => {
    const d = await fetchData(hourlyHass(), {
      t: {
        history: 'sensor.t', resample: '1h', filter: 'd.hour >= 1',
        pipeline: [{ rollingWindow: { size: '2h', outputs: { avg2: { value: 'v', reduce: 'mean' } } } }, { select: { select: 'max', value: 'avg2', by: 'date' } }],
      },
    }, range);
    // 1…23 per day after the filter; the 2-hour mean peaks at 22.5 (22 and 23) each day.
    assert.deepEqual(d.t.map((r) => [r.day, r.hour, r['avg2']]), [['5.12', 23, 22.5], ['6.12', 23, 22.5]]);
  });

  it('derives a dataset from the final rows of another, which marks may still use', async () => {
    const hass = hourlyHass();
    const d = await fetchData(hass, {
      histogram: { from: 'base', filter: 'd.share > 0', pipeline: [{ binX: { value: 'v', thresholds: [0, 6, 12, 18, 24], outputs: { count: { reduce: 'count' } } } }], unit: 'h' },
      base: { history: 'sensor.t', resample: '1h', pipeline: [{ normalize: { value: '= d.v + 1', by: 'date', as: 'share' } }] },
      typical: { from: 'base', pipeline: [{ groupBy: { by: 'hour', outputs: { mean: { value: 'v', reduce: 'mean' }, n: { reduce: 'count' } } } }] },
    }, range);
    assert.equal(hass.calls.length, 1, 'derived datasets query nothing');
    assert.deepEqual(Object.keys(d), ['histogram', 'base', 'typical'], 'keys in config order');
    assert.equal(d.base.length, 49);
    assert.ok(d.base.every((r) => typeof r['share'] === 'number'), 'the base pipeline ran before the derived ones');
    // 0…23 twice, and the bucket at the window end (now) holding 23; the filter runs on the base's `share`.
    assert.deepEqual(d.histogram.map((r) => [r['x1'], r['x2'], r['count']]), [[0, 6, 12], [6, 12, 12], [12, 18, 12], [18, 24, 13]]);
    assert.equal(d.typical.length, 24);
    assert.deepEqual([d.typical[0]?.['hour'], d.typical[0]?.['mean'], d.typical[0]?.['n']], [0, 23 / 3, 3]);
  });

  it('combines several datasets in order, each row with its dataset, a series they share told apart', async () => {
    const hass = hourlyHass();
    const d = await fetchData(hass, {
      today: { history: 'sensor.t', resample: '1h', span: '24h' },
      yesterday: { history: 'sensor.t', resample: '1h', span: '24h', offset: '-1d' },
      goal: { rows: [{ hour: 0, v: 5, series: 'Goal' }] },
      both: { from: ['today', 'yesterday', 'goal'], filter: 'd.hour < 2' },
      peaks: { from: ['yesterday', 'today'], pipeline: [{ select: { select: 'max', value: 'v', by: 'dataset' } }] },
    }, range);
    assert.equal(hass.calls.length, 2, 'one history query per offset, none for the combined datasets');
    // Today's last row is the bucket at now (midnight, hour 0); yesterday's data ends a day before.
    assert.deepEqual(d.both.map((r) => [r['dataset'], r.series, r.hour]), [
      ['today', 'Bedroom · today', 0], ['today', 'Bedroom · today', 1], ['today', 'Bedroom · today', 0],
      ['yesterday', 'Bedroom · yesterday', 0], ['yesterday', 'Bedroom · yesterday', 1], ['goal', 'Goal', 0],
    ]);
    // The datasets keep their own rows.
    assert.ok(d.today.every((r) => r.series === 'Bedroom' && !('dataset' in r)));
    // The pipeline runs over the combined rows: the peak of each.
    assert.deepEqual(d.peaks.map((r) => [r['dataset'], r.v]), [['yesterday', 23], ['today', 23]]);
  });

  it('a derived dataset takes the row step of its base for durations, and chains', async () => {
    const d = await fetchData(hourlyHass(), {
      a: { history: 'sensor.t', resample: '1h' },
      b: { from: 'a' },
      c: { from: 'b', pipeline: [{ rollingWindow: { size: '24h', partial: false, outputs: { day: { value: 'v', reduce: 'mean' } } } }] },
    }, range);
    assert.equal(d.c.length, 49 - 23);
    assert.equal(d.c[0]?.['day'], 11.5);
  });

  it('gives rows a step makes with a t their derived fields (shared Date objects), keeping outputs of those names', async () => {
    const d = await fetchData(hourlyHass(), {
      days: { history: 'sensor.t', resample: '1h', pipeline: [{ groupBy: { by: { t: 'date' }, outputs: { max: { value: 'v', reduce: 'max' } } } }] },
      raw: { history: 'sensor.t', resample: '1h' },
    }, range);
    assert.deepEqual(d.days.map((r) => [r.day, r.weekday, r.hour, r['max']]), [['5.12', 'sob.', 0, 23], ['6.12', 'niedz.', 0, 23], ['7.12', 'pon.', 0, 23]]);
    assert.equal(d.days[1]?.t, d.raw[24]?.t, 'the same Date object as other datasets at that instant');
  });

  it('names the dataset and the step when a step fails', async () => {
    const run = (pipeline: unknown) => fetchData(hourlyHass(), { t: { history: 'sensor.t', pipeline } as DatasetConfig }, range);
    await assert.rejects(run([{ binX: { value: 'v', thresholds: -1 } }]), /^Error: dataset "t", pipeline step 1: binX: bin: thresholds must be a positive finite number$/);
    await assert.rejects(run([{ select: { select: 'first' } }, { rank: { value: '= d.no.such' } }]), /^Error: dataset "t", pipeline step 2: rank: Cannot read properties of undefined/);
    await assert.rejects(run([{ rollingWindow: { size: '3h', outputs: { a: { value: 'v', reduce: 'mean' } } } }]), /dataset "t", pipeline step 1: rollingWindow: size "3h" needs rows at a fixed step/);
    await assert.rejects(run([{ cumulative: { outputs: { source: { value: 'v', reduce: 'sum' } } } }]), /pipeline step 1: cumulative: cumulative: output name "source" is reserved/);
  });

  it('rejects datasets deriving from each other when loading an unchecked config', async () => {
    await assert.rejects(fetchData(fakeHass(), { a: { from: 'b' }, b: { from: 'a' } }, range), /datasets derive from each other: a → b → a/);
  });
});
