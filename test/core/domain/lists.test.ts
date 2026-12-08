// Lists of items → rows (src/core/domain/lists.ts): field mapping by key and by expression, copied keys, object maps,
// time parsing, window clipping (future rows included) and the value transform. Times are local (npm test runs
// three time zones).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFormatter } from '../../../src/core/adapters/format.ts';
import { attributeItems, compileFields, type Item, itemRows, type ItemRowsOptions } from '../../../src/core/domain/lists.ts';
import { sharedDates } from '../../../src/core/domain/rows.ts';

const H = 36e5;
const PL = createFormatter({ language: 'pl' });
const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m, d, h, min).getTime();
// The window: Sunday 2026-12-06 from midnight, 48 h (today and tomorrow).
const START = local(2026, 11, 6);
const same = (t: number): number => t;
const WINDOW = { start: START, end: START + 48 * H, toAxis: same };
const iso = (t: number): string => new Date(t).toISOString();

function rows(items: readonly Item[], o: Partial<ItemRowsOptions> & { fields?: ItemRowsOptions['fields'] } = {}) {
  return itemRows(items, {
    fields: compileFields({ t: 'start', v: 'value' }),
    bounds: WINDOW,
    entity: 'sensor.price',
    series: 'Price',
    transform: null,
    dateOf: sharedDates(),
    labels: PL,
    ...o,
  });
}

describe('attributeItems', () => {
  it('takes the objects of a list and turns an object map into {t, v} items', () => {
    assert.deepEqual(attributeItems([{ a: 1 }, 2, null, 'x', [3], { b: 2 }]), [{ a: 1 }, { b: 2 }]);
    assert.deepEqual(attributeItems({ '2026-12-06T10:00:00+01:00': 512, '2026-12-06T11:00:00+01:00': 498 }), [
      { t: '2026-12-06T10:00:00+01:00', v: 512 },
      { t: '2026-12-06T11:00:00+01:00', v: 498 },
    ]);
    for (const v of [undefined, null, 'list', 42, true]) assert.deepEqual(attributeItems(v), []);
  });
});

