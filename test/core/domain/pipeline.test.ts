// Pipeline steps without TanStack (src/core/domain/pipeline.ts): option translation (accessors, reducers by name,
// durations as row counts), the checks with their messages, and the local calendar intervals of binTimeX across
// DST changes (npm test runs three time zones).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INTERVAL_NAMES, TRANSFORM_NAMES } from '../../../src/core/domain/datasets.ts';
import { calendarInterval, pipelineStep, pipelineSteps, type StepOutput } from '../../../src/core/domain/pipeline.ts';

const MIN = 6e4;
const H = 36e5;
const D = 864e5;
const DST_DATES = [[2026, 2, 8], [2026, 2, 29], [2026, 9, 25], [2026, 10, 1]] as const;
const HAS_DST = new Date(2026, 0, 1).getTimezoneOffset() !== new Date(2026, 6, 1).getTimezoneOffset();
const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m, d, h, min).getTime();
const step = (ms: number): { months: number; ms: number } => ({ months: 0, ms });
const HOURLY = { rowStep: step(H) };
const RAW = { rowStep: null };

const outputsOf = (options: Readonly<Record<string, unknown>>): Record<string, StepOutput> => options['outputs'] as Record<string, StepOutput>;

describe('pipeline steps', () => {
  it('keeps field names, compiles "= …" accessors in value, orderBy, x, y, z, by and outputs', () => {
    const { name, options } = pipelineStep({
      rollingWindow: {
        size: 3, by: { part: "= d.hour < 12 ? 'am' : 'pm'", s: 'series' }, orderBy: '= d.t', anchor: 'middle',
        outputs: { avg: { value: '= d.v * 2', reduce: 'mean' }, n: { reduce: 'count' } },
      },
    }, HOURLY);
    assert.equal(name, 'rollingWindow');
    assert.equal(options['anchor'], 'middle');
    const by = options['by'] as Record<string, unknown>;
    assert.equal(by['s'], 'series');
    assert.equal((by['part'] as (d: unknown) => unknown)({ hour: 13 }), 'pm');
    assert.equal((options['orderBy'] as (d: unknown) => unknown)({ t: 5 }), 5);
    const out = outputsOf(options);
    assert.equal((out['avg']?.value as (d: unknown, c: unknown) => unknown)({ v: 2 }, {}), 4);
    assert.deepEqual(out['n'], { reduce: 'count' });
    assert.equal(pipelineStep({ normalize: { value: 'v', by: 'date' } }, RAW).options['by'], 'date');
    const ctx = pipelineStep({ rank: { value: '= ctx.index' } }, RAW).options['value'] as (d: unknown, c: unknown) => unknown;
    assert.equal(ctx({}, { index: 3 }), 3);
  });

  it('names reducers: TanStack strings, its reducer functions and {quantile: p}', () => {
    const reduce = (r: unknown): unknown => outputsOf(pipelineStep({ groupBy: { by: 'hour', outputs: { x: { value: 'v', reduce: r } } } }, RAW).options)['x']?.reduce;
    for (const r of ['count', 'sum', 'mean', 'min', 'max', 'median', 'first', 'last', 'delta', 'ratio', 'variance', 'deviation']) {
      assert.equal(reduce(r), r);
    }
    assert.deepEqual(reduce({ quantile: 0.9 }), { quantile: 0.9 });
    assert.throws(() => reduce('avg'), /output "x": unknown reducer "avg" \(count, sum, mean, min, max, median, .*\{quantile: 0\.9\}\)/);
    assert.throws(() => reduce({ quantile: 1.5 }), /quantile is a probability from 0 to 1, not 1\.5/);
    assert.throws(() => reduce({ quantile: 0.5, extra: 1 }), /unknown reducer/);
    assert.throws(() => reduce(undefined), /output "x": no reducer/);
    assert.throws(() => pipelineStep({ cumulative: { outputs: { total: { reduce: 'sum' } } } }, RAW), /cumulative: output "total" needs `value:` to reduce/);
  });

  it('turns a rollingWindow size given as a duration into rows at the dataset step', () => {
    const size = (s: unknown, rowStep: { months: number; ms: number } | null): unknown => pipelineStep({ rollingWindow: { size: s, outputs: { a: { value: 'v', reduce: 'mean' } } } }, { rowStep }).options['size'];
    assert.equal(size('24h', step(H)), 24);
    assert.equal(size('1d', step(15 * MIN)), 96);
    assert.equal(size('7d', step(D)), 7);
    assert.equal(size('10min', step(H)), 1, 'at least one row');
    assert.equal(size('90min', step(H)), 2);
    assert.equal(size(12, null), 12, 'a row count needs no step');
    // Monthly rows (statistics by month, resample: 1mo) count months.
    const monthly = { months: 1, ms: 0 };
    assert.equal(size('12mo', monthly), 12);
    assert.equal(size('1y', monthly), 12);
    assert.equal(size('1y', { months: 3, ms: 0 }), 4);
    assert.throws(() => size('1y', step(D)), /size "1y" and rows days or less apart do not divide: give a row count/);
    assert.throws(() => size('30d', monthly), /size "30d" and rows months apart do not divide/);
    assert.throws(() => size('24h', null), /size "24h" needs rows at a fixed step: give the dataset a `resample:`, or a row count/);
    assert.throws(() => size('a day', step(H)), /size "a day" is neither a row count nor a duration/);
  });

  it('resolves binTimeX intervals by name', () => {
    for (const name of INTERVAL_NAMES) {
      const interval = pipelineStep({ binTimeX: { value: 't', interval: name } }, RAW).options['interval'] as { floor: unknown };
      assert.equal(typeof interval.floor, 'function', name);
    }
    assert.throws(() => pipelineStep({ binTimeX: { value: 't', interval: 'fortnight' } }, RAW), /unknown interval "fortnight" \(minute, hour, day, week, month, year\)/);
  });

  it('reports what is wrong with a step', () => {
    const cases: [unknown, RegExp][] = [
      [{ binXY: { value: 'v' } }, new RegExp(`unknown transform "binXY" \\(${TRANSFORM_NAMES.join(', ')}\\)`)],
      [{ binX: { value: 'v' }, binY: { value: 'v' } }, /a step is one transform/],
      ['binX', /a step is one transform/],
      [{ binX: null }, /binX: options are a mapping/],
      [{ binX: { thresholds: 10 } }, /binX: needs `value:`/],
      [{ groupBy: { by: 'hour' } }, /groupBy: needs `outputs:`/],
      [{ rollingWindow: {} }, /rollingWindow: needs `size:`, `outputs:`/],
      [{ groupBy: { by: '= d.hour', outputs: { n: { reduce: 'count' } } } }, /an expression in `by:` needs a name: by: \{name: "= d.hour"\}/],
      [{ groupBy: { by: 3, outputs: {} } }, /`by:` is a field or a mapping/],
      [{ groupBy: { by: 'hour', outputs: [] } }, /`outputs:` is a mapping/],
      [{ groupBy: { by: 'hour', outputs: { n: 'count' } } }, /output "n" is \{value, reduce\}/],
      [{ normalize: { value: 3 } }, /normalize: `value:` is a field or an expression "= …", not 3/],
      [{ normalize: { value: '= d.v +' } }, /pipeline " d\.v \+": /],
    ];
    for (const [entry, message] of cases) assert.throws(() => pipelineStep(entry, RAW), message, JSON.stringify(entry));
  });

  it('names the dataset and the step in errors of a whole pipeline', () => {
    assert.deepEqual(pipelineSteps('h', undefined, RAW), []);
    assert.equal(pipelineSteps('h', [{ binX: { value: 'v' } }, { select: { select: 'first' } }], RAW).length, 2);
    assert.throws(() => pipelineSteps('h', [{ binX: { value: 'v' } }, { binX: {} }], RAW), /^Error: dataset "h", pipeline step 2: binX: needs `value:`$/);
    assert.throws(() => pipelineSteps('h', { binX: { value: 'v' } }, RAW), /dataset "h": pipeline: is a list of steps/);
  });
});

