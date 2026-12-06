// Number and date formatting that follows the user's Home Assistant profile (hass.locale), through Intl.

import type { NumberFormat } from '../domain/expression.ts';

/** hass.locale: the profile's language, number format and time format. */
export interface LocaleSettings {
  language?: string;
  /** comma_decimal | decimal_comma | space_comma | quote_decimal | system | language | none */
  number_format?: string;
  /** 12 | 24 | system | language */
  time_format?: string;
}

export interface Formatter {
  language: string;
  /** At most `precision` decimals, never padded ("0", "0.3", "0.25"); "–" for no number. */
  number: NumberFormat;
  /** Exactly `decimals` decimals ("0.5", "1.0"): axis ticks. */
  fixed(value: unknown, decimals?: unknown): string;
  time(d: Date): string;
  day(d: Date): string;
  weekday(d: Date): string;
  /** The month and its year, short: "gru 2026", "Dec 2026" (the derived `month` field). */
  month(d: Date): string;
  dateTime(d: Date): string;
  /** A time pattern from YAML: HH, mm, d, dd, MM, ddd (short weekday). */
  pattern(p: string): (d: unknown) => string;
}

// hass.locale.number_format → Intl locale (same mapping as the Home Assistant frontend).
function numberLocale(language: string, format: string | undefined): string | string[] | undefined {
  switch (format) {
    case 'comma_decimal': return ['en-US', 'en'];
    case 'decimal_comma': return ['de', 'es', 'it'];
    case 'space_comma': return ['fr', 'sv', 'cs'];
    case 'quote_decimal': return ['de-CH'];
    case 'system': return undefined;
    default: return language;
  }
}

// hass.locale.time_format → Intl hour cycle (undefined = the locale decides).
function hourCycle(format: string | undefined): 'h12' | 'h23' | undefined {
  if (format === '12') return 'h12';
  if (format === '24') return 'h23';
  return undefined;
}

// A NumberFormat that never shows "-0" for values that round to zero (signDisplay "negative" where supported).
function numberFormat(locale: string | string[] | undefined, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(locale, { ...options, signDisplay: 'negative' });
  } catch {
    return new Intl.NumberFormat(locale, options);
  }
}

const isNumeric = (v: unknown): boolean => v != null && v !== '' && Number.isFinite(Number(v));

// Intl rejects fraction digits outside 0–100; precision from YAML may be anything.
function fractionDigits(p: unknown, fallback: number): number {
  const n = Math.round(Number(p));
  return Number.isFinite(n) ? Math.min(20, Math.max(0, n)) : fallback;
}

const cache = new Map<string, Formatter>();

/** The formatter for a hass.locale object; one per distinct locale. */
export function createFormatter(locale: LocaleSettings = {}): Formatter {
  const key = `${locale.language}|${locale.number_format}|${locale.time_format}`;
  let formatter = cache.get(key);
  if (!formatter) {
    formatter = buildFormatter(locale);
    cache.set(key, formatter);
  }
  return formatter;
}

function buildFormatter(locale: LocaleSettings): Formatter {
  const language = locale.language || 'en';
  const dateLocale = locale.time_format === 'system' ? undefined : language;
  const numLocale = numberLocale(language, locale.number_format);
  const grouping = locale.number_format === 'none' ? false : undefined;
  const cycle = hourCycle(locale.time_format);
  // Like Home Assistant: "1:00 PM" with a 12-hour clock, "13:00" / "01:00" with a 24-hour clock.
  const twelve = new Intl.DateTimeFormat(dateLocale, { hour: 'numeric', hourCycle: cycle }).resolvedOptions().hour12;
  const timeFmt = new Intl.DateTimeFormat(dateLocale, { hour: twelve ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: cycle });
  const dayFmt = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'numeric' });
  const weekdayFmt = new Intl.DateTimeFormat(language, { weekday: 'short' });
  const monthFmt = new Intl.DateTimeFormat(language, { month: 'short', year: 'numeric' });
  const numbers = new Map<string, Intl.NumberFormat>();
  const numberWith = (min: number, max: number): Intl.NumberFormat => {
    const k = `${min}|${max}`;
    let format = numbers.get(k);
    if (!format) {
      format = numberFormat(numLocale, { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: grouping });
      numbers.set(k, format);
    }
    return format;
  };
  const pad = (n: number): string => String(n).padStart(2, '0');

  return {
    language,
    number(v, precision = 1) {
      if (!isNumeric(v)) return '–';
      return numberWith(0, fractionDigits(precision, 1)).format(Number(v) || 0);
    },
    fixed(v, decimals = 0) {
      if (!isNumeric(v)) return '–';
      const d = fractionDigits(decimals, 0);
      return numberWith(d, d).format(Number(v) || 0);
    },
    time: (d) => timeFmt.format(d),
    day: (d) => dayFmt.format(d),
    weekday: (d) => weekdayFmt.format(d),
    month: (d) => monthFmt.format(d),
    dateTime: (d) => `${dayFmt.format(d)} ${timeFmt.format(d)}`,
    pattern(p) {
      return (d) => {
        if (!(d instanceof Date)) return String(d);
        const parts: Readonly<Record<string, string>> = {
          ddd: weekdayFmt.format(d), dd: pad(d.getDate()), d: String(d.getDate()),
          HH: pad(d.getHours()), mm: pad(d.getMinutes()), MM: pad(d.getMonth() + 1),
        };
        return p.replace(/ddd|dd|d|HH|mm|MM/g, (t) => parts[t] ?? t);
      };
    },
  };
}
