// A deterministic fake Home Assistant object for tests and the demo page (plain ES module: Node and browser).
//
//   const hass = createFakeHass({now: Date.parse('2026-12-06T13:45:00Z')});   // fixed clock (tests)
//   const hass = createFakeHass();                                             // follows Date.now() (demo)
//
// No randomness: every value is a formula of the time (local hour of day, slow hash-based "weather" noise), so
// the same clock gives the same data, the future (forecasts, tomorrow's prices) too. `callWS` answers the two
// messages the card sends:
//   history/history_during_period      compressed format {entity: [{s, lu (seconds), a?}]}, the state at
//                                      start_time first, `a` only when no_attributes is false
//   recorder/statistics_during_period  {entity: [{start, end (ms), mean/min/max or sum/state/change}]} for
//                                      5minute | hour | day | week | month, only the requested types
// and `connection.subscribeMessage` the forecast subscription:
//   weather/subscribe_forecast         {type, forecast: [...]} right after subscribing (hourly and daily; twice_daily
//                                      is not supported, as with many weather integrations)
// Lists in attributes, as integrations keep them: a Nordpool-style price sensor (raw_today / raw_tomorrow of
// {start, end, value}, tomorrow from 13:00), a price map {"<ISO time>": value}, a tariff with local times without
// offset ({dtime: "2026-12-06 00:15:00", price}) and Solcast-style PV forecasts (detailedForecast). A month forecast
// sensor projects the house energy of the month so far onto the whole month (a `state:` dataset).
// Every websocket message is recorded in `hass.calls`; running forecast subscriptions in `hass.subscriptions`.

const MIN = 6e4;
const H = 36e5;
const D = 864e5;

// --- Deterministic noise ------------------------------------------------------------------------------------

