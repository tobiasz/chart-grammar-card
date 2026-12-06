// Durations and chart windows across DST changes. npm test runs this in Europe/Warsaw, America/New_York and
// Asia/Kolkata; expectations are local wall-clock times, so they hold in every zone and fail on millisecond
// arithmetic in the zones with DST.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDuration, chartWindow, parseDuration, parseOffset } from '../../src/domain/time.ts';

const MIN = 6e4;
const H = 36e5;
const D = 864e5;
// 2026 DST changes: US (8.03, 1.11) and EU (29.03, 25.10). Each zone with DST has a 23 h and a 25 h day here.
const DST_DATES = [[2026, 2, 8], [2026, 2, 29], [2026, 9, 25], [2026, 10, 1]] as const;
const HAS_DST = new Date(2026, 0, 1).getTimezoneOffset() !== new Date(2026, 6, 1).getTimezoneOffset();
const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m, d, h, min).getTime();

describe('duration parsing', () => {
  it('parses durations', () => {
    assert.equal(parseDuration('15min', 0), 15 * MIN);
    assert.equal(parseDuration('24h', 0), 24 * H);
    assert.equal(parseDuration('7d', 0), 7 * 24 * H);
    assert.equal(parseDuration('nonsense', 42), 42);
  });
  it('parses signed offsets', () => {
    assert.equal(parseOffset('-1d'), -24 * H);
    assert.equal(parseOffset('+2h'), 2 * H);
    assert.equal(parseOffset('30min'), 30 * MIN);
    assert.equal(parseOffset(undefined), 0);
  });
});

describe('addDuration', () => {
  it('moves whole days by the calendar and shorter durations by milliseconds', () => {
    for (const [y, m, d] of DST_DATES) {
      assert.equal(addDuration(local(y, m, d, 15), D), local(y, m, d + 1, 15));
      assert.equal(addDuration(local(y, m, d + 1, 15), -D), local(y, m, d, 15));
      assert.equal(addDuration(local(y, m, d - 3, 9, 30), 7 * D), local(y, m, d + 4, 9, 30));
      assert.equal(addDuration(local(y, m, d), 6 * H), local(y, m, d) + 6 * H);
      assert.equal(addDuration(local(y, m, d), 36 * H), local(y, m, d) + 36 * H);
    }
    assert.equal(addDuration(1000, 0), 1000);
    assert.equal(addDuration(1000, 90 * MIN), 1000 + 90 * MIN);
  });
});

describe('chartWindow across DST', () => {
  it('{length: 24h, start: day} and {length: 24h, end: day} cover the local day (23, 24 or 25 h)', () => {
    const lengths: number[] = [];
    for (const [y, m, d] of DST_DATES) {
      const now = local(y, m, d, 15);
      for (const span of [{ length: '24h', start: 'day' }, { length: '24h', end: 'day' }, { length: '1d', start: 'day' }] as const) {
        const w = chartWindow({ span }, now);
        assert.equal(w.start, local(y, m, d), JSON.stringify(span));
        assert.equal(w.end, local(y, m, d + 1), JSON.stringify(span));
        lengths.push((w.end - w.start) / H);
      }
    }
    if (HAS_DST) assert.ok(lengths.includes(23) && lengths.includes(25), `no DST day exercised: ${lengths}`);
  });

  it('{7d | 30d, end: day} starts at local midnight in the weeks after a DST change', () => {
    for (const [y, m, d] of DST_DATES) {
      const now = local(y, m, d + 3, 15);
      const week = chartWindow({ span: { length: '7d', end: 'day' } }, now);
      assert.deepEqual([week.start, week.end], [local(y, m, d - 3), local(y, m, d + 4)]);
      const weeks = chartWindow({ span: { length: '2w', end: 'day' } }, now);
      assert.equal(weeks.start, local(y, m, d + 4 - 14));
      const month = chartWindow({ span: { length: '30d', end: 'day' } }, local(y, m, d + 20, 8));
      assert.deepEqual([month.start, month.end], [local(y, m, d + 21 - 30), local(y, m, d + 21)]);
    }
  });

  it('offset -1d is the previous local day, not 24 h earlier', () => {
    for (const [y, m, d] of DST_DATES) {
      const w = chartWindow({ span: { length: '24h', start: 'day', offset: '-1d' } }, local(y, m, d + 1, 15));
      assert.deepEqual([w.start, w.end], [local(y, m, d), local(y, m, d + 1)]);
      const lastWeek = chartWindow({ span: { length: '24h', start: 'day', offset: '-7d' } }, local(y, m, d + 3, 15));
      assert.deepEqual([lastWeek.start, lastWeek.end], [local(y, m, d - 4), local(y, m, d - 3)]);
    }
  });

  it('a rolling window of whole days keeps the wall-clock time; sub-day lengths stay in milliseconds', () => {
    for (const [y, m, d] of DST_DATES) {
      const now = local(y, m, d, 15, 37);
      const rolling = chartWindow({ span: '7d' }, now);
      assert.deepEqual([rolling.start, rolling.end, rolling.now], [local(y, m, d - 7, 15, 37), now, now]);
      const six = chartWindow({ span: { length: '6h', start: 'day' } }, now);
      assert.equal(six.end - six.start, 6 * H);
      const hour = chartWindow({ span: { length: '90min', end: 'hour' } }, now);
      assert.deepEqual([hour.start, hour.end], [local(y, m, d, 16) - 90 * MIN, local(y, m, d, 16)]);
    }
  });
});