describe('itemRows', () => {
  it('maps fields first, then derived fields, entity and series, then the other keys unchanged', () => {
    const start = START + 10 * H;
    const [row] = rows([{ start: iso(start), end: iso(start + H), value: 0.25, area: 'PL' }]);
    assert.deepEqual(Object.keys(row ?? {}), ['t', 'v', 'hour', 'day', 'weekday', 'month', 'year', 'date', 'entity', 'series', 'start', 'end', 'value', 'area']);
    assert.ok(row?.['t'] instanceof Date);
    assert.equal((row?.['t'] as Date).getTime(), start);
    assert.equal(row?.['v'], 0.25);
    assert.equal(row?.['hour'], 10);
    assert.equal(row?.['day'], '6.12');
    assert.equal(row?.['weekday'], 'niedz.');
    assert.deepEqual([row?.['month'], row?.['year']], ['gru 2026', 2026]);
    assert.equal((row?.['date'] as Date).getTime(), START);
    assert.deepEqual([row?.['entity'], row?.['series']], ['sensor.price', 'Price']);
    // Not mapped: copied as they are (start stays text, only a mapped start is a time).
    assert.deepEqual([row?.['start'], row?.['value'], row?.['area']], [iso(start), 0.25, 'PL']);
  });

  it('maps fields by expression over the item, and copied keys never overwrite mapped ones', () => {
    const fields = compileFields({ t: 'period_start', v: '= d.pv_estimate * 1000', series: "= d.kind ?? 'forecast'", hour: '= 99' });
    const out = rows([
      { period_start: iso(START + 12 * H), pv_estimate: 1.5, v: 7, series: 'ignored', kind: 'p50' },
      { period_start: iso(START + 13 * H), pv_estimate: 0.5 },
    ], { fields });
    assert.deepEqual(out.map((r) => [r['v'], r['series'], r['hour']]), [[1500, 'p50', 99], [500, 'forecast', 99]]);
    assert.equal(out[0]?.['pv_estimate'], 1.5);
  });

  it('parses t, and start / end when mapped; rows with an invalid time are dropped', () => {
    const fields = compileFields({ t: 'start', start: 'start', end: 'end', v: 'value' });
    const out = rows([
      { start: iso(START + H), end: iso(START + 2 * H), value: 1 },
      { start: 'soon', end: iso(START + 3 * H), value: 2 },
      { start: iso(START + 3 * H), end: null, value: 3 },
      { start: (START + 4 * H) / 1000, end: START + 5 * H, value: 4 },
      { value: 5 },
    ], { fields });
    assert.deepEqual(out.map((r) => r['v']), [1, 4]);
    assert.ok(out.every((r) => r['start'] instanceof Date && r['end'] instanceof Date));
    assert.equal((out[1]?.['end'] as Date).getTime(), START + 5 * H);
  });

  it('reads an object map, the item `t` without a mapping, and local times without offset', () => {
    const map = attributeItems({ '2026-12-06T10:00:00+01:00': 512, nonsense: 1, '2026-12-07': 498 });
    const out = rows(map, { fields: compileFields(undefined) });
    assert.deepEqual(out.map((r) => [(r['t'] as Date).getTime(), r['v']]), [[Date.UTC(2026, 11, 6, 9), 512], [local(2026, 11, 7), 498]]);
    const naive = rows([{ dtime: '2026-12-06 00:15:00', price: 776.43 }], { fields: compileFields({ t: 'dtime', v: 'price' }) });
    assert.equal((naive[0]?.['t'] as Date).getTime(), local(2026, 11, 6, 0, 15));
    assert.equal(naive[0]?.['dtime'], '2026-12-06 00:15:00');
  });

  it('keeps rows in the window, future ones too, and intervals that overlap it', () => {
    const items = [-2, -1, 0, 10, 47, 48, 49].map((h) => ({ start: iso(START + h * H), end: iso(START + (h + 1) * H), value: h }));
    assert.deepEqual(rows(items).map((r) => r['v']), [0, 10, 47], 'by t in [start, end): an item at the end is the next window');
    assert.deepEqual(rows(items, { bounds: { ...WINDOW, includeEnd: true } }).map((r) => r['v']), [0, 10, 47, 48], 'end included');
    const intervals = compileFields({ t: 'start', start: 'start', end: 'end', v: 'value' });
    assert.deepEqual(rows(items, { fields: intervals }).map((r) => r['v']), [0, 10, 47], '[start, end) overlaps the window');
    const halfHour = { start: START - H / 2, end: START + 47.5 * H, toAxis: same };
    assert.deepEqual(rows(items, { fields: intervals, bounds: halfHour }).map((r) => r['v']), [-1, 0, 10, 47]);
  });

  it('maps recorded times onto the axis (a dataset offset) and sorts by t', () => {
    const items = [{ start: iso(START - 23 * H), value: 2 }, { start: iso(START - 24 * H), value: 1 }];
    const out = rows(items, { bounds: { ...WINDOW, toAxis: (t) => t + 24 * H } });
    assert.deepEqual(out.map((r) => [((r['t'] as Date).getTime() - START) / H, r['v']]), [[0, 1], [1, 2]]);
  });

  it('turns v into a number or a gap, and applies the transform to it', () => {
    const items = ['0.25', 'n/a', null, 3].map((value, h) => ({ start: iso(START + h * H), value }));
    assert.deepEqual(rows(items).map((r) => r['v']), [0.25, null, null, 3]);
    const transformed = rows(items, { transform: (v) => (v > 1 ? null : v * 100) });
    assert.deepEqual(transformed.map((r) => r['v']), [25, null, null, null]);
    // A copied `v` (an object map) is a value too.
    const map = rows(attributeItems({ [iso(START)]: '2' }), { fields: compileFields(undefined), transform: (v) => v * 10 });
    assert.equal(map[0]?.['v'], 20);
    // No `v` unless mapped or in the item.
    assert.equal(Object.hasOwn(rows([{ start: iso(START) }])[0] ?? {}, 'v'), true);
    assert.equal(Object.hasOwn(rows([{ start: iso(START) }], { fields: compileFields({ t: 'start' }) })[0] ?? {}, 'v'), false);
  });

  it('shares Date objects across rows and keeps keys from data off the prototype', () => {
    const dateOf = sharedDates();
    const a = rows([{ start: iso(START) }], { dateOf });
    const b = rows([{ start: iso(START), value: 1 }], { dateOf });
    assert.equal(a[0]?.['t'], b[0]?.['t']);
    const [row] = rows([JSON.parse(`{"start": "${iso(START)}", "__proto__": {"polluted": true}}`) as Item]);
    assert.equal(Object.getPrototypeOf(row), Object.prototype);
    assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
    assert.deepEqual(row?.['__proto__'], { polluted: true });
  });

  it('reads the quarter hours of a 25-hour day in order (local times without offset)', () => {
    // 2026-10-25 (EU) and 2026-11-01 (US): 100 quarter hours in a zone that changes then.
    for (const [y, m, d] of [[2026, 9, 25], [2026, 10, 1]] as const) {
      const pad = (n: number): string => String(n).padStart(2, '0');
      const instants: number[] = [];
      for (let t = local(y, m, d); t < local(y, m, d + 1); t += H / 4) instants.push(t);
      const items = instants.map((t, i) => {
        const x = new Date(t);
        return { dtime: `${y}-${pad(m + 1)}-${pad(d)} ${pad(x.getHours())}:${pad(x.getMinutes())}:00`, price: i };
      });
      const out = rows(items, { fields: compileFields({ t: 'dtime', v: 'price' }), bounds: { start: local(y, m, d), end: local(y, m, d + 1), toAxis: same } });
      assert.deepEqual(out.map((r) => (r['t'] as Date).getTime()), instants);
      assert.deepEqual(out.map((r) => r['v']), instants.map((_, i) => i));
    }
  });
});