/** Integer hash of (seed, n) → [0, 1). */
function hash(seed, n) {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(n | 0, 0x85ebca77);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in [0, 1): hash knots every `period` ms, cosine-interpolated. */
function smooth(seed, t, period) {
  const x = t / period;
  const k = Math.floor(x);
  const u = (1 - Math.cos(Math.PI * (x - k))) / 2;
  const a = hash(seed, k);
  return a + (hash(seed, k + 1) - a) * u;
}

/** Local hour of day as a fraction (14.5 = 14:30). */
function hourOf(t) {
  const d = new Date(t);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

/** 1 between hours a and b, with half-hour ramps at both ends (wraps past midnight when a > b). */
function bump(h, a, b) {
  const clamp = (x) => Math.max(0, Math.min(1, x));
  if (a > b) return Math.max(bump(h, a, 24.5), bump(h, -0.5, b));
  return clamp((h - a) / 0.5 + 0.5) * clamp((b - h) / 0.5 + 0.5);
}

const round = (v, decimals) => Math.round(v * 10 ** decimals) / 10 ** decimals;

// --- Signals --------------------------------------------------------------------------------------------------

// Indoor temperature: a daily curve (warmest at `peak`), slow drift and a little sensor noise.
const indoor = ({ base, amp, peak, seed }) => (t) => round(
  base + amp * Math.cos((2 * Math.PI * (hourOf(t) - peak)) / 24)
    + 0.6 * (smooth(seed, t, 1.7 * D) - 0.5) + 0.25 * (smooth(seed + 1, t, 70 * MIN) - 0.5),
  1,
);

// Outdoor temperature: a December day, warmest mid-afternoon, with weather fronts over a few days.
const outdoor = (t) => round(
  1.5 + 3.2 * Math.cos((2 * Math.PI * (hourOf(t) - 14.5)) / 24)
    + 7 * (smooth(31, t, 2.3 * D) - 0.5) + 0.8 * (smooth(32, t, 2 * H) - 0.5),
  1,
);

// Humidifier: a cycle every 2.5 hours, every one at night and some during the day. Humidity rises while it
// runs and decays towards a slowly drifting baseline after (drier in the afternoon).
const CYCLE = 150 * MIN;
function humidifierCycle(t) {
  const k = Math.floor(t / CYCLE);
  const night = bump(hourOf(k * CYCLE), 21, 7);
  const minutes = night > 0.5 ? 35 + 25 * hash(41, k) : hash(44, k) < 0.45 ? 15 + 15 * hash(41, k) : 0;
  return { pos: t - k * CYCLE, on: Math.round(minutes) * MIN };
}
const humidifierState = (t) => {
  const { pos, on } = humidifierCycle(t);
  return pos < on ? 'on' : 'off';
};
const humidifierAttributes = (t) => {
  const night = hourOf(t) >= 22 || hourOf(t) < 7;
  return { humidity: night ? 50 : 45, mode: night ? 'sleep' : 'normal', min_humidity: 30, max_humidity: 80 };
};
const humidity = (t) => {
  const { pos, on } = humidifierCycle(t);
  const low = 39 + 2.5 * smooth(42, t, 1.3 * D) + 1.2 * Math.cos((2 * Math.PI * (hourOf(t) - 4)) / 24);
  const rise = on / MIN / 5.5;
  const v = pos < on ? low + rise * Math.sqrt(pos / on) : low + rise * Math.exp(-(pos - on) / (45 * MIN));
  return round(v + 0.3 * (smooth(43, t, 20 * MIN) - 0.5), 1);
};

// Solar: a bell curve over the day, scaled by the day's weather and passing clouds (W).
const sunBell = (t) => {
  const h = hourOf(t);
  const rise = 6.8;
  const set = 17.2;
  return h <= rise || h >= set ? 0 : Math.sin((Math.PI * (h - rise)) / (set - rise)) ** 2;
};
const clearSky = (t) => 0.35 + 0.65 * smooth(51, t, 1.4 * D);
const solar = (t) => {
  const bell = sunBell(t);
  if (!bell) return 0;
  const clear = clearSky(t);
  const clouds = 1 - (1 - clear) * 0.8 * smooth(52, t, 25 * MIN);
  return Math.round(4800 * bell * clear * clouds);
};

// House: base load, a fridge compressor, morning and evening activity, and short appliance peaks (W).
const house = (t) => {
  const h = hourOf(t);
  const minute = Math.floor(t / MIN);
  const morning = bump(h, 6.3, 8.4);
  const evening = bump(h, 16.8, 22.3);
  let w = 210 + 90 * smooth(61, t, 50 * MIN);
  if (minute % 47 < 16) w += 95;
  w += 380 * morning + 620 * evening + 120 * bump(h, 9, 16);
  const slot = Math.floor(t / (20 * MIN));
  const chance = 0.35 * Math.max(morning, evening) + 0.05;
  const from = Math.floor(hash(63, slot) * 12);
  const length = 3 + Math.floor(hash(64, slot) * 8);
  const at = minute - slot * 20;
  if (hash(62, slot) < chance && at >= from && at < from + length) w += 1100 + 1900 * hash(65, slot);
  return Math.round(w);
};

// Devices with their own energy meters (W): a heat pump that works harder in the cold, a washer on some days, a
// dishwasher every evening, an oven before dinner on most days.
const localDay = (t) => {
  const d = new Date(t);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / D);
};
const heatPump = (t) => Math.round(Math.max(0, 15 - outdoor(t)) * 24 * (0.8 + 0.4 * smooth(91, t, 3 * H)));
const washer = (t) => {
  const h = hourOf(t);
  if (hash(92, localDay(t)) >= 0.5 || h < 10 || h >= 11.5) return 1;
  return h < 10.35 ? 2000 : 250;
};
const dishwasher = (t) => {
  const h = hourOf(t);
  if (h >= 20.5 && h < 20.9) return 1800;
  if (h >= 20.9 && h < 21.6) return 100;
  return h >= 21.6 && h < 21.9 ? 1800 : 0.5;
};
const oven = (t) => {
  const h = hourOf(t);
  return hash(93, localDay(t)) < 0.6 && h >= 17.5 && h < 18.4 ? 2200 : 0;
};

// --- Lists in attributes and forecasts --------------------------------------------------------------------------

const pad = (n) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localClock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
/** Local time with the zone's offset, as most integrations write it: "2026-12-06T10:00:00+01:00". */
function isoLocal(t) {
  const d = new Date(t);
  const offset = -d.getTimezoneOffset();
  return `${localDate(d)}T${localClock(d)}${offset < 0 ? '-' : '+'}${pad(offset / 60)}:${pad(offset % 60)}`;
}
/** Local time without offset, as some providers write it: "2026-12-06 00:15:00". */
const naiveLocal = (t) => `${localDate(new Date(t))} ${localClock(new Date(t))}`;
/** UTC as Home Assistant writes forecast times: "2026-12-06T13:00:00+00:00". */
const isoUtc = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, '+00:00');
/** Local midnight of the day containing t, `days` later. */
function midnight(t, days = 0) {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}
/** The instants of a local day, every `step` ms (a day of 23, 24 or 25 hours). */
function dayTimes(day, step) {
  const out = [];
  for (let t = day; t < midnight(day, 1); t += step) out.push(t);
  return out;
}

