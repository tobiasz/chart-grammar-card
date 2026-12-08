import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { localTimeTicks } from '../../../../src/chart/adapters/tanstack/local-time-scale.ts';
import type { CardConfig } from '../../../../src/chart/domain/config.ts';
import { builder, dateTicks, H, sceneOf, ticksOf } from './helpers.ts';

// A rolling window that does not start at midnight: Saturday 2026-12-05 14:37 → Sunday 14:37 (Warsaw).
const NOW = new Date(2026, 11, 6, 14, 37).getTime();
const ROLLING = { start: NOW - 24 * H, end: NOW, now: NOW };
const LINE: CardConfig = { data: { t: { history: 'sensor.t' } }, marks: [{ lineY: { x: 't', y: 'v' } }] };

describe('local time axis', () => {
  it('puts time ticks on local hours, including local midnight', () => {
    const data = { t: [0, 12, 24].map((h) => ({ t: new Date(ROLLING.start + h * H), v: h })) };
    const scene = sceneOf(builder(LINE, data, ROLLING));
    const values = dateTicks(scene, 'x');
    assert.ok(values.length >= 3);
    const step = Number(values[1]) - Number(values[0]);
    assert.ok([3, 6].includes(step / H), `step ${step / H} h`);
    // Aligned to local midnight: every tick is a whole local hour divisible by the step.
    for (const v of values) assert.equal((v.getHours() * H) % step, 0, v.toString());
    assert.ok(ticksOf(scene, 'x').includes('00:00'), ticksOf(scene, 'x').join(' '));
  });

  it('labels long windows by day at midnight and by time in between', () => {
    const range = { start: NOW - 3 * 864e5, end: NOW, now: NOW };
    const data = { t: [0, 3].map((d) => ({ t: new Date(range.start + d * 864e5), v: d })) };
    // 12 h ticks: before, every label was its day ("4.12 4.12 5.12 5.12 …").
    assert.deepEqual(ticksOf(sceneOf(builder(LINE, data, range), { width: 600, height: 180 }), 'x'), ['4.12', '12:00', '5.12', '12:00', '6.12', '12:00']);
  });

  it('keeps type: utc on the UTC calendar', () => {
    const data = { t: [0, 24].map((h) => ({ t: new Date(ROLLING.start + h * H), v: h })) };
    const config: CardConfig = { ...LINE, scales: { x: { type: 'utc' } } };
    const values = dateTicks(sceneOf(builder(config, data, ROLLING)), 'x');
    const step = Number(values[1]) - Number(values[0]);
    for (const v of values) assert.equal((v.getUTCHours() * H) % step, 0);
    assert.ok(values.every((v) => v.getHours() !== 0), 'Warsaw midnight is 23:00 UTC: no tick there');
  });

  it('generates local ticks across DST changes and weeks from Monday', () => {
    // DST days of the current time zone (TZ varies in npm test): local midnights of a 25 h and a 23 h day.
    const dstDay = (hours: number): number | null => {
      for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) {
        const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
        if (Math.round((+next - +d) / H) === hours) return d.getTime();
      }
      return null;
    };
    const fall = dstDay(25);
    const spring = dstDay(23);
    if (fall !== null) {
      assert.deepEqual(localTimeTicks(fall, fall + 25 * H, 6).map((d) => d.getHours()), [0, 3, 6, 9, 12, 15, 18, 21, 0]);
      // Hourly ticks are every absolute hour, so the repeated local hour appears twice.
      const hourly = localTimeTicks(fall + H, fall + 5 * H, 5).map((d) => d.getHours());
      assert.deepEqual(hourly, [1, 2, 3, 4, 5].map((k) => new Date(fall + k * H).getHours()));
      assert.equal(new Set(hourly).size, hourly.length - 1, 'the repeated hour appears twice');
    }
    if (spring !== null) {
      assert.deepEqual(localTimeTicks(spring, spring + 23 * H, 6).map((d) => d.getHours()), [0, 3, 6, 9, 12, 15, 18, 21, 0]);
      const days = localTimeTicks(spring - 2 * 864e5, spring + 2 * 864e5, 4);
      assert.ok(days.every((d) => d.getHours() === 0 && d.getMinutes() === 0));
    }
    const weeks = localTimeTicks(NOW - 30 * 864e5, NOW, 5);
    assert.ok(weeks.length >= 3 && weeks.every((d) => d.getDay() === 1 && d.getHours() === 0), weeks.join('\n'));
  });

  it('offers the local scale to definitions and custom marks, with nice on local boundaries', () => {
    const b = builder({ definition: 'return null;' }, {}, ROLLING);
    const s = b.helpers.scaleTime().domain([new Date(ROLLING.start + 7 * 6e4), new Date(ROLLING.end)]);
    const niced = s.copy().nice(5).domain();
    assert.deepEqual(niced.map((d) => [d.getHours(), d.getMinutes()]), [[12, 0], [18, 0]]);
    assert.equal(s.tickFormat()(new Date(2026, 11, 6, 13)), '13:00');
  });
});
