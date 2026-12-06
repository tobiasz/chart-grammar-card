// Durations and chart windows across DST changes. npm test runs this in Europe/Warsaw, America/New_York and
// Asia/Kolkata; expectations are local wall-clock times, so they hold in every zone and fail on millisecond
// arithmetic in the zones with DST.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addCalendar, addDuration, addMonths, calendarDuration, calendarOffset, chartWindow, parseDuration, parseTime, windowWords,
} from '../../src/domain/time.ts';
import type { SpanConfig } from '../../src/domain/config.ts';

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
    assert.deepEqual(calendarOffset('-1d'), { months: 0, ms: -24 * H });
    assert.deepEqual(calendarOffset('+2h'), { months: 0, ms: 2 * H });
    assert.deepEqual(calendarOffset('30min'), { months: 0, ms: 30 * MIN });
    assert.deepEqual(calendarOffset('-1y'), { months: -12, ms: 0 });
    assert.deepEqual(calendarOffset(undefined), { months: 0, ms: 0 });
  });

  it('reads months (mo) and years (y) as calendar months; m stays minutes', () => {
    assert.deepEqual(calendarDuration('12mo', null), { months: 12, ms: 0 });
    assert.deepEqual(calendarDuration('1y', null), { months: 12, ms: 0 });
    assert.deepEqual(calendarDuration('1.5y', null), { months: 18, ms: 0 });
    assert.equal(calendarDuration('1.5mo', null), null, 'no fraction of a month');
    assert.equal(calendarDuration('-1y', null), null, 'a duration has no sign');
    assert.deepEqual(calendarDuration('15m', null), { months: 0, ms: 15 * MIN });
    assert.deepEqual(calendarDuration('7d', null), { months: 0, ms: 7 * D });
    // A month has no fixed length in ms.
    assert.equal(parseDuration('1mo', 42), 42);
    assert.equal(parseDuration('15m', 0), 15 * MIN);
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

describe('calendar months', () => {
  it('moves by months at the same local time, to the last day of a shorter month', () => {
    assert.equal(addMonths(local(2026, 11, 6, 14, 30), -1), local(2026, 10, 6, 14, 30));
    assert.equal(addMonths(local(2026, 2, 31, 8), -1), local(2026, 1, 28, 8));
    assert.equal(addMonths(local(2024, 1, 29), 12), local(2025, 1, 28));
    assert.equal(addMonths(local(2026, 0, 31), 1), local(2026, 1, 28));
    assert.equal(addMonths(local(2026, 11, 15), 2), local(2027, 1, 15));
    // Across DST changes the wall-clock time stays.
    for (const [y, m, d] of DST_DATES) assert.equal(addMonths(local(y, m, d, 12), 1), local(y, m + 1, d, 12));
    assert.equal(addCalendar(local(2026, 11, 6), { months: 12, ms: 0 }, -1), local(2025, 11, 6));
    assert.equal(addCalendar(local(2026, 11, 6), { months: 0, ms: D }), local(2026, 11, 7));
  });

  it('spans and offsets in months and years', () => {
    const now = local(2026, 11, 6, 14, 30);
    const rolling = chartWindow({ span: '12mo' }, now);
    assert.deepEqual([rolling.start, rolling.end], [local(2025, 11, 6, 14, 30), now]);
    const year = chartWindow({ span: { length: '1y', end: 'month' } }, now);
    assert.deepEqual([year.start, year.end], [local(2026, 0, 1), local(2027, 0, 1)]);
    const lastYear = chartWindow({ span: { length: '1y', start: 'year', offset: '-1y' } }, now);
    assert.deepEqual([lastYear.start, lastYear.end], [local(2025, 0, 1), local(2026, 0, 1)]);
    const quarter = chartWindow({ span: { length: '3mo', end: 'month' } }, now);
    assert.deepEqual([quarter.start, quarter.end], [local(2026, 9, 1), local(2027, 0, 1)]);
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

describe('parseTime', () => {
  const pad = (n: number): string => String(n).padStart(2, '0');
  // A local time as a provider without offsets writes it: "2026-12-06 00:15:00".
  const naive = (t: number, sep = ' '): string => {
    const d = new Date(t);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}${sep}${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  it('reads ISO 8601 with Z or an offset as that instant', () => {
    const t = Date.UTC(2026, 11, 6, 9, 0);
    assert.equal(parseTime('2026-12-06T10:00:00+01:00'), t);
    assert.equal(parseTime('2026-12-06T09:00:00Z'), t);
    assert.equal(parseTime('2026-12-06t09:00:00z'), t);
    assert.equal(parseTime('2026-12-06T04:00:00-05:00'), t);
    assert.equal(parseTime('2026-12-06T14:30:00+0530'), t);
    assert.equal(parseTime('2026-12-06T10:00+01'), t);
    assert.equal(parseTime('2026-12-06 10:00:00+01:00'), t, 'Python str(datetime)');
    assert.equal(parseTime(' 2026-12-06T09:00:00.250Z '), t + 250);
    assert.equal(parseTime('2026-12-06T09:00:00.123456+00:00'), t + 123);
  });

  it('reads a date as local midnight and a time without offset as local time', () => {
    assert.equal(parseTime('2026-12-06'), local(2026, 11, 6));
    assert.equal(parseTime('2026-12-06 00:15:00'), local(2026, 11, 6, 0, 15));
    assert.equal(parseTime('2026-12-06 00:15'), local(2026, 11, 6, 0, 15));
    assert.equal(parseTime('2026-12-06T23:45:30'), local(2026, 11, 6, 23, 45) + 30e3);
    assert.equal(parseTime('2026-02-28T12:00'), local(2026, 1, 28, 12));
  });

  it('reads numbers as epoch seconds below 1e11, else milliseconds, and Dates as their time', () => {
    assert.equal(parseTime(1733475600), 1733475600000);
    assert.equal(parseTime(1733475600.5), 1733475600500);
    assert.equal(parseTime(1733475600000), 1733475600000);
    assert.equal(parseTime(0), 0);
    assert.equal(parseTime(new Date(1733475600000)), 1733475600000);
  });

  it('gives null for anything else, without throwing', () => {
    for (const v of [
      '', 'now', 'today', '1733475600', '2026-13-01', '2026-02-30', '2026-12-06 24:00', '2026-12-06 10:60',
      '2026-12-06T10:00:61', '2026-12-06T10:00:00+25:00', '2026-12-06T10', '06.12.2026 10:00', '2026-12-06Z',
      'Sun Dec 06 2026', NaN, Infinity, null, undefined, true, {}, [], new Date(NaN),
    ]) {
      assert.equal(parseTime(v), null, String(v));
    }
  });

  it('moves a local time skipped by DST forward by the change', () => {
    let gaps = 0;
    for (const [y, m, d] of DST_DATES) {
      for (let h = 0; h < 4; h++) {
        if (new Date(y, m, d, h, 30).getHours() === h) continue; // not skipped in this zone
        gaps += 1;
        const t = parseTime(`${y}-${pad(m + 1)}-${pad(d)} ${pad(h)}:30`);
        assert.ok(t !== null);
        assert.deepEqual([new Date(t).getHours(), new Date(t).getMinutes()], [h + 1, 30]);
      }
    }
    if (HAS_DST) assert.ok(gaps > 0, 'no DST gap exercised');
  });

  it('reads the local times of a 23- and a 25-hour day in order, quarter by quarter', () => {
    const lengths: number[] = [];
    for (const [y, m, d] of DST_DATES) {
      // What a provider writes for every quarter hour of the local day: repeated times in the hour DST gives back.
      const instants: number[] = [];
      for (let t = local(y, m, d); t < local(y, m, d + 1); t += 15 * MIN) instants.push(t);
      let previous: number | undefined;
      const parsed = instants.map((t, i) => {
        const p = parseTime(naive(t, i % 2 ? 'T' : ' '), previous) ?? Number.NaN;
        previous = p;
        return p;
      });
      assert.deepEqual(parsed, instants);
      lengths.push(instants.length / 4);
      // Without the previous time, a repeated time is its first occurrence (an hour earlier).
      const repeated = instants.filter((t, i) => instants.findIndex((u) => naive(u) === naive(t)) !== i);
      assert.equal(repeated.length, instants.length > 96 ? 4 : 0);
      for (const t of repeated) assert.equal(parseTime(naive(t)), t - H);
    }
    if (HAS_DST) assert.ok(lengths.includes(23) && lengths.includes(25), `no DST day exercised: ${lengths}`);
  });
});

describe('windowWords', () => {
  const NOW = local(2026, 11, 6, 14, 45);
  const words = (span: SpanConfig, now = NOW): ReturnType<typeof windowWords> => windowWords({ span }, chartWindow({ span }, now));

  it('names a window ending now (or at the end of a period) by its length in the largest whole unit', () => {
    assert.deepEqual(words('24h'), { kind: 'last', amount: 24, unit: 'hour' });
    assert.deepEqual(words('1d'), { kind: 'last', amount: 24, unit: 'hour' }, 'a day is 24 hours, not "1 day"');
    assert.deepEqual(words('48h'), { kind: 'last', amount: 2, unit: 'day' });
    assert.deepEqual(words('7d'), { kind: 'last', amount: 7, unit: 'day' });
    assert.deepEqual(words('1w'), { kind: 'last', amount: 7, unit: 'day' });
    assert.deepEqual(words('1h'), { kind: 'last', amount: 60, unit: 'minute' });
    assert.deepEqual(words('90min'), { kind: 'last', amount: 90, unit: 'minute' });
    assert.deepEqual(words('30s'), { kind: 'last', amount: 30, unit: 'second' });
    assert.deepEqual(words('12mo'), { kind: 'last', amount: 12, unit: 'month' });
    assert.deepEqual(words('1y'), { kind: 'last', amount: 12, unit: 'month' });
    assert.deepEqual(words({ length: '14d', end: 'day' }), { kind: 'last', amount: 14, unit: 'day' });
    assert.deepEqual(words({ length: '6mo', end: 'month' }), { kind: 'last', amount: 6, unit: 'month' });
    assert.deepEqual(windowWords({}, chartWindow({}, NOW)), { kind: 'last', amount: 24, unit: 'hour' }, 'the default span');
    assert.deepEqual(windowWords({ graph_span: '3d' }, chartWindow({ graph_span: '3d' }, NOW)), { kind: 'last', amount: 3, unit: 'day' });
  });

  it('names days, weeks, months and years from their start, and the one before', () => {
    assert.deepEqual(words({ length: '24h', start: 'day' }), { kind: 'today' });
    assert.deepEqual(words({ length: '1d', start: 'day' }), { kind: 'today' });
    assert.deepEqual(words({ length: '48h', start: 'day' }), { kind: 'today-tomorrow' });
    assert.deepEqual(words({ length: '24h', start: 'day', offset: '-1d' }), { kind: 'yesterday' });
    assert.deepEqual(words({ length: '2d', start: 'day', offset: '-24h' }), { kind: 'yesterday-today' });
    assert.deepEqual(words({ length: '7d', start: 'week' }), { kind: 'this-week' });
    assert.deepEqual(words({ length: '1w', start: 'week', offset: '-7d' }), { kind: 'last-week' });
    assert.deepEqual(words({ length: '1mo', start: 'month' }), { kind: 'this-month' });
    assert.deepEqual(words({ length: '1mo', start: 'month', offset: '-1mo' }), { kind: 'last-month' });
    assert.deepEqual(words({ length: '1y', start: 'year' }), { kind: 'this-year' });
    assert.deepEqual(words({ length: '12mo', start: 'year', offset: '-1y' }), { kind: 'last-year' });
  });

  it('gives any other window by its start and end, days when both are midnights', () => {
    const shifted = chartWindow({ span: { length: '48h', offset: '+24h' } }, NOW);
    assert.deepEqual(words({ length: '48h', offset: '+24h' }), { kind: 'range', start: shifted.start, end: shifted.end, days: false });
    assert.deepEqual(words({ length: '31d', start: 'month' }), { kind: 'range', start: local(2026, 11, 1), end: local(2027, 0, 1), days: true });
    assert.equal(words({ length: '3d', start: 'day' }).kind, 'range');
    assert.equal(words({ length: '24h', offset: '-1d' }).kind, 'range');
  });

  it('counts the configured length, not the hours of a daylight-saving day', () => {
    // On these days a window of 24h (calendar day) is 23 or 25 hours long in the zones with DST.
    for (const [y, m, d] of DST_DATES) {
      const now = local(y, m, d, 12);
      assert.deepEqual(words('24h', now), { kind: 'last', amount: 24, unit: 'hour' });
      assert.deepEqual(words({ length: '24h', start: 'day' }, now), { kind: 'today' });
      assert.deepEqual(words({ length: '24h', start: 'day', offset: '-1d' }, local(y, m, d + 1, 12)), { kind: 'yesterday' });
    }
  });
});