// Electricity price (EUR/kWh) per hour: cheap at night and at midday, expensive in the morning and evening.
const price = (t) => {
  const h = hourOf(t);
  return round(0.08 + 0.08 * bump(h, 6.5, 9) + 0.14 * bump(h, 16.5, 21) - 0.03 * bump(h, 11, 15)
    + 0.05 * smooth(71, t, 1.1 * D) + 0.015 * hash(72, Math.floor(t / H)), 3);
};
// Day-ahead prices are published in the afternoon: tomorrow's list is there from 13:00.
const published = (t) => hourOf(t) >= 13;
const nordpool = (t) => {
  const items = (day) => dayTimes(day, H).map((s) => ({ start: isoLocal(s), end: isoLocal(s + H), value: price(s) }));
  const tomorrow = published(t) ? items(midnight(t, 1)) : [];
  return { raw_today: items(midnight(t)), raw_tomorrow: tomorrow, tomorrow_valid: tomorrow.length > 0, today: dayTimes(midnight(t), H).map(price) };
};
// The same prices as a map {"<ISO time>": EUR/MWh}.
const priceMap = (t) => {
  const hours = [...dayTimes(midnight(t), H), ...(published(t) ? dayTimes(midnight(t, 1), H) : [])];
  return { prices: Object.fromEntries(hours.map((s) => [isoLocal(s), Math.round(price(s) * 1000)])) };
};
// A 15-minute tariff (PLN/MWh) whose items carry the local end of their quarter hour, without offset.
const tariff = (t) => {
  const quarters = [...dayTimes(midnight(t), 15 * MIN), ...(published(t) ? dayTimes(midnight(t, 1), 15 * MIN) : [])];
  return { prices: quarters.map((s) => ({ dtime: naiveLocal(s + 15 * MIN), price: round(price(s) * 4250 + 40 * (smooth(73, s, 40 * MIN) - 0.5), 2) })) };
};

// Solcast-style PV forecast (kW) per half hour of a day, with its 10 % and 90 % estimates.
const pvEstimate = (t) => round(4.8 * sunBell(t) * (0.15 + 0.85 * clearSky(t)), 4);
const solcast = (dayOffset) => (t) => {
  const items = dayTimes(midnight(t, dayOffset), 30 * MIN).map((s) => {
    const p = pvEstimate(s + 15 * MIN);
    return { period_start: isoLocal(s), pv_estimate: p, pv_estimate10: round(p * 0.55, 4), pv_estimate90: round(Math.min(4.8 * sunBell(s + 15 * MIN), p * 1.3), 4) };
  });
  return { detailedForecast: items };
};
const solcastTotal = (dayOffset) => (t) => round(dayTimes(midnight(t, dayOffset), 30 * MIN).reduce((sum, s) => sum + pvEstimate(s + 15 * MIN) / 2, 0), 2);

