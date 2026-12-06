import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFormatter } from '../../src/adapters/format.ts';

const at = (h: number, m = 0): Date => new Date(2026, 11, 6, h, m);

describe('formatter', () => {
  it('writes 12-hour times without a leading zero, like Home Assistant', () => {
    const en = createFormatter({ language: 'en' });
    assert.equal(en.time(at(13)), '1:00 PM');
    assert.equal(en.time(at(1, 5)), '1:05 AM');
    assert.equal(createFormatter({ language: 'pl', time_format: '12' }).time(at(13)), '1:00 PM');
  });

  it('keeps two-digit hours on a 24-hour clock', () => {
    assert.equal(createFormatter({ language: 'pl' }).time(at(1, 5)), '01:05');
    assert.equal(createFormatter({ language: 'en', time_format: '24' }).time(at(1, 5)), '01:05');
    assert.equal(createFormatter({ language: 'en', time_format: '24' }).time(at(0)), '00:00');
    assert.equal(createFormatter({ language: 'en', time_format: '24' }).dateTime(at(13)), '12/6 13:00');
  });

  it('formats numbers with at most / exactly the given decimals, never "-0"', () => {
    const pl = createFormatter({ language: 'pl' });
    assert.equal(pl.number(1.25, 1), '1,3');
    assert.equal(pl.number(2, 1), '2');
    assert.equal(pl.fixed(1, 1), '1,0');
    assert.equal(pl.fixed(-0.5, 1), '-0,5');
    assert.equal(pl.number(-0.04, 1), '0');
    assert.equal(pl.fixed(-0, 0), '0');
    assert.equal(pl.number('x'), '–');
    // Precision from YAML that Intl would reject.
    assert.equal(pl.number(1.25, 'two'), '1,3');
    assert.equal(createFormatter({ language: 'en', number_format: 'decimal_comma' }).fixed(1234.5, 1), '1.234,5');
  });
});
