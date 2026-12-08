// The grid of the table view and the numbers of the description (src/chart/domain/table.ts): rows merged by key from
// every series, pivot columns, the step-wise fill, the row cap and each series' extent and value now.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type GridSeries, type SeriesEntry, seriesSummary, tableGrid } from '../../../src/chart/domain/table.ts';

const series = (entries: SeriesEntry[], fill = false): GridSeries => ({ entries, fill });
const grid = (s: GridSeries[], cap = 100, now = 1000) => tableGrid(s, { cap, now });
const rows = (g: ReturnType<typeof grid>): unknown[][] => g.rows.map((r) => [r.key, ...r.cells]);

describe('tableGrid', () => {
  it('merges the keys of every series, numbers ascending, one column per series', () => {
    const g = grid([series([{ key: 30, value: 3 }, { key: 10, value: 1 }]), series([{ key: 20, value: 'on' }, { key: 10, value: null }])]);
    assert.deepEqual(g.columns, [{ series: 0, column: undefined }, { series: 1, column: undefined }]);
    assert.deepEqual(rows(g), [[10, 1, null], [20, undefined, 'on'], [30, 3, undefined]]);
    assert.equal(g.total, 3);
  });

  it('orders categories by the earliest time of their rows, else as first seen; the later of two entries counts', () => {
    const months = grid([
      series([{ key: 'Dec', at: 300, value: 9 }]),
      series([{ key: 'Oct', at: 100, value: 1 }, { key: 'Nov', at: 200, value: 2 }, { key: 'Dec', at: 300, value: 3 }]),
    ]);
    assert.deepEqual(rows(months), [['Oct', undefined, 1], ['Nov', undefined, 2], ['Dec', 9, 3]]);
    const literal = grid([series([{ key: 'b', value: 1 }, { key: 'a', value: 2 }, { key: 'b', value: 3 }])]);
    assert.deepEqual(rows(literal), [['b', 3], ['a', 2]]);
  });

  it('pivots a series with columns (heatmap cells: a column per x), keeping ranges', () => {
    const g = grid([series([{ key: 'Mon', column: 0, value: 1 }, { key: 'Mon', column: 1, value: 2 }, { key: 'Tue', column: 1, value: 4 }])]);
    assert.deepEqual(g.columns, [{ series: 0, column: 0 }, { series: 0, column: 1 }]);
    assert.deepEqual(rows(g), [['Mon', 1, 2], ['Tue', undefined, 4]]);
    const bins = grid([series([{ key: 20, end: 20.5, value: 3 }])]);
    assert.equal(bins.rows[0]?.end, 20.5);
  });

  it('fills a state series step-wise from its first row to its last, or to now, gaps included', () => {
    const a = series([{ key: 10, value: 1 }, { key: 40, value: null }, { key: 60, value: 6 }], true);
    const b = series([{ key: 0, value: 0 }, { key: 20, value: 2 }, { key: 50, value: 5 }, { key: 80, value: 8 }]);
    assert.deepEqual(rows(grid([a, b], 100, 70)), [
      [0, undefined, 0], [10, 1, undefined], [20, 1, 2], [40, null, undefined], [50, null, 5], [60, 6, undefined], [80, undefined, 8],
    ]);
    assert.deepEqual(rows(grid([a, b], 100, 90)).at(-1), [80, 6, 8], 'up to now: a state holds');
    assert.deepEqual(rows(grid([{ ...a, fill: false }, b], 100, 90)).at(-1), [80, undefined, 8], 'no fill without it');
  });

  it('keeps the last `cap` rows and counts them all', () => {
    const g = grid([series([1, 2, 3, 4, 5].map((key) => ({ key, value: key })))], 2);
    assert.deepEqual(rows(g), [[4, 4], [5, 5]]);
    assert.equal(g.total, 5);
    assert.deepEqual(grid([]).rows, []);
  });
});

describe('seriesSummary', () => {
  const entries: SeriesEntry[] = [{ key: 10, value: 4 }, { key: 20, value: -2 }, { key: 30, value: 'on' }, { key: 40, value: 7 }];

  it('gives the extent of the numbers and, with now, the value of the last entry at or before it', () => {
    assert.deepEqual(seriesSummary(entries, null), { min: -2, max: 7, current: null });
    assert.deepEqual(seriesSummary(entries, 25), { min: -2, max: 7, current: -2 });
    assert.deepEqual(seriesSummary(entries, 99), { min: -2, max: 7, current: 7 });
    assert.deepEqual(seriesSummary(entries, 5), { min: -2, max: 7, current: null }, 'nothing before now');
  });

  it('has no current value for a gap now, and no summary without numbers', () => {
    assert.equal(seriesSummary([...entries, { key: 50, value: null }], 60)?.current, null);
    assert.equal(seriesSummary([{ key: 1, value: 'on' }, { key: 2, value: null }], 5), null);
    assert.deepEqual(seriesSummary([{ key: 'Mon', value: 3 }], 5), { min: 3, max: 3, current: null }, 'categories: no value now');
  });
});