// Weather: clouds and showers from slow noise, the outdoor temperature from above.
const precipitation = (t) => Math.max(0, round((smooth(82, t, 5 * H) - 0.62) * 4, 1));
const cloudiness = (t) => smooth(81, t, 9 * H);
function condition(t) {
  if (precipitation(t) > 0) return outdoor(t) < 1 ? 'snowy' : 'rainy';
  if (cloudiness(t) > 0.6) return 'cloudy';
  if (cloudiness(t) > 0.35) return 'partlycloudy';
  return sunBell(t) > 0 ? 'sunny' : 'clear-night';
}
const weatherAt = (t) => ({
  condition: condition(t),
  temperature: outdoor(t),
  precipitation: precipitation(t),
  precipitation_probability: Math.round(100 * Math.min(1, smooth(82, t, 5 * H) * 1.2)),
  humidity: Math.round(70 + 25 * smooth(83, t, 6 * H)),
  wind_speed: round(4 + 18 * smooth(84, t, 7 * H), 1),
  wind_bearing: Math.round(360 * smooth(85, t, 30 * H)),
  cloud_coverage: Math.round(100 * cloudiness(t)),
});
// Forecasts from the current hour (hourly, 48 items) or from today's local midnight (daily, 7 items).
const FORECASTS = {
  hourly: (now) => Array.from({ length: 48 }, (_, i) => {
    const t = Math.floor(now / H) * H + i * H;
    return { datetime: isoUtc(t), ...weatherAt(t) };
  }),
  daily: (now) => Array.from({ length: 7 }, (_, i) => {
    const day = midnight(now, i);
    const hours = dayTimes(day, H);
    const temperatures = hours.map(outdoor);
    return {
      datetime: isoUtc(day),
      condition: condition(day + 12 * H),
      temperature: Math.max(...temperatures),
      templow: Math.min(...temperatures),
      precipitation: round(hours.reduce((sum, h) => sum + precipitation(h), 0), 1),
      precipitation_probability: weatherAt(day + 12 * H).precipitation_probability,
      wind_speed: weatherAt(day + 12 * H).wind_speed,
    };
  }),
};

// --- Entities -------------------------------------------------------------------------------------------------

const POWER_STEP = 2 * MIN;
const measurement = (name, unit, deviceClass, step, value) => ({
  step, value, attributes: { unit_of_measurement: unit, friendly_name: name, device_class: deviceClass, state_class: 'measurement' },
});
const ENERGY = {
  'sensor.house_energy': { name: 'House energy', power: house, meter: 18234.6, base: 9120.4 },
  'sensor.solar_energy': { name: 'Solar energy', power: solar, meter: 6581.2, base: 3302.7 },
  'sensor.grid_import_energy': { name: 'Grid import', power: (t) => Math.max(0, house(t) - solar(t)), meter: 14410.9, base: 7406.1 },
  'sensor.grid_export_energy': { name: 'Grid export', power: (t) => Math.max(0, solar(t) - house(t)), meter: 2757.5, base: 1588.3 },
  'sensor.heat_pump_energy': { name: 'Heat pump energy', power: heatPump, meter: 9876.5, base: 5120.2 },
  'sensor.washer_energy': { name: 'Washer energy', power: washer, meter: 412.3, base: 220.1 },
  'sensor.dishwasher_energy': { name: 'Dishwasher energy', power: dishwasher, meter: 655.8, base: 310.4 },
  'sensor.oven_energy': { name: 'Oven energy', power: oven, meter: 534.2, base: 287.9 },
};

