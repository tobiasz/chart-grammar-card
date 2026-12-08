// Every pipeline transform through the TanStack runner (src/core/adapters/tanstack/transforms.ts), with the card's
// additions resolved by the domain (src/core/domain/pipeline.ts): field names and "= …" accessors, reducers by name and
// {quantile}, a rollingWindow size as a duration, binTimeX intervals on the local calendar (also across DST).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tanstackTransforms } from '../../../../src/core/adapters/tanstack/transforms.ts';
import { TRANSFORM_NAMES } from '../../../../src/core/domain/datasets.ts';
import { pipelineStep } from '../../../../src/core/domain/pipeline.ts';
import type { Row } from '../../../../src/core/domain/rows.ts';
import type { CalendarDuration } from '../../../../src/core/domain/time.ts';

const H = 36e5;
const local = (y: number, m: number, d: number, h = 0): number => new Date(y, m, d, h).getTime();
const START = local(2026, 11, 5);
// Two days of hourly rows of two series: v = hour of day (A) and 2 × hour of day (B).
const ROWS: Row[] = ['A', 'B'].flatMap((series, k) => Array.from({ length: 48 }, (_, i) => {
  const t = new Date(START + i * H);
  return { t, v: (k + 1) * t.getHours(), hour: t.getHours(), date: new Date(t.getFullYear(), t.getMonth(), t.getDate()), series };
}));
const A = ROWS.filter((r) => r['series'] === 'A');

const run = (entry: unknown, rows: readonly Row[] = A, rowStep: CalendarDuration | null = { months: 0, ms: H }): Record<string, unknown>[] =>
  tanstackTransforms.run(pipelineStep(entry, { rowStep }), rows) as Record<string, unknown>[];
const pick = (rows: readonly Record<string, unknown>[], ...fields: string[]): unknown[][] => rows.map((r) => fields.map((f) => r[f]));
const covered = new Set<string>();
const step = (entry: Record<string, unknown>): Record<string, unknown> => {
  covered.add(Object.keys(entry)[0] ?? '');
  return entry;
};