describe('calendar intervals (binTimeX)', () => {
  const dates = (list: readonly Date[]): number[] => list.map((d) => d.getTime());

  it('floors to local periods: minutes and hours on the clock, days at midnight, weeks on Monday, months on the 1st', () => {
    const t = new Date(local(2026, 11, 3, 14, 37) + 12345); // Thursday
    const floor = (name: (typeof INTERVAL_NAMES)[number]): number => calendarInterval(name).floor(t).getTime();
    assert.equal(floor('minute'), local(2026, 11, 3, 14, 37));
    assert.equal(floor('hour'), local(2026, 11, 3, 14));
    assert.equal(floor('day'), local(2026, 11, 3));
    assert.equal(floor('week'), local(2026, 10, 30));
    assert.equal(floor('month'), local(2026, 11, 1));
    assert.equal(floor('year'), local(2026, 0, 1));
    assert.equal(calendarInterval('year').offset(new Date(local(2026, 0, 1)), -1).getTime(), local(2025, 0, 1));
    assert.deepEqual(dates(calendarInterval('month').range(new Date(local(2026, 9, 15)), new Date(local(2027, 1, 1)))), [10, 11, 12].map((m) => local(2026, m, 1)));
    assert.equal(calendarInterval('month').offset(new Date(local(2026, 11, 1)), 2).getTime(), local(2027, 1, 1));
    assert.equal(calendarInterval('day').offset(new Date(local(2026, 11, 3)), -2).getTime(), local(2026, 11, 1));
    assert.equal(calendarInterval('day').offset(new Date(local(2026, 11, 3))).getTime(), local(2026, 11, 4));
  });

  it('ranges over boundaries from start (rounded up) to stop (excluded), every step', () => {
    const day = calendarInterval('day');
    const range = day.range(new Date(local(2026, 11, 1, 6)), new Date(local(2026, 11, 5)));
    assert.deepEqual(dates(range), [local(2026, 11, 2), local(2026, 11, 3), local(2026, 11, 4)]);
    assert.deepEqual(dates(day.range(new Date(local(2026, 11, 1)), new Date(local(2026, 11, 7)), 2)), [1, 3, 5].map((d) => local(2026, 11, d)));
    assert.deepEqual(day.range(new Date(local(2026, 11, 1)), new Date(local(2026, 11, 7)), 0), []);
  });

  it('keeps local boundaries across DST: 23 or 25 hourly bins, days at midnight, weeks on Monday', () => {
    const hours: number[] = [];
    for (const [y, m, d] of DST_DATES) {
      const hourly = calendarInterval('hour').range(new Date(local(y, m, d)), new Date(local(y, m, d + 1)));
      hours.push(hourly.length);
      assert.ok(hourly.every((x, i) => x.getMinutes() === 0 && (!i || x.getTime() - Number(hourly[i - 1]) === H)));
      // The hour after the repeated one floors to itself, not to the first occurrence.
      for (const x of hourly) assert.equal(calendarInterval('hour').floor(new Date(x.getTime() + 30 * MIN)).getTime(), x.getTime());
      const days = calendarInterval('day').range(new Date(local(y, m, d - 3)), new Date(local(y, m, d + 4)));
      assert.deepEqual(dates(days), [-3, -2, -1, 0, 1, 2, 3].map((k) => local(y, m, d + k)));
      const weeks = calendarInterval('week').range(new Date(local(y, m, d - 14)), new Date(local(y, m, d + 14)));
      assert.ok(weeks.length >= 3 && weeks.every((w) => w.getDay() === 1 && w.getHours() === 0));
    }
    if (HAS_DST) assert.ok(hours.includes(23) && hours.includes(25), `no DST day exercised: ${hours}`);
  });
});