function entities() {
  const out = {
    'sensor.living_room_temperature': measurement('Living room temperature', '°C', 'temperature', 5 * MIN, indoor({ base: 21.4, amp: 0.7, peak: 19, seed: 11 })),
    'sensor.bedroom_temperature': measurement('Bedroom temperature', '°C', 'temperature', 5 * MIN, indoor({ base: 19.3, amp: 0.5, peak: 21, seed: 13 })),
    'sensor.kitchen_temperature': measurement('Kitchen temperature', '°C', 'temperature', 5 * MIN, indoor({ base: 21.9, amp: 0.9, peak: 18.5, seed: 15 })),
    'sensor.office_temperature': measurement('Office temperature', '°C', 'temperature', 5 * MIN, indoor({ base: 20.6, amp: 0.8, peak: 15, seed: 17 })),
    'sensor.kids_room_temperature': measurement('Kids room temperature', '°C', 'temperature', 5 * MIN, indoor({ base: 21, amp: 0.6, peak: 20, seed: 19 })),
    'sensor.outdoor_temperature': measurement('Outdoor temperature', '°C', 'temperature', 5 * MIN, outdoor),
    'sensor.bedroom_humidity': measurement('Bedroom humidity', '%', 'humidity', MIN, humidity),
    'sensor.solar_power': measurement('Solar power', 'W', 'power', POWER_STEP, solar),
    'sensor.house_power': measurement('House power', 'W', 'power', POWER_STEP, house),
    'humidifier.bedroom': {
      step: MIN,
      value: humidifierState,
      dynamicAttributes: humidifierAttributes,
      attributes: { friendly_name: 'Bedroom humidifier', device_class: 'humidifier' },
    },
    'input_number.humidity_goal_min': { step: H, value: () => 45, attributes: { friendly_name: 'Humidity goal from', unit_of_measurement: '%', min: 30, max: 70, step: 1 } },
    'input_number.humidity_goal_max': { step: H, value: () => 55, attributes: { friendly_name: 'Humidity goal to', unit_of_measurement: '%', min: 30, max: 70, step: 1 } },
    'sensor.electricity_price': {
      step: H, value: price, dynamicAttributes: nordpool,
      attributes: { friendly_name: 'Electricity price', unit_of_measurement: 'EUR/kWh', currency: 'EUR', state_class: 'measurement' },
    },
    'sensor.spot_price': { step: H, value: (t) => Math.round(price(t) * 1000), dynamicAttributes: priceMap, attributes: { friendly_name: 'Spot price', unit_of_measurement: 'EUR/MWh' } },
    'sensor.dynamic_tariff': {
      step: 15 * MIN, value: (t) => round(price(t) * 4250, 2), dynamicAttributes: tariff,
      attributes: { friendly_name: 'Dynamic tariff', unit_of_measurement: 'PLN/MWh' },
    },
    'sensor.solar_forecast_today': {
      step: H, value: solcastTotal(0), dynamicAttributes: solcast(0),
      attributes: { friendly_name: 'Solar forecast today', unit_of_measurement: 'kWh', device_class: 'energy' },
    },
    'sensor.solar_forecast_tomorrow': {
      step: H, value: solcastTotal(1), dynamicAttributes: solcast(1),
      attributes: { friendly_name: 'Solar forecast tomorrow', unit_of_measurement: 'kWh', device_class: 'energy' },
    },
    'sensor.house_energy_month_forecast': {
      step: H, monthForecast: 'sensor.house_energy',
      attributes: { friendly_name: 'House energy this month, forecast', unit_of_measurement: 'kWh', device_class: 'energy' },
    },
    'weather.home': {
      step: H, value: condition, forecast: FORECASTS,
      dynamicAttributes: (t) => {
        const { temperature, humidity, wind_speed, wind_bearing, cloud_coverage } = weatherAt(t);
        return { temperature, humidity, wind_speed, wind_bearing, cloud_coverage };
      },
      attributes: { friendly_name: 'Home', temperature_unit: '°C', wind_speed_unit: 'km/h', precipitation_unit: 'mm', supported_features: 3 },
    },
  };
  for (const [id, e] of Object.entries(ENERGY)) {
    out[id] = {
      step: 5 * MIN,
      energy: e,
      attributes: { unit_of_measurement: 'kWh', friendly_name: e.name, device_class: 'energy', state_class: 'total_increasing' },
    };
  }
  return out;
}

// --- Calendar periods (local time, weeks from Monday) -----------------------------------------------------------

