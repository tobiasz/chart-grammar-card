// The card's texts per language (src/chart/adapters/texts.ts): every language has every text, a language without texts
// reads English, durations take the plural forms of the language.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { durationText, TEXTS, textsFor } from '../../../src/chart/adapters/texts.ts';

describe('texts', () => {
  it('has every text in every language', () => {
    const keys = Object.keys(TEXTS['en'] ?? {}).sort();
    assert.ok(keys.length > 20);
    for (const [language, texts] of Object.entries(TEXTS)) assert.deepEqual(Object.keys(texts).sort(), keys, language);
  });

  it('picks the texts by the language part of a code; English for any other', () => {
    assert.equal(textsFor('pl').table, 'Tabela danych');
    assert.equal(textsFor('pl-PL').table, 'Tabela danych');
    assert.equal(textsFor('PL').chart, 'Wykres');
    for (const language of ['en', 'en-GB', 'de', 'pt-BR', '', undefined, '__proto__', 'constructor']) {
      assert.equal(textsFor(language).table, 'Data table', String(language));
    }
  });

  it('writes durations with the plural forms of the language', () => {
    assert.equal(durationText('pl', 24, 'hour'), '24 godziny');
    assert.equal(durationText('pl', 5, 'hour'), '5 godzin');
    assert.equal(durationText('pl', 22, 'hour'), '22 godziny');
    assert.equal(durationText('pl', 28, 'day'), '28 dni');
    assert.equal(durationText('pl', 2, 'month'), '2 miesiące');
    assert.equal(durationText('pl', 12, 'month'), '12 miesięcy');
    assert.equal(durationText('en', 24, 'hour'), '24 hours');
    assert.equal(durationText('en', 60, 'minute'), '60 minutes');
    assert.equal(durationText('de', 7, 'day'), '7 Tage');
  });

  it('names a window of one unit without the number', () => {
    const pl = textsFor('pl');
    assert.equal(pl.last(durationText('pl', 24, 'hour'), 24, 'hour'), 'Ostatnie 24 godziny');
    assert.equal(pl.last(durationText('pl', 5, 'day'), 5, 'day'), 'Ostatnie 5 dni');
    assert.equal(pl.last(durationText('pl', 1, 'month'), 1, 'month'), 'Ostatni miesiąc');
    assert.equal(pl.last(durationText('pl', 1, 'second'), 1, 'second'), 'Ostatnia sekunda');
    const en = textsFor('en');
    assert.equal(en.last(durationText('en', 7, 'day'), 7, 'day'), 'Last 7 days');
    assert.equal(en.last(durationText('en', 1, 'month'), 1, 'month'), 'Past month');
  });
});