describe('pipeline transforms on TanStack', () => {
  it('rollingWindow: a size in hours over hourly rows, reducers by name and quantile', () => {
    const out = run(step({
      rollingWindow: {
        size: '3h',
        outputs: { avg: { value: 'v', reduce: 'mean' }, med: { value: 'v', reduce: 'median' }, p90: { value: 'v', reduce: { quantile: 0.9 } }, n: { reduce: 'count' } },
      },
    }));
    assert.equal(out.length, 48);
    assert.deepEqual(pick(out.slice(0, 4), 'v', 'avg', 'med', 'n'), [[0, 0, 0, 1], [1, 0.5, 0.5, 2], [2, 1, 1, 3], [3, 2, 2, 3]]);
    assert.ok(Math.abs(Number(out[3]?.['p90']) - 2.8) < 1e-9);
    assert.ok(out.every((r) => r['t'] instanceof Date && r['series'] === 'A'), 'input fields kept');
  });

  it('cumulative: running sums per series, with first / last / delta', () => {
    const out = run(step({
      cumulative: { by: 'series', outputs: { total: { value: 'v', reduce: 'sum' }, d: { value: 'v', reduce: 'delta' }, f: { value: 'v', reduce: 'first' }, l: { value: 'v', reduce: 'last' } } },
    }), ROWS);
    const b = out.filter((r) => r['series'] === 'B');
    assert.deepEqual(pick(b.slice(0, 4), 'total', 'd', 'f', 'l'), [[0, 0, 0, 0], [2, 2, 0, 2], [6, 4, 0, 4], [12, 6, 0, 6]]);
  });

  it('normalize: shares per day (`as`), with an expression value', () => {
    const out = run(step({ normalize: { value: '= d.v + 1', by: 'date', as: 'share' } }));
    const day = out.filter((r) => (r['date'] as Date).getTime() === START);
    assert.ok(Math.abs(day.reduce((s, r) => s + Number(r['share']), 0) - 1) < 1e-9);
    assert.ok(Math.abs(Number(day[0]?.['share']) - 1 / 300) < 1e-12);
  });

  it('binX and binY: intervals with counts or named outputs', () => {
    const x = run(step({ binX: { value: '= d.v * 10', thresholds: [0, 60, 120, 240], outputs: { count: { reduce: 'count' }, top: { value: 'v', reduce: 'max' } } } }));
    assert.deepEqual(pick(x, 'x1', 'x2', 'count', 'top'), [[0, 60, 12, 5], [60, 120, 12, 11], [120, 240, 24, 23]]);
    const y = run(step({ binY: { value: 'v', thresholds: 2 } }));
    assert.ok(y.every((r) => typeof r['y1'] === 'number' && typeof r['y2'] === 'number' && typeof r['value'] === 'number'));
    assert.equal(y.reduce((s, r) => s + Number(r['value']), 0), 48);
  });

  it('binTimeX: local days and hours, also on a day of 23 or 25 hours', () => {
    const days = run(step({ binTimeX: { value: 't', interval: 'day', outputs: { mean: { value: 'v', reduce: 'mean' } } } }));
    assert.deepEqual(pick(days, 'mean', 'value'), [[11.5, undefined], [11.5, undefined]], 'outputs replace the default count');
    assert.deepEqual(days.map((r) => (r['x1'] as Date).getTime()), [START, local(2026, 11, 6)]);
    // Hourly instants over three days around the EU and US autumn changes.
    for (const [y, m, d] of [[2026, 9, 25], [2026, 10, 1]] as const) {
      const rows: Row[] = [];
      for (let t = local(y, m, d - 1); t < local(y, m, d + 2); t += H) rows.push({ t: new Date(t), v: 1 });
      const counts = run({ binTimeX: { value: 't', interval: 'day', outputs: { n: { reduce: 'count' } } } }, rows).map((r) => r['n']);
      const length = (local(y, m, d + 1) - local(y, m, d)) / H;
      assert.deepEqual(counts, [24, length, 24]);
      const hours = run({ binTimeX: { value: 't', interval: 'hour' } }, rows);
      assert.equal(hours.length, rows.length);
      assert.ok(hours.every((r) => r['value'] === 1), 'one row per local hour');
    }
    // Months from the 1st and years from 1 January: one row on the 15th of every month of 2025 and 2026.
    const months: Row[] = Array.from({ length: 24 }, (_, i) => ({ t: new Date(2025, i, 15, 12), v: i }));
    const monthly = run({ binTimeX: { value: 't', interval: 'month', outputs: { v: { value: 'v', reduce: 'sum' } } } }, months);
    assert.deepEqual(monthly.map((r) => (r['x1'] as Date).getTime()), months.map((_, i) => local(2025, i, 1)));
    const yearly = run({ binTimeX: { value: 't', interval: 'year', outputs: { v: { value: 'v', reduce: 'sum' } } } }, months);
    assert.deepEqual(pick(yearly, 'v'), [[66], [210]]);
    assert.deepEqual(yearly.map((r) => [(r['x1'] as Date).getTime(), (r['x2'] as Date).getTime()]), [[local(2025, 0, 1), local(2026, 0, 1)], [local(2026, 0, 1), local(2027, 0, 1)]]);
  });

  it('groupBy: a typical day by hour with mean, min, max, quantile, variance and deviation', () => {
    const out = run(step({
      groupBy: {
        by: 'hour',
        outputs: {
          mean: { value: 'v', reduce: 'mean' }, min: { value: 'v', reduce: 'min' }, max: { value: 'v', reduce: 'max' },
          p50: { value: 'v', reduce: { quantile: 0.5 } }, var: { value: 'v', reduce: 'variance' }, sd: { value: 'v', reduce: 'deviation' },
          ratio: { value: '= d.v + 1', reduce: 'ratio' }, n: { reduce: 'count' }, total: { value: 'v', reduce: 'sum' },
        },
      },
    }), ROWS);
    assert.equal(out.length, 24);
    assert.deepEqual(pick(out.slice(0, 3), 'hour', 'mean', 'min', 'max', 'p50', 'n', 'total', 'ratio'), [
      [0, 0, 0, 0, 0, 4, 0, 1], [1, 1.5, 1, 2, 1.5, 4, 6, 1.5], [2, 3, 2, 4, 3, 4, 12, 5 / 3],
    ]);
    assert.ok(Math.abs(Number(out[2]?.['var']) - 4 / 3) < 1e-9);
    assert.ok(Math.abs(Number(out[2]?.['sd']) - Math.sqrt(4 / 3)) < 1e-9);
    const named = run({ groupBy: { by: { part: "= d.hour < 12 ? 'am' : 'pm'", series: 'series' }, outputs: { n: { reduce: 'count' } } } }, ROWS);
    assert.deepEqual(pick(named, 'part', 'series', 'n'), [['am', 'A', 24], ['pm', 'A', 24], ['am', 'B', 24], ['pm', 'B', 24]]);
  });

  it('rank, select and fold', () => {
    const ranked = run(step({ rank: { value: 'v', order: 'descending', as: 'place', by: 'date' } }));
    assert.equal(ranked.find((r) => r['hour'] === 23)?.['place'], 1);
    const peaks = run(step({ select: { select: 'max', value: 'v', by: 'date' } }), ROWS);
    assert.deepEqual(pick(peaks, 'series', 'v'), [['B', 46], ['B', 46]]);
    const folded = run(step({ fold: { fields: ['pv', 'house'], as: { key: 'what', value: 'kw' } } }), [{ t: new Date(START), pv: 2, house: 1 }]);
    assert.deepEqual(pick(folded, 'what', 'kw'), [['pv', 2], ['house', 1]]);
  });

  it('stackRowsY and waterfall', () => {
    const stacked = run(step({ stackRowsY: { x: 't', y: 'v', z: 'series' } }), ROWS);
    const at3 = stacked.filter((r) => r['hour'] === 3 && (r['t'] as Date).getTime() < START + 24 * H);
    assert.deepEqual(pick(at3, 'series', 'y1', 'y2'), [['A', 0, 3], ['B', 3, 9]]);
    const bridge = run(step({ waterfall: { value: '= d.v - 1', total: true } }), A.slice(0, 3));
    assert.deepEqual(pick(bridge, 'kind', 'start', 'end'), [['decrease', 0, -1], ['increase', -1, -1], ['increase', -1, 0], ['total', 0, 0]]);
  });

  it('covers every transform name', () => {
    assert.deepEqual([...covered].sort(), [...TRANSFORM_NAMES].sort());
  });
});