function periodStart(period, t) {
  if (period === '5minute') return Math.floor(t / (5 * MIN)) * 5 * MIN;
  const d = new Date(t);
  d.setMinutes(0, 0, 0);
  if (period === 'hour') return d.getTime();
  d.setHours(0);
  if (period === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (period === 'month') d.setDate(1);
  return d.getTime();
}

function periodEnd(period, start) {
  if (period === '5minute') return start + 5 * MIN;
  if (period === 'hour') return start + H;
  const d = new Date(start);
  if (period === 'day') d.setDate(d.getDate() + 1);
  else if (period === 'week') d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

const PERIODS = ['5minute', 'hour', 'day', 'week', 'month'];
const TYPES = ['mean', 'min', 'max', 'sum', 'state', 'change'];

// --- The fake -------------------------------------------------------------------------------------------------

/**
 * @param {object} [o]
 * @param {number | () => number} [o.now]  the clock: a fixed time (ms) or a function; default Date.now
 * @param {string} [o.language]            hass.locale.language
 */
export function createFakeHass({ now = () => Date.now(), language = 'en' } = {}) {
  const clock = typeof now === 'function' ? now : () => now;
  const all = entities();

  // Energy meters: kWh between two times, as the integral of the power signal held between samples.
  const integrate = (power, a, b) => {
    let total = 0;
    for (let g = Math.floor(a / POWER_STEP) * POWER_STEP; g < b; g += POWER_STEP) {
      const lo = Math.max(a, g);
      const hi = Math.min(b, g + POWER_STEP);
      if (hi > lo) total += power(g) * (hi - lo);
    }
    return total / 3.6e9;
  };
  // Cumulative kWh since `anchor` (negative before it): whole hours cached outwards from the anchor, plus the
  // partial hour. P(k) is the total at anchor + k hours.
  const anchor = Math.floor(clock() / H) * H;
  const meters = new Map();
  const cumulative = (id, t) => {
    const { power } = ENERGY[id];
    const hourEnergy = (i) => integrate(power, anchor + i * H, anchor + (i + 1) * H);
    if (!meters.has(id)) meters.set(id, { after: [0], before: [0] });
    const m = meters.get(id);
    const k = Math.floor((t - anchor) / H);
    let p;
    if (k >= 0) {
      while (m.after.length <= k) m.after.push(m.after[m.after.length - 1] + hourEnergy(m.after.length - 1));
      p = m.after[k];
    } else {
      while (m.before.length <= -k) m.before.push(m.before[m.before.length - 1] - hourEnergy(-m.before.length));
      p = m.before[-k];
    }
    return p + integrate(power, anchor + k * H, t);
  };

  // The energy of the month so far, projected onto the whole month (at least a day of it counted).
  const monthForecast = (meter, t) => {
    const d = new Date(t);
    const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    return round((cumulative(meter, t) - cumulative(meter, start)) * (end - start) / Math.max(t - start, D), 1);
  };
  // The state at time t: the last sample at or before t (sensors report every `step`).
  const valueAt = (id, t) => {
    const e = all[id];
    const g = Math.floor(t / e.step) * e.step;
    if (e.monthForecast) return monthForecast(e.monthForecast, g);
    return e.energy ? round(e.energy.meter + cumulative(id, g), 2) : e.value(g);
  };
  const attributesAt = (id, t) => ({ ...all[id].attributes, ...(all[id].dynamicAttributes ? all[id].dynamicAttributes(t) : {}) });

  function stateObject(id, t) {
    const e = all[id];
    const value = String(valueAt(id, t));
    // Last change: walk back over the samples while the state stays the same (at most a day).
    let changed = Math.floor(t / e.step) * e.step;
    for (let i = 0; i < D / e.step && String(valueAt(id, changed - e.step)) === value; i += 1) changed -= e.step;
    const iso = new Date(changed).toISOString();
    return { entity_id: id, state: value, attributes: attributesAt(id, t), last_changed: iso, last_updated: iso, context: { id: `fake-${id}` } };
  }

  function history(msg) {
    const end = Math.min(msg.end_time ? Date.parse(msg.end_time) : clock(), clock());
    const start = Date.parse(msg.start_time);
    const withAttributes = msg.no_attributes === false;
    const out = {};
    if (!(end > start)) return out;
    for (const id of msg.entity_ids || []) {
      const e = all[id];
      if (!e) continue;
      const row = (t) => {
        const r = { s: String(valueAt(id, t)), lu: t / 1000 };
        if (withAttributes) r.a = attributesAt(id, t);
        return r;
      };
      // The state at start_time comes first, then one row per sample where the state (or attributes) changed.
      const rows = [row(start)];
      let last = rows[0].s + (withAttributes ? JSON.stringify(rows[0].a) : '');
      for (let t = Math.floor(start / e.step) * e.step + e.step; t <= end; t += e.step) {
        const r = row(t);
        const key = r.s + (withAttributes ? JSON.stringify(r.a) : '');
        if (key === last) continue;
        last = key;
        rows.push(r);
      }
      out[id] = rows;
    }
    return out;
  }

  function statistics(msg) {
    const period = msg.period || 'hour';
    if (!PERIODS.includes(period)) throw new Error(`fake hass: unknown statistics period "${period}"`);
    const types = (msg.types || TYPES).filter((x) => TYPES.includes(x));
    const start = Date.parse(msg.start_time);
    const end = Math.min(msg.end_time ? Date.parse(msg.end_time) : Infinity, clock());
    // Like the recorder: 5-minute statistics exist up to the last full 5 minutes, hourly ones up to the last full
    // hour. Days, weeks and months are reduced from hours, so the period in progress holds the hours so far.
    const compiled = period === '5minute' ? Math.floor(clock() / (5 * MIN)) * 5 * MIN : Math.floor(clock() / H) * H;
    const out = {};
    for (const id of msg.statistic_ids || []) {
      const e = all[id];
      if (!e || (!e.energy && (!e.value || Number.isNaN(Number(e.value(start)))))) continue;
      const rows = [];
      // Short periods start at or after start_time; longer ones start at the period containing it.
      let s = periodStart(period, start);
      if ((period === '5minute' || period === 'hour') && s < start) s = periodEnd(period, s);
      for (; s < end && s < compiled; s = periodEnd(period, s)) {
        const pe = periodEnd(period, s);
        if ((period === '5minute' || period === 'hour') && pe > compiled) break;
        const from = Math.max(s, period === '5minute' || period === 'hour' ? s : Math.ceil(start / H) * H);
        const to = Math.min(pe, compiled);
        if (to <= from) continue;
        const r = { start: s, end: pe };
        if (e.energy) {
          const total = cumulative(id, to);
          const values = { sum: round(e.energy.base + total, 3), state: round(e.energy.meter + total, 3), change: round(total - cumulative(id, from), 3) };
          for (const x of types) if (x in values) r[x] = values[x];
        } else {
          const samples = [];
          for (let t = Math.ceil(from / e.step) * e.step; t < to; t += e.step) samples.push(Number(e.value(t)));
          if (!samples.length) continue;
          const values = {
            mean: round(samples.reduce((a, b) => a + b, 0) / samples.length, 3),
            min: Math.min(...samples),
            max: Math.max(...samples),
          };
          for (const x of types) if (x in values) r[x] = values[x];
        }
        rows.push(r);
      }
      out[id] = rows;
    }
    return out;
  }

  const calls = [];
  const subscriptions = [];
  const hass = {
    calls,
    subscriptions,
    locale: { language },
    language,
    themes: { theme: 'default', darkMode: false },
    states: {},
    async callWS(msg) {
      calls.push(msg);
      if (msg.type === 'history/history_during_period') return history(msg);
      if (msg.type === 'recorder/statistics_during_period') return statistics(msg);
      throw new Error(`fake hass: unsupported message "${msg.type}"`);
    },
    connection: {
      async subscribeMessage(callback, msg) {
        calls.push(msg);
        if (msg.type !== 'weather/subscribe_forecast') throw new Error(`fake hass: unsupported subscription "${msg.type}"`);
        const forecasts = all[msg.entity_id]?.forecast;
        if (!forecasts) throw { code: 'invalid_entity_id', message: `Weather entity not found: ${msg.entity_id}` };
        const make = forecasts[msg.forecast_type];
        if (!make) throw { code: 'not_supported', message: `Weather entity does not support '${msg.forecast_type}' forecast` };
        const subscription = { message: msg, callback };
        subscriptions.push(subscription);
        // Like Home Assistant: the current forecast right after the subscription is accepted.
        setTimeout(() => {
          if (subscriptions.includes(subscription)) callback({ type: msg.forecast_type, forecast: make(clock()) });
        }, 0);
        return async () => {
          const i = subscriptions.indexOf(subscription);
          if (i >= 0) subscriptions.splice(i, 1);
        };
      },
    },
  };
  const t0 = clock();
  for (const id of Object.keys(all)) hass.states[id] = stateObject(id, t0);
  return hass;
}

/** Entity ids the fake knows. */
export const FAKE_ENTITIES = Object.keys(entities());
