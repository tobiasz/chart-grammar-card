import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFormatter } from '../../../src/core/adapters/format.ts';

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

  it('writes time patterns with years and localized month names (the form a date writes, next to a day)', () => {
    const pl = createFormatter({ language: 'pl' });
    const en = createFormatter({ language: 'en' });
    const d = at(14, 5);
    assert.equal(pl.pattern('d.MM.yyyy HH:mm')(d), '6.12.2026 14:05');
    assert.equal(pl.pattern('dd.MM.yy')(new Date(2027, 0, 3)), '03.01.27');
    assert.equal(pl.pattern('MMMM yyyy')(d), 'grudzień 2026');
    assert.equal(pl.pattern('d MMMM')(d), '6 grudnia');
    assert.equal(pl.pattern('MMM')(d), 'gru');
    assert.equal(en.pattern('ddd d MMM')(d), 'Sun 6 Dec');
    assert.equal(en.pattern('MMMM')(d), 'December');
    assert.equal(en.pattern('HH:mm')('later'), 'later', 'not a date: as it is');
  });

  it('gives expressions fmt(v, decimals) with date helpers', () => {
    const { expression: fmt } = createFormatter({ language: 'pl' });
    const d = at(14, 5);
    assert.equal(fmt(1.25, 1), '1,3');
    assert.equal(fmt(2), '2');
    assert.equal(fmt.date(d, 'd MMMM yyyy'), '6 grudnia 2026');
    assert.equal(fmt.date(d), '6.12.2026');
    assert.equal(fmt.time(d), '14:05');
    assert.equal(fmt.day(d), '6.12');
    assert.equal(fmt.month(d), 'gru 2026');
    // ms and time texts as in data; anything else is a dash.
    assert.equal(fmt.month(d.getTime()), 'gru 2026');
    assert.equal(fmt.day('2026-11-02'), '2.11');
    assert.equal(createFormatter({ language: 'en' }).expression.month('2026-11-02T10:00:00Z'), 'Nov 2026');
    for (const v of [null, undefined, 'soon', {}]) assert.equal(fmt.date(v), '–');
  });

  it('writes no space before ° and %, as Home Assistant does, except % in the languages that write one', () => {
    const en = createFormatter({ language: 'en' });
    assert.deepEqual([en.withUnit('21', '°C'), en.withUnit('180', '°'), en.withUnit('45', '%'), en.withUnit('2', 'kW'), en.withUnit('2', '')], ['21 °C', '180°', '45%', '2 kW', '2']);
    for (const language of ['cs', 'de', 'fi', 'fr', 'sk', 'sv']) assert.equal(createFormatter({ language }).withUnit('45', '%'), '45 %', language);
    for (const language of ['pl', 'nl', 'en-GB', 'de-CH']) assert.equal(createFormatter({ language }).withUnit('45', '%'), '45%', language);
    assert.equal(createFormatter({ language: 'de' }).withUnit('180', '°'), '180°');
  });
});
