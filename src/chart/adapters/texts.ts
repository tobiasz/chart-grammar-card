// Every text the card shows or announces, per language. One plain record per language: to add a text, add its key
// to `Texts` (with a comment saying where it appears), then to every record; the compiler points at a record that
// lacks it. A language without a record reads English (`textsFor`). Texts are plain strings, or small functions
// where a number or a name goes in; numbers, dates and units come formatted (format.ts), durations from Intl,
// which knows the plural forms of every language ("24 godziny", "5 godzin").

import type { DurationUnit } from '../../core/domain/time.ts';

export interface Texts {
  // --- The chart's name and description (aria-label, SVG <desc>) ---
  /** The accessible name of a chart without a card name. */
  chart: string;
  /** "Last 24 hours": `duration` is the amount and unit in words ("24 hours"), `amount` picks the grammatical form. */
  last: (duration: string, amount: number, unit: DurationUnit) => string;
  today: string;
  yesterday: string;
  todayTomorrow: string;
  yesterdayToday: string;
  thisWeek: string;
  lastWeek: string;
  thisMonth: string;
  lastMonth: string;
  thisYear: string;
  lastYear: string;
  /** Any other window: "From 5.12 14:45 to 7.12 14:45". */
  range: (from: string, to: string) => string;
  /** A series over the window: "humidity: 38 to 50 %" (`unit` has its leading space, or is empty). */
  extent: (name: string, min: string, max: string, unit: string) => string;
  /** A series with one value: "humidity: 47 %". */
  single: (name: string, value: string) => string;
  /** After the extent: "now 47 %". */
  now: (value: string) => string;
  /** A series without numbers. */
  noData: string;
  /** After the first series: "and 3 more". */
  more: (count: string) => string;

  // --- The table view ---
  /** The button that switches between the chart and its table (its name and tooltip; aria-pressed tells the state). */
  table: string;
  /** Headers of the first column, by what the rows are. */
  time: string;
  date: string;
  hour: string;
  day: string;
  weekday: string;
  month: string;
  year: string;
  /** Histogram bins (x1–x2). */
  binRange: string;
  /** A value without a name of its own. */
  value: string;
  /** After the caption when the rows are capped: "last 500 of 3,663 rows". */
  shown: (shown: string, total: string) => string;
  /** The only row of a table without data. */
  empty: string;

  // --- Interactions ---
  /** The button in the corner that shows the whole window again while the chart is zoomed (its name and tooltip). */
  resetZoom: string;
  /** After the description of a zoomable chart: the keys that zoom and pan. */
  zoomKeys: string;
  /** The accessible name of the legend's buttons, which hide and show their series. */
  legend: string;
  /** Announced when every series of the legend is hidden. */
  noSeries: string;
}

const en: Texts = {
  chart: 'Chart',
  last: (duration, amount, unit) => (amount === 1 ? `Past ${unit}` : `Last ${duration}`),
  today: 'Today',
  yesterday: 'Yesterday',
  todayTomorrow: 'Today and tomorrow',
  yesterdayToday: 'Yesterday and today',
  thisWeek: 'This week',
  lastWeek: 'Last week',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  thisYear: 'This year',
  lastYear: 'Last year',
  range: (from, to) => `From ${from} to ${to}`,
  extent: (name, min, max, unit) => `${name}: ${min} to ${max}${unit}`,
  single: (name, value) => `${name}: ${value}`,
  now: (value) => `now ${value}`,
  noData: 'no data',
  more: (count) => `and ${count} more`,
  table: 'Data table',
  time: 'Time',
  date: 'Date',
  hour: 'Hour',
  day: 'Day',
  weekday: 'Weekday',
  month: 'Month',
  year: 'Year',
  binRange: 'Range',
  value: 'Value',
  shown: (shown, total) => `last ${shown} of ${total} rows`,
  empty: 'No data',
  resetZoom: 'Reset zoom',
  zoomKeys: 'Plus and minus zoom in and out, Shift and the arrow keys pan.',
  legend: 'Show or hide series',
  noSeries: 'No series shown',
};

// "Ostatnia minuta", "Ostatni miesiąc": the gender of the unit with one; "Ostatnie 24 godziny", "Ostatnie 30 dni"
// with more.
const PL_LAST_ONE: Readonly<Record<DurationUnit, string>> = {
  second: 'Ostatnia sekunda', minute: 'Ostatnia minuta', hour: 'Ostatnia godzina', day: 'Ostatni dzień', month: 'Ostatni miesiąc',
};

const pl: Texts = {
  chart: 'Wykres',
  last: (duration, amount, unit) => (amount === 1 ? PL_LAST_ONE[unit] : `Ostatnie ${duration}`),
  today: 'Dzisiaj',
  yesterday: 'Wczoraj',
  todayTomorrow: 'Dzisiaj i jutro',
  yesterdayToday: 'Wczoraj i dzisiaj',
  thisWeek: 'Ten tydzień',
  lastWeek: 'Poprzedni tydzień',
  thisMonth: 'Ten miesiąc',
  lastMonth: 'Poprzedni miesiąc',
  thisYear: 'Ten rok',
  lastYear: 'Poprzedni rok',
  range: (from, to) => `Od ${from} do ${to}`,
  extent: (name, min, max, unit) => `${name}: od ${min} do ${max}${unit}`,
  single: (name, value) => `${name}: ${value}`,
  now: (value) => `teraz ${value}`,
  noData: 'brak danych',
  more: (count) => `i jeszcze ${count}`,
  table: 'Tabela danych',
  time: 'Czas',
  date: 'Data',
  hour: 'Godzina',
  day: 'Dzień',
  weekday: 'Dzień tygodnia',
  month: 'Miesiąc',
  year: 'Rok',
  binRange: 'Przedział',
  value: 'Wartość',
  // "z … wierszy": the genitive plural for every total above one.
  shown: (shown, total) => `ostatnie ${shown} z ${total} wierszy`,
  empty: 'Brak danych',
  resetZoom: 'Resetuj powiększenie',
  zoomKeys: 'Plus i minus powiększają i pomniejszają, Shift ze strzałkami przesuwa.',
  legend: 'Pokaż lub ukryj serie',
  noSeries: 'Żadna seria nie jest pokazana',
};

/** The texts by language (the language part of a code: "pl" for "pl-PL"). */
export const TEXTS: Readonly<Record<string, Texts>> = { en, pl };

/** The texts of a Home Assistant language ("pl", "pt-BR"); English for a language without a record. */
export function textsFor(language: string | undefined): Texts {
  const base = String(language ?? '').toLowerCase().split(/[-_]/)[0] ?? '';
  return Object.hasOwn(TEXTS, base) ? TEXTS[base] ?? en : en;
}

/** "24 hours", "24 godziny", "5 godzin": an amount of a unit in words, in `language` (Intl's plural forms). */
export function durationText(language: string, amount: number, unit: DurationUnit): string {
  try {
    return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(amount);
  } catch {
    return `${amount} ${unit}${amount === 1 ? '' : 's'}`;
  }
}
