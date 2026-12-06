// Number and date formatting that follows the user's Home Assistant profile (hass.locale).

// hass.locale.number_format → Intl locale (same mapping as the Home Assistant frontend).
function numberLocale({ language, number_format: format }) {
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
function hourCycle({ time_format: format }) {
  if (format === '12') return 'h12';
  if (format === '24') return 'h23';
  return undefined;
}

// A NumberFormat that never shows "-0" for values that round to zero (signDisplay "negative" where supported).
function numberFormat(locale, options) {
  try {
    return new Intl.NumberFormat(locale, { ...options, signDisplay: 'negative' });
  } catch {
    return new Intl.NumberFormat(locale, options);
  }
}

const cache = new Map();

/**
 * Formatter for a hass.locale object ({language, number_format, time_format}).
 * number(v, precision) never pads zeros: at most `precision` decimals ("0", "0.3", "0.25").
 * fixed(v, digits) always shows `digits` decimals ("0.5", "1.0"): axis ticks.
 */
export function createFormatter(locale = {}) {
  const key = `${locale.language}|${locale.number_format}|${locale.time_format}`;
  if (cache.has(key)) return cache.get(key);
  const language = locale.language || 'en';
  const dateLocale = locale.time_format === 'system' ? undefined : language;
  const numLocale = numberLocale({ ...locale, language });
  const grouping = locale.number_format === 'none' ? false : undefined;
  const numbers = new Map();
  const cycle = hourCycle(locale);
  // Like Home Assistant: "1:00 PM" with a 12-hour clock, "13:00" / "01:00" with a 24-hour clock.
  const twelve = new Intl.DateTimeFormat(dateLocale, { hour: 'numeric', hourCycle: cycle }).resolvedOptions().hour12;
  const timeFmt = new Intl.DateTimeFormat(dateLocale, { hour: twelve ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: cycle });
  const dayFmt = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'numeric' });
  const weekdayFmt = new Intl.DateTimeFormat(language, { weekday: 'short' });
  const numberWith = (min, max) => {
    const k = `${min}|${max}`;
    if (!numbers.has(k)) {
      numbers.set(k, numberFormat(numLocale, { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: grouping }));
    }
    return numbers.get(k);
  };
  const valid = (v) => v != null && v !== '' && Number.isFinite(Number(v));
  // Intl rejects fraction digits outside 0–100; precision from YAML may be anything.
  const digits = (p, fallback) => {
    const n = Math.round(Number(p));
    return Number.isFinite(n) ? Math.min(20, Math.max(0, n)) : fallback;
  };

  const f = {
    language,
    number(v, precision = 1) {
      if (!valid(v)) return '–';
      return numberWith(0, digits(precision, 1)).format(Number(v) || 0);
    },
    fixed(v, decimals = 0) {
      if (!valid(v)) return '–';
      const d = digits(decimals, 0);
      return numberWith(d, d).format(Number(v) || 0);
    },
    time: (d) => timeFmt.format(d),
    day: (d) => dayFmt.format(d),
    weekday: (d) => weekdayFmt.format(d),
    dateTime: (d) => `${dayFmt.format(d)} ${timeFmt.format(d)}`,
    /** Time pattern from YAML: HH, mm, d, dd, MM, ddd (short weekday). */
    pattern(p) {
      return (d) => {
        if (!(d instanceof Date)) return String(d);
        const pad = (n) => String(n).padStart(2, '0');
        return p.replace(/ddd|dd|d|HH|mm|MM/g, (t) => ({
          ddd: weekdayFmt.format(d), dd: pad(d.getDate()), d: String(d.getDate()),
          HH: pad(d.getHours()), mm: pad(d.getMinutes()), MM: pad(d.getMonth() + 1),
        })[t]);
      };
    },
  };
  cache.set(key, f);
  return f;
}
