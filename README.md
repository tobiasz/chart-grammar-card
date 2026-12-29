# Chart Grammar Card

A Home Assistant dashboard card that exposes the grammar of [TanStack Charts](https://tanstack.com/charts) in YAML.
Instead of a list of series you describe **datasets** from Home Assistant (history, long-term statistics, intervals
when something was on, attributes, lists kept in attributes such as price and PV forecasts, weather forecasts), shaped
by TanStack's data transforms (`rollingWindow`, `groupBy`, `binX`, `normalize`…), and **marks** (layers) named and
configured exactly as in the TanStack Charts documentation: `lineY`, `areaY`, `differenceY`, `barY`, `rect`, `cell`,
`ruleY`, `facet`… Whatever YAML does not cover, you can write in JS.

![Four example cards in a dark theme: humidity with humidifier bands and a comfort zone, solar versus house power, today versus yesterday, grid energy bought and sold](https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/docs/images/overview-dark.png)

**[Live demo](https://tobiasz.github.io/grammar-cards/)**: every example of both cards, drawn in your browser from
made-up data, with its YAML to copy.

Status: early (0.x). Built on TanStack Charts 1.x (stable API). Not affiliated with TanStack.

Cards on one dashboard can share a time range, as in Grafana: buttons for 24 h, 7 days, 30 days or a year that every
card follows, charts and tables alike (see [Shared time range](#shared-time-range), with a recording).

Simple charts need no YAML: a few entities as lines, areas, bars, a pie or a gauge, from history or statistics, are made in the
card's [visual editor](#visual-editor).

Using an AI assistant to write your cards? Give it [AI.md](AI.md)
([raw](https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/AI.md)): every option, the usual mistakes and
tested examples in one file.

Coming from apexcharts-card? [MIGRATION.md](MIGRATION.md) is a guide written for an AI agent that rewrites your cards
(option mapping tables, what is not supported yet, a worked example). A card without `data:` that has `series:`,
`entities:` or a top-level `entity:` says which card that syntax comes from and points there.

## Installation

**Marketplace (HACS)**: search for *Chart Grammar Card* in the Marketplace (HACS on Home Assistant before 2026.11),
download it and reload the browser. Or open it there straight away:

[![Open Marketplace repository on My Home Assistant](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=tobiasz&repository=chart-grammar-card&category=plugin)

**Manual**: copy `dist/chart-grammar-card.js` to `/config/www/`, then add it under *Settings → Dashboards → ⋮ →
Resources* as a JavaScript module: `/local/chart-grammar-card.js`.

Then add it to a dashboard from the card picker (*Add card*, search for *Chart Grammar*): the preview draws one of
your own sensors, a temperature if you have one, as a starting point for the visual editor.

## Visual editor

The card's dialog has a visual editor for simple charts of a few entities:

- **Entities**: sensors (and `input_number`, `number`, `counter`), each with its color. Picking meters only (energy,
  gas, water: `state_class: total` or `total_increasing`) turns the chart into bars of what each used, from
  long-term statistics.
- **Chart**: lines, areas, bars, a [pie](#pie-pie-and-donut-charts) or a [gauge](#gauge-gauges-and-rings); lines
  and areas smooth or not, a pie as a donut with the total in the middle or not, a gauge on a scale of your own (empty:
  0 to 100 for values in %), with a needle for one entity. Several entities in a gauge are rings.
- **Data**: history (every recorded value, usually kept for about 10 days), as it is or averaged per 5 or 15 minutes
  or per hour; or long-term statistics: the mean, minimum, maximum or the amount used (`change`) per hour, day, week
  or month. A pie or gauge also takes the entities' state now.
- **Time**: the last 24 hours, 7 or 30 days or 12 months, and time range buttons on the card for lines and areas,
  shared by the cards of one group ([Shared time range](#shared-time-range)). Bars stand on the span: today by the
  hour, 7 or 30 days by the day, 12 months by the month. A pie or gauge adds up today, the last 7 or 30 days or 12
  months: a meter's use in it, or the average of the other values.
- **Card**: a title, an icon, and the entities' current values in the [header](#header-values-above-the-chart).

It writes the YAML this README describes, so *Show code editor* shows what it made, to take further by hand. It keeps
as written the options it does not show: `height`, `refresh`, `live`, `interactions`, `legend`, `tooltip`,
`highlight`, `accessibility`, `scales`, `guides`, `margin`, `clip`, `focus`, and Home Assistant's own (`grid_options`,
`visibility`, …). A card with anything else (another layer, a transform, `facet`, yesterday next to today) opens in
the code editor, and the dialog names what the visual editor cannot show. The editor speaks English and Polish.

## Quick start

```yaml
type: custom:chart-grammar-card
name: Bedroom humidity
icon: mdi:water-percent
span: 24h
header:
  - {entity: sensor.bedroom_humidity, name: now, precision: 0}
data:
  rh: {history: sensor.bedroom_humidity, resample: 15min}
  humidifier: {history: humidifier.bedroom, as: intervals, when: 'on'}
marks:
  - rect: {data: humidifier, x1: start, x2: end, y: full, fill: '#38bdf8', fillOpacity: 0.13, inset: 0, decorative: true}
  - ruleY: {values: [40, 55], stroke: '#34d399', strokeDasharray: '4 4'}
  - lineY: {data: rh, x: t, y: v, stroke: '#38bdf8', curve: smooth, label: humidity, unit: '%', precision: 0}
  - crosshair: {x: true, y: false}
```

## Examples

Every file in [`examples/`](examples) is a complete card (tested in CI against a simulated Home Assistant):

| Example | Shows |
| --- | --- |
| [humidity-and-humidifier](examples/humidity-and-humidifier.yaml) | a line, on/off intervals as full-height bands, a comfort zone, threshold rules |
| [solar-vs-house](examples/solar-vs-house.yaml) | `differenceY` between two entities (surplus and shortfall fills) |
| [today-vs-yesterday](examples/today-vs-yesterday.yaml) | a dataset `offset: -1d` and a legend from labels |
| [grid-energy-bought-sold](examples/grid-energy-bought-sold.yaml) | daily statistics as grouped bars |
| [energy-today-vs-yesterday-hourly](examples/energy-today-vs-yesterday-hourly.yaml) | today's and yesterday's hours as grouped bars: two datasets combined with `from: [today, yesterday]` |
| [energy-heatmap](examples/energy-heatmap.yaml) | hour × day `cell` heatmap with a continuous color legend |
| [room-temperatures](examples/room-temperatures.yaml) | small multiples (`facet`) with shared axes |
| [rooms-zoom-sync](examples/rooms-zoom-sync.yaml) | [interactions](#interactions): a legend that hides rooms, drag to zoom, a sync group with the humidity card |
| [house-power-sparkline](examples/house-power-sparkline.yaml) | a compact chart without axes |
| [humidifier-runtime-definition](examples/humidifier-runtime-definition.yaml) | the JS `definition` escape hatch |
| [electricity-price](examples/electricity-price.yaml) | hourly prices for today and tomorrow from a list in attributes (`list:`), bars colored by price, a "now" rule |
| [weather-forecast](examples/weather-forecast.yaml) | `forecast:` datasets: a daily low–high band and the hourly temperature |
| [pv-forecast-vs-actual](examples/pv-forecast-vs-actual.yaml) | a Solcast-style PV forecast list against measured solar power, with its 10–90% band |
| [outdoor-rolling-average](examples/outdoor-rolling-average.yaml) | a `pipeline` step: a 24 h rolling average |
| [energy-cumulative](examples/energy-cumulative.yaml) | energy so far today vs yesterday (`cumulative` and `offset: -1d`) |
| [bedroom-temperature-distribution](examples/bedroom-temperature-distribution.yaml) | a histogram: a dataset derived with `from:` and `binX` |
| [typical-day](examples/typical-day.yaml) | a typical day: `groupBy` hour with mean and a min–max band |
| [device-energy-share](examples/device-energy-share.yaml) | the daily energy share per device, `normalize`d and stacked to 100% |
| [device-energy-donut](examples/device-energy-donut.yaml) | the last 7 days of energy by device as a [donut](#pie-pie-and-donut-charts) with the total in the middle, and today or 30 days on time range buttons |
| [humidity-gauge](examples/humidity-gauge.yaml) | humidity now as a [gauge](#gauge-gauges-and-rings), coloured by its step (dry, comfortable, damp) |
| [battery-rings](examples/battery-rings.yaml) | sensor batteries as rings, each to 100 %, with names and levels at their start |
| [energy-year-over-year](examples/energy-year-over-year.yaml) | monthly statistics on a `month` axis, last year laid over this year with `offset: -1y` |
| [energy-month-forecast](examples/energy-month-forecast.yaml) | this month's forecast from a sensor's current state (`state:`) behind the monthly statistics |
| [energy-time-range](examples/energy-time-range.yaml) | [time range buttons](#shared-time-range) for the whole dashboard: 7 days, 30 days or a year by month |

![Electricity prices from a list attribute, a weather forecast, a 24 h rolling average and a typical day built with groupBy, dark theme](https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/docs/images/sources-transforms-dark.png)

![An hourly energy heatmap over four weeks and room temperatures as small multiples, dark theme](https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/docs/images/heatmap-small-multiples-dark.png)

![Energy by device as a donut with the total in the middle, bedroom humidity as a gauge and four sensor batteries as rings, dark theme](https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/docs/images/pie-gauge-dark.png)

Colors follow your Home Assistant theme; the same cards in the default light theme:

![The humidity and solar cards in a light theme](https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/docs/images/light-theme.png)

To see all examples in a browser without Home Assistant: `npm install && npm run build && python3 -m http.server 8765`,
then open <http://localhost:8765/demo/>.

## Card options

Every option at a glance (each is described below):

```yaml
type: custom:chart-grammar-card
name: Power                       # header title (no name and no icon = no header)
icon: mdi:flash
icon_color: '#fbbf24'
span: 24h                         # window ending now (s, min, h, d, w, mo, y); default 24h
# span: 12mo                      # the last 12 calendar months
# span: {length: 30d, end: day}   # up to the end of today (the future part of the axis stays empty)
#                                 # end/start: minute | hour | day | week (Monday) | month | year
# span: {length: 24h, start: day, offset: -1d}   # from midnight; offset shifts the whole window ("yesterday")
# span: {length: 48h, start: day}                # today and tomorrow: lists and forecasts fill the future
# span: {length: 48h, offset: +24h}              # 24 h back and 24 h ahead
# span: {length: 1y, end: month}                 # the 12 months up to the end of this one
height: 200                       # chart height in px; default 180
refresh: 5min                     # data refresh; default 5 min, at least 10 s; false = only on load and reconnect
live: true                        # redraw when an entity changes (default); false = only on refresh
header:                           # values above the chart; see Header
  - {entity: sensor.house_power, name: now, precision: 1, unit: kW, transform: "v / 1000"}
  # - {data: p, aggregate: max, name: peak}   # a value of a dataset; vs: another one gives the change
  # tap_action, hold_action, double_tap_action: Home Assistant actions (a tap opens the entity by default)
data:                             # datasets
  p: {history: sensor.house_power, transform: v / 1000, resample: 15min}
marks:                            # layers
  - lineY: {data: p, x: t, y: v, label: house, unit: kW}
scales: {y: {domain: [0, null]}}  # axes
color: {range: ['#8b7cf6']}       # color scale and legend
# facet: {by: series}             # small multiples
# tooltip: false                  # or {title: "= x.toLocaleTimeString()"}
# highlight: none                 # focused series stays, the others dim: series (default with 2+ series) | none
interactions:                     # see Interactions
  tap: more-info                  # a click on a point opens its entity (default) | none | an action
  pin: true                       # a click without an entity pins the tooltip (default)
  zoom: x                         # none (default) | x: Ctrl + wheel, pinch, drag; double click resets
  brush: false                    # true: a mouse drag zooms to the range (implies zoom: x)
  sync: climate                   # cards of the same group show the hovered moment together
legend: {toggle: true}            # legend buttons hide and show series (default with color.legend); a hold: one alone
range:                            # see Shared time range
  group: house                    # cards of the same group share the range picked
  options: [7d, {span: 30d, label: 30 days, period: day}]   # this card shows the buttons
# guides: false                   # no axes at all (sparkline)
accessibility:                    # see Accessibility
  description: auto               # the chart in words for screen readers (default); a text of your own; false
  table: true                     # a button in the corner shows the values as a table (default); false: no button
# margin, clip, theme, focus      # passed to TanStack (focus: group-x by default with lines, or nearest)
```

Durations are a number and a unit: `s`, `min`, `h`, `d`, `w`, `mo` (calendar months) and `y` (calendar years); `m` is
minutes, as it always was here (write `min`: `m` reads like a month to many). Whole days, weeks, months and years follow
the calendar: on a daylight-saving day `span: {length: 1d, start: day}` is 23 or 25 hours long, `24h` / `1d` / `7d`
lengths and offsets move by calendar days (the same time of day), and `mo` / `y` by calendar months, never by a fixed
number of milliseconds (a month back from 31 March is 28 February). A duration the card cannot read is a config error
that names the option and the value: `span: "1month" is not a duration (s, min, h, d, w, mo, y: 1mo, 24h, 30d)`. That
holds for `span` (its `length` and `offset`, and a `start` / `end` that is no period), `graph_span`, `refresh`
(no `mo` or `y`; `false` turns it off) and a dataset's `span`, `offset` and `resample`. A length takes no sign; an
offset may (`-1d`, `+2h`).

## `header`: values above the chart

```yaml
header:
  - {entity: sensor.house_power, name: now, precision: 1, unit: kW, transform: "v / 1000"}
  - {data: today, aggregate: sum, vs: yesterday, better: lower, name: today so far}
```

- **An entity item** shows the entity's state (or its `attribute`) live, with its unit (`unit` sets another),
  `precision` (default 1) and name (`name`, else the entity's name). `transform` is an expression over the value `v`.
- **A dataset item** (`data:`) shows a value of one of the card's datasets: the field `value` (default `v`) of its rows
  reduced by `aggregate`: `last` (default), `first`, `sum`, `mean`, `min` or `max`. The unit and name come from the
  dataset's entity when it has one (for wide rows, the entity of the column `value`). It follows the time range
  buttons (`range`): a sum is the sum of the range shown.
- **`vs:`** compares it with another dataset, usually the same one with an `offset` (`yesterday: {statistics:
  sensor.house_energy, period: hour, stat: change, offset: -1d}`), and shows the change next to the value: "▼ −12.4%".
  The other dataset counts only up to now: its rows from later are left out, and the period now falls in (its
  statistics `period` or `resample` step) counts for the part gone by, so today so far is compared with yesterday up
  to the same time. When the item's own rows end earlier, the comparison ends there too: hourly statistics have no
  row yet for the hour in progress, so at 21:20 today's rows end at 21:00 and yesterday counts up to 21:00. `delta`: `percent` (default), `difference` ("−1.2 kWh") or `both`. `better: lower` (energy,
  costs) or `higher` (solar) colors the change with the theme's `success-color` and `error-color`; without it, the
  change has the secondary text color. A change against 0 is shown as a difference.
- **Actions**: an item with an entity (an entity item, or a dataset item with one entity) is a button: a tap opens
  the entity's more-info dialog, as in Home Assistant's own cards, and Enter or Space does on a focused item.
  `tap_action`, `hold_action` and `double_tap_action` take Home Assistant's actions (`more-info`, `toggle`,
  `navigate`, `url`, `perform-action`, `assist`, `none`) with their options and `confirmation`; Home Assistant runs
  them, as for its own cards. `tap_action: {action: none}` leaves an item as text.

  ```yaml
  header:
    - entity: sensor.house_power
      hold_action: {action: navigate, navigation_path: /energy}
  ```
- A mistake shows in its item instead of the value, e.g. `vs: no dataset "last_week"` or `aggregate: last, first,
  sum, mean, min, max, not "total"`.

## `data`: datasets

Every key is a dataset name; a mark picks one with `data: name` (without `data` a mark uses the first dataset). Each
dataset takes one source from the table below; a dataset without one (`{entity: sensor.x}`) is an error:
`dataset "x": no source: give one of history, statistics, rows, list, forecast, state or from`.

| Source | Rows |
| --- | --- |
| `history: sensor.x` | `{t, v, entity, series}` |
| `history: [sensor.a, sensor.b]` | the same, several entities in one dataset (long rows, `series` = name) |
| `history: {pv: sensor.a, house: sensor.b}` | wide rows `{t, pv, house}` (usually with `resample`, so times line up) |
| `history: …` + `as: intervals`, `when: 'on'` | intervals `{start, end, state, entity, series}` while the state matches `when` (text or list) |
| `statistics: sensor.x` + `period: hour`, `stat: mean` | long-term statistics (`5minute`, `hour`, `day`, `week`, `month`; `mean`, `min`, `max`, `sum`, `state`, `change`); an entity, list or map as in `history` |
| `rows: [{low: 40, high: 55}]` | literal rows |
| `list: sensor.x` + `attribute: raw_today`, `fields: {t: start, v: value}` | a list kept in the entity's attributes now (prices, PV forecasts), into the future; see [Lists](#lists-in-attributes-list) |
| `forecast: weather.home` + `type: hourly` | the weather entity's forecast (`hourly`, `daily`, `twice_daily`): `{t, temperature, condition, …}`; see [Forecasts](#weather-forecasts-forecast) |
| `state: sensor.x` (or a list) | one row per entity from its current state: `{t: now, v, state, last_changed, last_updated, attributes…}`; see [Current states](#current-states-state) |
| `from: other` (or `from: [a, b]`) | the final rows of the dataset `other` (of several, in order), with this dataset's `filter` and `pipeline`; see [Derived datasets](#derived-datasets-from) |

Options for every dataset:

- `resample: 15min` or `{every: 30min, func: avg | min | max | sum | first | last, fill: last | 'null' | zero}`:
  buckets aligned to whole periods; a bucket without state changes takes the previous value (or null / 0). `1mo`
  buckets start on the 1st of every month, `3mo` on the 1st of January, April, July and October, `1y` on 1 January.
- Non-numeric states (`unavailable`) and `null` from `transform` are gaps in the line.
- A state holds until it changes: raw history continues to now (or the window end), wide rows carry each column's last
  value, and resample buckets are aligned to local time (hours on the clock, days at midnight, weeks on Monday).
- `attribute: humidity`: history of an attribute instead of the state.
- `transform: v / 1000` or `{house: v / 1000}` (per column): a JS expression over the value `v`; `null` drops the
  point.
- `filter: v < 20`: an expression over the row (`d`) and value (`v`); false drops the row.
- `transform`, `filter` and the expressions of `fields` also have `hass` (current states, as in mark `values`) and
  `range` (the chart window, `{start, end, now}` in ms): `filter: "v > Number(hass.states['input_number.limit'].state)"`
  draws what is above a limit you set on the dashboard. The chart redraws when such an entity changes (see
  [Live updates](#live-updates)).
- `pipeline: [{rollingWindow: {…}}]`: TanStack transforms over the rows; see [Pipelines](#pipelines-pipeline).
- Order: `transform`, then `resample`, then `filter`, then `pipeline`.
- `names: {sensor.x: Living room}` (or `{column: label}`), `unit`, `units: {column: kW}`: labels and units for the
  tooltip (by default from the entity). The entity's unit is the unit of `v` (and of a wide row's columns); fields a
  pipeline adds (`share`, `avg24`, `total`) show the mark's `unit`, else `units` of that field, else the dataset's
  `unit`, and no unit without one: a normalized share is not in kWh. (Before 0.6 they showed the entity's unit.)
- `span: 7d`: a shorter window for this dataset, counted back from where its data ends (now, or the window end).
- `offset: -1d`: data from a window one day earlier, laid over the current window (row times shifted by the calendar),
  e.g. "today next to yesterday" in one tooltip. Takes a sign and the units of `span` (`-7d`, `+1h`, `-1y`: this year
  next to last year). A day the other month lacks lands on that month's last day (29 February of a leap year on
  28 February).

Rows with a time `t` also get derived fields: `hour` (0–23), `day` (localized, e.g. "12/6"), `weekday` (localized short
name), `month` (the localized short month with its year: "Dec 2026", "gru 2026", "déc. 2026"), `year` (a number) and
`date` (local midnight). The year is part of `month`, so a window of more than 12 months still has one slot per month.
A heatmap is just `cell: {x: hour, y: day, color: v}`, monthly bars `barY: {x: month, y: v}`. For `history`,
`statistics`, `list`, `forecast` and `state` datasets (and those derived from them), a category axis on `day`, `hour`,
`weekday`, `month` or `year` covers the whole window, with or without data: 24 hours, 7 weekdays from Monday, and a
slot for every local day, month or year the window touches (`span: {length: 14d, end: day}` = 14 slots; a rolling
`span: 14d` that does not start at midnight touches 15 days, a rolling `span: 12mo` 13 months). A line or area on
`x: hour` (a linear axis) spans 0–23 the same way, not rounded by `nice`, unless `scales.x` sets a `domain` or `nice`.
Derived fields come from the row's time on the axis: with `offset: -1y`, last year's January sits in this year's
January slot. `rows`, `values` and literal data keep their own values (first-seen order, numbers ascending), and so
does a list item's own key of such a name (`month: "2024-01"`, see [Lists](#lists-in-attributes-list)) when none of
its values is a slot of the window.

### Live updates

The card fetches history and statistics when it loads, every `refresh` (default 5 min) and when the connection comes
back. In between it follows Home Assistant, as apexcharts-card does, without a query:

- A `history` dataset without `offset`: every new state of its entities (at its `last_updated`) is appended to the
  history the card fetched, and the chart is redrawn at most once per 10 s, the changes in between together. The
  window moves on to now, and the states before its start are dropped, so a card open for days keeps one window of
  history. A state the card has already, or a change of nothing a dataset reads (an attribute of a state dataset),
  adds no point.
- A `state:` dataset is redrawn from the new state at most once per 10 s, a `list:` dataset from the new list at
  most once per 30 s.
- An entity an expression reads by name, `hass.states['input_number.limit']` in a dataset's `transform`, `filter` or
  `fields`, or in any expression of a mark (`values`, a channel): the chart is redrawn at most once per 10 s after it
  changes, without a query. A name built at run time (`hass.states['sensor.' + room]`) is not followed; such a chart
  changes on the next `refresh`.
- Not live: `statistics` (the recorder compiles them every 5 minutes; periods that ended before the moving window
  are dropped), datasets with an `offset` (their data ends before now), until the next `refresh`. Forecasts arrive
  by subscription anyway.
- `live: false` turns this off: the chart changes only on a refresh (and with a new forecast). With `refresh: false`
  and live updates, the datasets that are not live keep the data of the last fetch while the window moves on.

### Lists in attributes (`list:`)

Many integrations keep a list in an entity's attributes: day-ahead prices (`raw_today` / `raw_tomorrow` of Nordpool),
PV forecasts (`detailedForecast` of Solcast), tariffs. A `list:` dataset reads it from the current state:

```yaml
type: custom:chart-grammar-card
name: Electricity price
span: {length: 48h, start: day}       # today and tomorrow
data:
  price:
    list: sensor.electricity_price
    attribute: [raw_today, raw_tomorrow]   # one or several attributes, concatenated in order
    fields: {t: start, end: end, v: value}  # output field ← item key, or "= expression" over the item `d`
marks:
  - barY: {data: price, x: "= new Date((+d.t + +d.end) / 2)", y: v, fill: "= d.v > 0.2 ? '#f87171' : '#34d399'"}
  - ruleX: {values: "= [new Date(range.now)]", strokeDasharray: '4 4', decorative: true}   # now
```

- Each item (an object) becomes a row: the `fields` first, then the derived fields (`hour`, `day`, `weekday`, `month`,
  `year`, `date`), `entity` and `series`, then every other key of the item as it is; none of them overwrites an
  earlier one. The exception is an item key named like a derived field: the item's own value wins (`month:
  "2024-01"` stays "2024-01"), and the derived field fills in only for items without that key. An
  attribute that is a map `{"2026-12-06T10:00:00+01:00": 512, …}` gives one row `{t: key, v: value}` per entry; when
  the values are objects (`{"2026-11": {paid: 147.6, deposit: 20}, …}`), their keys are fields of the row too
  (`y: paid`).
- `t` (and `start` / `end` when they are mapped) is a time: ISO 8601 with an offset or `Z` (that instant), a date
  `2026-12-06` (local midnight), a month `2026-11` (local midnight on the 1st), a local time without offset
  `2026-12-06 00:15:00` or `2026-12-06T00:15`, or a number (epoch seconds below 1e11, else milliseconds). A row without a valid time is dropped. Local times across DST: a time
  the clock skips moves forward (02:30 → 03:30); a time that happens twice is its first occurrence, unless the item
  before it is already later, so the 100 quarter hours of the day DST ends stay in order.
- `v` is a number (or a gap); `transform` applies to it, then `filter` and `pipeline` as for other datasets.
- Rows outside the window are dropped by `t`, which lies in `[start, end)`: an item at the window end (midnight after
  `span: {length: 48h, start: day}`) belongs to the next window; with `start` and `end` mapped, by whether
  `[start, end)` overlaps the window. Forecasts follow the same rule. Lists are not cut at now: the window may reach into the future, e.g. `span: {length: 48h, start: day}`
  (today and tomorrow) or `span: {length: 48h, offset: +24h}` (24 h back and 24 h ahead). The "now" line is a rule
  over `range.now`: `ruleX: {values: "= [new Date(range.now)]"}`.
- When the entity changes in Home Assistant, the card redraws from the new list within 30 s, without a history query
  (see [Live updates](#live-updates)).

### Weather forecasts (`forecast:`)

```yaml
type: custom:chart-grammar-card
name: Forecast
span: {length: 48h, start: day}
data:
  days: {forecast: weather.home, type: daily}
  hours: {forecast: weather.home, type: hourly, fields: {v: temperature}}
marks:
  # each day's low–high band, midnight to midnight (daily items often carry noon as their time)
  - rect: {data: days, x1: date, x2: "= new Date(d.date.getFullYear(), d.date.getMonth(), d.date.getDate() + 1)",
      y1: templow, y2: temperature, fill: '#fb923c', fillOpacity: 0.15, inset: 0, decorative: true}
  - lineY: {data: hours, x: t, y: v, stroke: '#fb923c', label: temperature, unit: '°C'}
```

The card subscribes to the forecast (Home Assistant's `weather/subscribe_forecast`, one subscription per entity and
type) while it is on screen and redraws with every new forecast. Rows: `t` from `datetime`, every key of the item as it
is (`temperature`, `templow`, `precipitation`, `precipitation_probability`, `humidity`, `wind_speed`, `condition`, …),
the derived fields, `entity` and `series`. There is no `v` unless `fields` maps one (`{v: temperature}`). `type`:
`hourly` (default), `daily` or `twice_daily`, as far as the weather integration offers them; hourly forecasts have no
`templow`, so a low–high band comes from the daily forecast.

### Current states (`state:`)

A `state:` dataset has one row per entity: its state now, as `hass.states` holds it. A month's energy forecast drawn as
a bar next to the monthly statistics, a marker at the current value, a sensor's attributes as a small table of bars:

```yaml
type: custom:chart-grammar-card
name: Energy this month
span: {length: 6mo, end: month}
data:
  months: {statistics: sensor.house_energy, period: month, stat: change}
  forecast: {state: sensor.house_energy_month_forecast}
marks:
  - barY: {data: forecast, x: month, y: v, fill: '#a78bfa', fillOpacity: 0.3, label: forecast, unit: kWh, precision: 0}
  - barY: {data: months, x: month, y: v, fill: '#8b7cf6', inset: 6, label: so far, unit: kWh, precision: 0}
```

- Rows: `t` (now), `v` (the state as a number, or a gap for `on`, `unavailable`, …), `state` (as it is),
  `last_changed` and `last_updated` (Dates), every attribute under its own name, the derived fields, `entity` and
  `series`. `fields` maps output fields as in [lists](#lists-in-attributes-list) (`fields: {v: "= d.forecast_kwh"}`);
  `transform`, `filter` and `pipeline` work as for other datasets.
- `t` is now, not `last_changed`: a current state holds now, while it may have last changed days ago, outside the
  window, which would drop the row or put this month's value on an old day. Map `fields: {t: last_changed}` for
  that time instead. A window that ended before now (`span: {…, offset: -1d}`) has no state rows.
- The tooltip shows `v` in the entity's unit. When the entity changes, the card redraws from its new state within
  10 s, without a query (see [Live updates](#live-updates)).

### Pipelines (`pipeline:`)

`pipeline` is a list of one-key objects `{transformName: options}`, passed 1:1 to the [TanStack Charts
transform](https://tanstack.com/charts/latest/docs/reference/transforms) of that name and applied in order after
`filter`:

```yaml
type: custom:chart-grammar-card
name: Outdoor, 7 days
span: 7d
data:
  outdoor:
    history: sensor.outdoor_temperature
    resample: 1h
    pipeline:
      - rollingWindow: {size: 24h, outputs: {avg24: {value: v, reduce: mean}}}
marks:
  - lineY: {data: outdoor, x: t, y: v, label: hourly}
  - lineY: {data: outdoor, x: t, y: avg24, label: 24 h average}
```

Card additions in the options:

- Fields are named as text (`value: v`, `by: series`); `"= …"` is an expression over the row `d` (`value: "= d.v * 1.8
  + 32"`, `by: {part: "= d.hour < 12 ? 'am' : 'pm'"}`, an expression in `by` needs a name).
- Reducers of `outputs` by name: `count`, `sum`, `mean`, `min`, `max`, `median`, `first`, `last`, `delta`, `ratio`,
  `variance`, `deviation`, or `{quantile: 0.9}`.
- `rollingWindow` `size` may be a duration (`24h`, `12mo` over monthly rows): rows at the dataset's step, its
  `resample` (or statistics period, or the one of the dataset it derives from); without one, give a row count. Months
  and days do not divide each other (a year of daily rows is 365 or 366): give a row count then.
- `binTimeX` `interval`: `minute`, `hour`, `day`, `week` (from Monday), `month` or `year`, in local time (a DST day has
  23 or 25 hours).

What each transform outputs:

| Transform | Rows |
| --- | --- |
| `rollingWindow` | every input row, with its `outputs` over the window of `size` rows (`by`, `orderBy`, `anchor`, `partial`) |
| `cumulative` | every input row, with its `outputs` over all rows so far (`by`, `orderBy`) |
| `normalize` | every row with a value, with `normalized` (or `as`): the value over the group's `basis` (`sum`, `max`, `extent`, `first`, `last`) |
| `binX` / `binY` | one row per bin: `x`, `x1`, `x2` (or `y`, `y1`, `y2`), the `by` fields, and `value` (the count) or your `outputs` |
| `binTimeX` | one row per calendar interval: `x`, `x1`, `x2` (Dates), the `by` fields, and `value` (the count) or your `outputs` |
| `groupBy` | one row per group: the `by` fields and the `outputs` |
| `rank` | every row with a value, with `rank` (or `as`) |
| `select` | the selected input rows (`first`, `last`, `min`, `max` of `value`, per `by` group) |
| `fold` | one row per row and field of `fields`, with `key` and `value` (or `as: {key, value}`) |
| `stackRowsY` | every row with `x`, `y`, `y1`, `y2`, `z`: stacked endpoints for `barY`/`areaY` with `y1`/`y2` |
| `waterfall` | every row with a value, with `delta`, `start`, `end` and `kind` (`increase`, `decrease`); with `total: true` a last row of `kind: total` |

Rows also carry `source` and `sourceIndexes` (TanStack's lineage). Rows a transform makes with a time `t` (e.g.
`groupBy: {by: {t: date}, …}`) get the derived fields they lack, so `day` and `weekday` axes keep working; rows with `t`,
or with `x1`/`x2` dates (`binTimeX`), sit on the time axis like any other.

### Derived datasets (`from:`)

`from: other` starts from the final rows of another dataset (after its own pipeline) and applies only this dataset's
`filter` and `pipeline`; `names`, `unit` and `units` label its fields in the tooltip. A source (`history`, `statistics`,
`list`, `forecast`, `rows`) or row options (`transform`, `resample`, …) next to `from` are an error, as are datasets
deriving from each other. The base dataset can be drawn too:

```yaml
type: custom:chart-grammar-card
name: Bedroom, 30 days
span: 30d
data:
  bedroom: {history: sensor.bedroom_temperature, resample: 1h}
  histogram:
    from: bedroom
    pipeline:
      - binX: {value: v, thresholds: 20, outputs: {count: {reduce: count}}}
    unit: h
marks:
  - rect: {data: histogram, x1: x1, x2: x2, y1: '= 0', y2: count, fill: '#a78bfa'}
```

`from: [a, b]` starts from the rows of several datasets, in that order, for marks that need them in one dataset: bars
side by side (`layout: group`) from two sources, a stack, one `binX` over both. Every row gets a `dataset` field, the
name of the dataset it came from; a `series` that two of them share (the same entity, once with `offset: -1d`) gets
that name appended (`House energy · yesterday`), so `z: series` keeps them apart too. The datasets keep their own
rows, and `filter` and `pipeline` run over the combined ones:

```yaml
data:
  today: {statistics: sensor.house_energy, period: hour, stat: change}
  yesterday: {statistics: sensor.house_energy, period: hour, stat: change, offset: -1d}
  hours: {from: [today, yesterday]}
marks:
  - barY: {data: hours, x: hour, y: v, z: dataset, layout: group, unit: kWh}
color: {domain: [today, yesterday], range: ['#8b7cf6', '#94a3b8'], legend: true}
```

## `marks`: layers

A list of one-key objects `{markName: options}`. Names and options are those of TanStack Charts (see the
[mark reference](https://tanstack.com/charts/latest/docs/reference)): `lineY`, `lineX`, `areaY`, `areaX`, `barY`,
`barX`, `rect`, `cell`, `bandX`, `bandY`, `ruleX`, `ruleY`, `tickX`, `tickY`, `text`, `dot`, `differenceY`,
`differenceX`, `ridgelineY`, `boxY`, `violinY`, `waffleY`, `hexagon`, `arrow`, `link`, `vector`, `dodgeY`,
`linearRegressionY` (and their X counterparts), plus the data-less `crosshair` and `frame`. A
[`pie`](#pie-pie-and-donut-charts) and [`gauge`](#gauge-gauges-and-rings) are the card's own marks: a pie or donut
chart, and a gauge or rings, each drawn alone.

A channel given as text is a field of the row (`x: t`, `y: v`). Text starting with `=` is a JS expression over the row
`d`: `y: "= d.v * 100"`, `fill: "= d.v > 50 ? '#f87171' : '#38bdf8'"`. `stroke` and `fill` are always a color (or an
expression), never a field name.

Card additions (removed before the mark is handed to TanStack):

| Option | Meaning |
| --- | --- |
| `data: name` / `values: [24]` | a dataset, or literal rows (e.g. thresholds for `ruleY`) |
| `values: "= [Number(hass.states['input_number.x'].state)]"` | rows computed on every refresh and when an entity they read changes (`hass`, `range`) |
| `layout: group` / `{group: {padding: 0.2}}` / `{stack: {…}}` | TanStack `group()` / `stack()`: bars side by side or a configured stack |
| `curve: smooth` | `linear`, `smooth` (monotone), `step`, `step-before`, `step-middle`, `basis`, `natural`, `catmull-rom`, `monotone-y`; on `lineY`, `lineX`, `areaY`, `areaX`, `link`, `ridgelineY/X`, `violinY/X` (other marks, e.g. `differenceY`, have no curve: an error) |
| `gradient: true` / `[0.45, 0.02]` | fills `areaY`/`areaX` with a gradient in the `fill`/`stroke` color, from the bottom of the area to its top |
| `x: full` / `y: full` | a `rect` or band across the whole width / height (e.g. periods when a device ran) |
| `decorative: true` | no pointer target (backgrounds, bands) |
| `label`, `unit`, `precision` | label, unit and decimals in the tooltip and the table view (`precision: {series name: 2}` per series); units are written as Home Assistant writes them (see [Theming](#theming)); without `unit`, `v` has the entity's unit and other fields the dataset's |
| `tooltip: "= …"` / `false` | a custom tooltip line (`d` row, `p` point, [`fmt`](#formats-and-fmt)), or no line |

An `areaY` of one series without `y1` fills to the bottom of the y axis, as in apexcharts-card: from 0 when the axis
holds 0, else from the bottom of the axis (after `nice`), so a gradient fades out at the bottom of the plot. It does not
pull the axis down to 0 (an area of 18–25 °C gets an axis around 18–26): write `scales: {y: {domain: [0, null]}}` for an
axis from 0, or `y1` for a baseline of your own. Several series in one area (a dataset of several entities) stack from
0. `areaX` does the same on x.

Lines, areas, dots and differences get a `z` automatically: the mark's `label`, otherwise the entity name (`series`;
for wide rows the column name from `names`). With several entities a labelled mark gets `label · series`. When two
datasets would give the same name (the same entity, once with `offset: -1d`), the dataset name is appended
(`Outdoor · today`, `Outdoor · yesterday`). Marks on one dataset share it, so an area under a line has one color. The
shared tooltip lists every line, area and dot series at the hovered time; a series without a point exactly there (raw
history of several entities) shows its last value before it. Any other mark with a `label` (and no `z` or `color`)
gets `z` = its label, so without `stroke`/`fill` the color scale paints it and it appears in the legend:

```yaml
marks:
  - lineY: {data: t, x: t, y: flow, label: flow}
  - lineY: {data: t, x: t, y: return, label: return}
color: {domain: [flow, return], range: ['#fb923c', '#60a5fa'], legend: true}
```

### `pie`: pie and donut charts

`pie` draws a dataset as one ring of slices: a slice per entity (by default), its size the entity's value over the
window added up. With `inner` it is a donut, with `center` a text in its middle. It draws alone: one `pie` and no other
layers in `marks`, no `facet`, and no zoom, brush or `sync` (a pie has no time axis). Shared time range buttons work.

```yaml
type: custom:chart-grammar-card
name: Energy by device, last 30 days
span: {length: 30d, end: day}
height: 220
data:
  devices:
    statistics: [sensor.heat_pump_energy, sensor.washer_energy, sensor.dishwasher_energy, sensor.oven_energy]
    period: day
    stat: change
    names:
      sensor.heat_pump_energy: heat pump
      sensor.washer_energy: washer
      sensor.dishwasher_energy: dishwasher
      sensor.oven_energy: oven
marks:
  - pie: {data: devices, inner: 0.6, center: total, labels: percent, precision: 0}
```

| Option | Meaning |
| --- | --- |
| `value` | the field (or `"= …"` over the row `d`) added up into a slice; default `v` |
| `color` | what makes a slice: a field or `"= …"`; default `series` (the entity's name, or its `names:` entry) |
| `reduce` | how a slice's rows become one value: `sum` (default), `mean`, `median`, `min`, `max`, `first`, `last`, `count` (rows); `sum` of daily `change` is the use over the window, `mean` of a temperature its average |
| `inner` | 0 (a pie, default) to below 1 (a thin ring): the hole's radius as a share of the ring's, e.g. `0.6` |
| `center` | on a donut: `total` (the sum of the slices shown, with their unit when they share one) or `"= …"` over `total`, `slices` (each with `slice`, `value`, `share` 0–1, `valueText`, `shareText`, `entity`) and `hass`, e.g. `"= fmt(total / 1000, 1) + ' MWh'"` |
| `labels` | text on the slices of at least 8%: `percent`, `value` or `name`; none by default |
| `sort` | `value` (default): largest first, clockwise from the top; `none`: the order of `color.domain`, else of the rows |
| `angles` | `[start, end]` in degrees, clockwise from the top: `[-90, 90]` is the upper half ring, a gauge with `inner` |
| `gap` | degrees between slices, default 1; `0` for none |
| `corner` | rounded slice corners, in pixels |
| `unit`, `precision`, `label`, `tooltip` | as on other marks; `precision: {washer: 2}` per slice |
| `stroke`, `strokeWidth`, `fillOpacity`, `opacity` | passed to TanStack's `radialArc` |

- A slice's value has the entity's unit (none with `reduce: count`), or `unit` when given. Slices that add up to 0 or
  less, or to no number, are not drawn.
- The legend is on by default (`color: {legend: false}` hides it). Its buttons hide and show slices, and the shares
  and `center: total` are of the slices shown. `color.domain` and `color.range` fix each slice's color.
- The tooltip names the slice with its value and share (`heat pump` / `12.4 kWh (63%)`); a `tooltip: "= …"` line
  gets the slice as `d`. Pressing a slice opens its entity's more-info dialog, or runs `tap_action` with it.
- The description and the table view list the slices with their values and shares.
- With `state:` data a pie shows the entities' states now: `{state: [sensor.a, sensor.b]}`, no `span` needed. In
  the [visual editor](#visual-editor) that is the data source "now".

### `gauge`: gauges and rings

`gauge` draws one value on a scale as a gauge, or several values as rings, each on its own scale. A value is the
entity's last value in the window (its state now with `state:` data), or its rows reduced as in `pie`. Like a pie it
draws alone, without `facet`, zoom, brush or `sync`.

```yaml
type: custom:chart-grammar-card
name: House power
height: 180
data:
  power: {state: sensor.house_power}
marks:
  - gauge:
      data: power
      max: 6000
      needle: true
      angles: [-135, 135]
      precision: 0
      steps: {0: '#34d399', 3000: '#fbbf24', 4500: '#f87171'}
```

Today's solar energy against the day's forecast:

```yaml
type: custom:chart-grammar-card
name: Solar today
span: {length: 1d, start: day}
height: 160
data:
  pv: {statistics: sensor.solar_energy, period: hour, stat: change}
marks:
  - gauge: {data: pv, reduce: sum, max: "= Number(hass.states['sensor.solar_forecast_today'].state)"}
```

| Option | Meaning |
| --- | --- |
| `value`, `color` | as in `pie`: the value field (default `v`) and what makes a ring (default `series`, one per entity) |
| `reduce` | `last` (default: the latest value), `sum` (a meter's `change` over the window), `mean`, `median`, `min`, `max`, `first`, `count` |
| `min`, `max` | the scale: a number, `"= …"` over `hass` and the ring `d` (`d.ring`, `d.entity`, `d.value`), or either per ring by its name or entity (`max: {door: 100, sensor.leak_battery: 50}`); `min` is 0 by default, `max` 100 for values in %, else needed |
| `base` | where the arc starts, default `min`: `0` on a scale from -5000 to 5000 fills to the left for negative values and to the right for positive ones |
| `steps` | `{from: color}`: the arc takes the colour of the highest step its value reaches (below the first: the ring's own colour); with `needle` the steps are drawn as bands |
| `needle` | a needle at the value over the track or the steps, instead of a filled arc; one value only |
| `angles` | `[start, end]` in degrees, clockwise from the top; default `[-90, 90]` (a half ring) for one value, `[0, 270]` for rings |
| `inner` | the hole as a share of the radius: default 0.7 for one value (0.82 with a needle), 0.3 for rings |
| `center` | the text in the middle: `value` (default for one value), `false`, or `"= …"` over `rings` (each with `ring`, `value`, `min`, `max`, `fraction` 0–1, `valueText`) and `hass` |
| `labels` | rings: the name and value at the start of each ring; on by default when the rings start at the top and leave a gap, else the legend names them |
| `limits` | one value: `min` and `max` under the ends of the arc (default on, unless the arc is nearly a full circle) |
| `corner` | rounded arc ends: `full` (default), a radius in pixels, or 0 (the default with a needle) |
| `unit`, `precision`, `label`, `tooltip` | as on other marks |

- A value beyond the scale stops the arc at its end; the text shows the value itself. A ring without a number (an
  entity `unavailable`) has its track only and the value `–`.
- The first ring is the outer one. Hovering a ring dims the others; the tooltip shows its value and where it sits on
  the scale (`1,500 W (75%)`), pressing it opens its entity. With a legend (`color: {legend: true}`, the default on
  full rings) its buttons hide and show rings.
- A half ring fills the card's width: set `height` to about half the card's width, plus room for the limits.
- The description and the table view list each ring with its value, scale and place on the scale.

## `scales`, `color`, `facet`, `tooltip`

```yaml
scales:
  x: {type: time}                 # time (local-calendar ticks, labelled by month or year when they step so) | utc |
                                  # linear | band | point; inferred by default
  y: {domain: [30, 65], nice: true, grid: true, label: '%', ticks: 5, format: {unit: kW, precision: 0}}
  # domain: [0, null] (end from the data) or ["= min - 5", "= max + 5"] (min and max of all marks on the axis)
  # ticks: a count; by default about one per 30 px so `nice` stays tight; default tick labels use the number format
  # of the user's profile
  # format: a time pattern ('HH:mm', 'd.MM', 'MMM yyyy'), {unit, precision} or an expression "= v.toFixed(1)"
  # with {precision} the ticks step by at least 10^-precision (precision: 0 = whole numbers), so labels never repeat
  # axis: false hides the axis
  power: {channel: y, side: right, domain: [0, null], format: {unit: W, precision: 0}}   # a named scale
color:
  type: continuous                # interpolates between the range colors (hex); without type: categories
  range: ['#1e1b4b', '#8b7cf6', '#fbbf24']
  domain: [0, 5]                  # by default from 0 to the maximum
  precision: 1                    # decimals of the legend values, default 1
  legend: {label: kWh per hour, format: {unit: kWh, precision: 2}}   # format as in scales: {unit, precision}, a time pattern or "= …"
facet: {data: rooms, by: series, columns: 3, minWidth: 140, gap: 12, axes: outer}   # shared axes by default
tooltip:
  title: "= at('defrost') ? 'Defrosting' : 'Heating ' + fmt(at('hz'), 0) + ' Hz'"
```

A named scale (`scales.power` with `yScale: power` on the marks that use it; `channel: x` for an x scale) takes the
options of `x` and `y`: `domain` (with `null` ends and `"= min - 5"` over the marks bound to it), `nice`, `ticks`,
`format`, `label`, `grid` (off unless set, so a second axis draws no second grid) and `side`. `x` and `y` are computed
from their own marks only.

Facet cells share one color scale: a series has the same color in every cell (in a facet by series too), and
`color.legend` is drawn once, around the cells; with `legend.toggle` a button hides its series in every cell.

An axis type is inferred from the first mark with a field on that axis (dates: `time`; text, or numbers on category
marks such as `cell` and `barY`: `band`; else `linear`), else from the first `"= …"` channel on it (`x: "= new
Date(…)"`), else from a rule's `values` (`ruleX` at now).

`tooltip.title` receives `x` (the hovered time), `at('dataset')` (the dataset's `v` at that time; `at('dataset',
'field')` for another field; for intervals the interval row containing `x`, or null) and `points` (`markId` = the
mark's `id`, `datum`, `xValue`, `yValue`). Marks with `tooltip: false` add no lines, so a title can build the whole
tooltip.

### Formats and `fmt`

A `format` (of `scales.<axis>`, `axis.ticks` or a legend) is `{unit, precision}` (at most `precision` decimals, default
1), an expression `"= …"` over the value `v`, or a time pattern of these tokens (other text stays as it is):

| Token | Example | Token | Example |
| --- | --- | --- | --- |
| `yyyy` | 2026 | `ddd` | Sun, niedz. (short weekday) |
| `yy` | 26 | `dd` | 06 |
| `MMMM` | December, grudzień (with a day: "6 grudnia") | `d` | 6 |
| `MMM` | Dec, gru | `HH` | 14 |
| `MM` | 12 | `mm` | 05 |

Month and weekday names follow the language of the user's profile; next to a day (`d MMMM`) a month name takes the form
a date writes, which differs in some languages. On a category axis over the derived `day`, `month` or `year` field, a
pattern formats the date each slot stands for: `scales: {x: {format: MMM}}` writes "Jan", "Feb", … for month slots
("Jan 2026" by default). Every chart expression (channels, `values`, formats, domain ends, a
mark's `tooltip`, `tooltip.title`, facet labels and `definition`) has `fmt`:

- `fmt(v, decimals)`: a number in the user's number format, at most `decimals` decimals (default 1), "–" for no number;
- `fmt.date(d, 'd MMMM yyyy')`: a date by a time pattern; `fmt.date(d)`: the localized date ("6.12.2026", "12/6/2026");
- `fmt.time(d)`: the time of day as tooltips show it ("14:00", "2:00 PM");
- `fmt.day(d)`, `fmt.month(d)`: the labels of the derived `day` and `month` fields ("6.12", "gru 2026").

`d` is a Date, a time in ms or a time text as in data (ISO 8601, a date, a local time); anything else gives "–":

```yaml
tooltip:
  title: "= fmt.date(x, 'ddd d MMMM, HH:mm')"
```

## `highlight`: the focused series

While a point is focused (hover, touch, keyboard), the other series dim and the focused one keeps its look; nothing
changes without focus. A series is what has its own color and tooltip line: an entity (the automatic `z`), a `label`
or a written `z` (bars also a `color` without `z`).

```yaml
highlight: series   # default when one plot draws two or more series; none (or false): never
```

- With the shared tooltip (`focus: group-x`, the default with lines) the series at the pointer stays: the area or bar
  under it, else the line nearest above or below it, where the focus ring is. Keyboard focus there moves along time
  and dims nothing; with `focus: nearest` it highlights like the pointer. A pinned tooltip keeps the highlight.
- Rules, ticks, bands, `x: full` / `y: full` rects, the crosshair and marks without a series (a heatmap, unlabelled
  bars) never dim. A difference dims its two lines; its fills keep their look.
- A decorative mark dims with the series it carries: an area under a line of the same dataset is the line's series.
  Give a band of another dataset the line's `label`, so it dims with it:

  ```yaml
  marks:
    - areaY: {data: forecast, x: t, y1: p10, y2: p90, fill: '#94a3b8', fillOpacity: 0.18, decorative: true, label: forecast}
    - lineY: {data: forecast, x: t, y: v, label: forecast}
    - lineY: {data: actual, x: t, y: v, label: actual}
  ```

- A mark's own `states:` (TanStack's focus-driven styles) still apply, after the dimming, and win where they set the
  same property.
- Small multiples split by series have one series per cell: no highlighting unless `highlight: series` (the other
  cells then dim). Split otherwise (`facet: {by: day}`), the focused series stays in every cell.
- Every focus change repaints the chart, so by default a chart highlights only up to 800 painted points: a point of a
  line or an area counts 1, a dot, bar, rect, cell or text 6 (each is an element of its own), a difference row 2. At
  that size a focus change costs about 8 ms on a slow wall tablet (Chrome, CPU 4× slower), 2 ms on a desktop.
  `highlight: series` highlights larger charts too.
- Custom marks and `definition` charts are not highlighted.
- Hovering or focusing a button of the legend (`legend.toggle`) highlights its series too: the other series dim.
- Cards in a sync group (`interactions.sync`) dim in the card you point at; a card that shows the moment because
  another card of its group is hovered does not dim its series.

## Interactions

```yaml
interactions:
  tap: more-info   # activating a point opens Home Assistant's more-info dialog of its entity (default); none;
                   # or an action: {action: navigate, navigation_path: /energy}
  pin: true        # activating a point that opens nothing pins its tooltip (default); false
  zoom: x          # none (default); x: zoom and pan along the x axis
  brush: true      # a mouse drag selects a range and zooms to it (implies zoom: x)
  sync: climate    # cards with the same group name on the page show the same moment
legend:
  toggle: true     # with a categorical color.legend (default): its buttons hide and show their series
```

- **Activating a point**: a click; on a touch screen (no hover there) the first tap shows the tooltip of that moment
  and a second tap on it activates it; Enter or Space activates the point focused with the arrow keys. With
  `tap: more-info` a point whose row has an entity opens that entity's more-info dialog: history, statistics, lists,
  forecasts, `state:` and intervals rows have one, wide rows (`history: {pv: sensor.pv, …}`) the entity of the column
  the mark draws. Points without one (literal rows, groups of a pipeline) and `tap: none` pin the tooltip instead
  (`pin: true`): it stays until a click elsewhere or Escape. Before 0.6 a click pinned the tooltip everywhere; write
  `tap: none` for that.
- **An action** (`tap: {action: navigate, navigation_path: /energy}`, any of Home Assistant's actions, as in
  [Header](#header-values-above-the-chart)): activating a point runs it, with the point's entity (a `more-info` action
  opens that entity, or the action's own `entity`). Home Assistant runs it, `confirmation` included.
- **Zoom** (`zoom: x`): Ctrl + wheel (⌘ + wheel on a Mac), a trackpad pinch or a two-finger pinch zooms at the
  pointer; a plain wheel scrolls the page, and a vertical swipe still does on a touch screen. While zoomed, a mouse
  drag, Shift + wheel or a horizontal wheel pans; a double click, a double tap or the button in the card's corner
  shows the whole window again. Keys: + and − zoom at the focused point, Shift + ← / → pan. While zoomed, a click
  waits a quarter of a second for a second one (a double click) before it opens more-info.
  - The zoom stays through refreshes and live updates: a view that reaches the end of the window moves on with it, an
    earlier one stays where it is. A new config or a reload starts with the whole window.
  - The y axis keeps the domain of the whole window, so zooming in does not rescale it.
  - `scales.x.viewport` written in YAML (`{domain: [start, end]}`) is the first view; reset shows the whole window.
  - It zooms time and number x axes; on categories (bars by day, a heatmap) it does nothing. `facet` and `definition`
    cannot zoom: a config error.
- **Brush** (`brush: true`): drag across the plot with the mouse to zoom to that range; Shift + drag pans. On a touch
  screen, pinch.
- **Sync** (`sync: climate`): every card of the group on the page (the dashboard on screen) shows the moment hovered,
  tapped or reached by keyboard in one of them, with its own tooltip, and an x crosshair unless it draws its own
  `crosshair`. A card over other entities or other steps shows its values at or before that moment (a state holds
  until it changes), and nothing outside its zoom window. A tooltip pinned in one card pins the moment in all of them,
  until a click outside them or Escape. A card is in its group while its chart is on screen.
- **Legend** (`legend.toggle`): the legend is a row of buttons, one per series; pressing one hides its series (lines,
  tooltip lines, the table column and the description) and pressing it again shows it. Holding one (half a second), or
  Shift + click, shows its series alone; doing it again shows every series. Every series keeps its color;
  the y axis fits the series shown. Hidden series stay hidden through refreshes, not through a reload or a new config.
  `legend: {toggle: false}` draws the legend as before, without buttons; a gradient legend (`color.type: continuous`)
  has none.

## Shared time range

Buttons that set the time range of several cards at once, as on a Grafana dashboard: the last 7 days, 30 days or a
year. Every card with the same `range.group` follows them, charts and tables
([Table Grammar Card](https://github.com/tobiasz/table-grammar-card#shared-time-range)) alike; the card with
`options` shows the buttons in a row under its header.

![Four cards of a home dashboard following the time range buttons: 7 days, 30 days and a year; the moment pointed at in one chart shows in all three](https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/docs/images/shared-time-range.gif)

The dashboard above is [demo/home.html](https://github.com/tobiasz/grammar-cards/blob/main/demo/home.html) in
[tobiasz/grammar-cards](https://github.com/tobiasz/grammar-cards), on made-up data; its cards also share the moment
pointed at (`interactions.sync`, see [Interactions](#interactions)).

```yaml
type: custom:chart-grammar-card
name: Energy
span: {length: 7d, end: day}
range:
  group: house
  options:
    - 24h                                         # a span as `span:` takes it; the button reads "24h"
    - {span: {length: 7d, end: day}, label: 7 days}
    - {span: {length: 30d, end: day}, label: 30 days}
    - {span: {length: 12mo, end: month}, label: Year, period: month, resample: 1d}
data:
  used: {statistics: sensor.house_energy, period: day, stat: change}
marks:
  - lineY: {data: used, x: t, y: v, label: used, unit: kWh, precision: 1}
```

```yaml
# Any other card of the dashboard, with its own span until a button is pressed:
range: {group: house}
```

- At first nothing is selected and every card shows its own `span`; the button of that span is shown pressed, if the
  card offers it (with a `period` or `resample` only when its datasets have the same). A press selects that option for the whole group:
  every card of the group fetches its span at once, and the button is shown pressed. Pressed again, it clears the
  selection: every card has its own span again.
- `period` replaces the `period` of every statistics dataset of the group, and `resample` the `resample` of every
  history dataset (not `as: intervals`), only when the option sets them: a year of hourly statistics would be 8,760
  rows. Lists, states, forecasts, literal rows and derived datasets are not changed, nor a dataset's own `span` or
  `offset` (yesterday laid over today is the same day earlier in the new range).
- An option is a span (`7d`, `12mo`, `{length: 30d, end: day}`; a span mapping needs its `length`) or a mapping with
  `span`, `label`, `period` and `resample`. The label defaults to the span as written (`7d`; `{length: 12mo, end:
  month}` reads "12mo"); write labels in your dashboard's language.
- Cards compare options by span, period and resample, never by label: two cards may offer different buttons, and a
  card's button is pressed when the group's selection (without one, the card's own span) is its range.
- The selection applies while a card of the group that shows buttons is on screen; a view without one shows every
  card with its own span.
- The browser remembers the selection per group (in its local storage, not per user) and the next visit starts with
  it, if the first card with buttons offers it. The same group name on two dashboards shares the remembered choice:
  give each dashboard its own group to keep them apart.
- A new range redraws the chart on screen: the zoom starts over, series hidden from the legend stay hidden.
- Home Assistant keeps history for 10 days by default (the recorder's `purge_keep_days`): for longer ranges use
  statistics, which it keeps for good.
- A mistake is a config error that names the option: `range option "Year": period: 5minute, hour, day, week, month,
  not "months"`. Unknown options in `range` or in an option, a missing `group`, a span or resample that does not read
  and two options of the same range are errors too.
- The buttons are a group named "Time range" for screen readers (in English and Polish), each a toggle button
  (`aria-pressed`).

## JS escape hatch

`definition` is a JS function body that gets the data and the whole TanStack API and returns a spec
(`{marks, scales, …}`) or a finished definition:

```yaml
type: custom:chart-grammar-card
span: 30d
data: {e: {statistics: sensor.house_power, period: day, stat: mean}}   # mean power of each day, W
definition: |
  const {barY, ruleY} = tc;
  const rows = data.e.map((d) => ({...d, kwh: d.v * 24 / 1000}));
  return {
    marks: [barY(rows, {x: 'day', y: 'kwh', fill: '#8b7cf6', radius: 4}), ruleY([30], {stroke: '#f87171'})],
    scales: {x: {scale: helpers.scaleBand}, y: {scale: helpers.scaleLinear, grid: true}},
  };
```

In scope: `data`, `tc` (the whole `@tanstack/charts` module), `helpers` (`scaleTime` (local-time ticks, as
`type: time`), `scaleUtc`, `scaleLinear`, `scaleBand`, `scalePoint`, `scaleOrdinal`, `d3Curve`, `d3AreaXCurve`,
`decorative`, `tooltip`), `hass`, `range` (`{start, end, now}`), `fmt` (the number formatter with its date helpers, as
in [expressions](#formats-and-fmt)), `theme`. A returned spec without `tooltip` gets the card's tooltip (time heading, `group: value` lines);
return `tooltip: false` for none or your own `{use: helpers.tooltip, …}`.

Custom marks are registered from another module and used in YAML like any other:

```js
window.chartGrammarCard.marks.threshold = (rows, opts, { tc }) => tc.ruleY([opts.value], { stroke: '#f87171' });
```

```yaml
marks:
  - threshold: {value: 24}
```

## Accessibility

The chart is an image with a name and a description for screen readers, keyboard focus on its points and a table of
its values, in the language and number format of the user's profile (English and Polish; other languages read
English, with their own numbers and dates).

- **Name**: the card's `name` (or "Chart").
- **Description** (`accessibility.description: auto`, the default): the window and every series with its lowest and
  highest value, its unit and its value now, e.g. "Last 24 hours. humidity: 38 to 50%, now 47%." (Polish: "Ostatnie
  24 godziny. humidity: od 38 do 50%, teraz 47%."). Series over time get "now" while the window holds now and their
  dataset has no `offset`; after five series it says how many more there are. It is made on every draw (each refresh
  and live update), never on hover. A `definition` is described by its window. Give a text of your own
  (`description: Flow and return of the heat pump`) or none (`description: false`).
- **Keyboard**: Tab reaches the table button (and the reset zoom button while zoomed), then the chart; the arrow keys
  move between points and the tooltip follows (it is read out too); Enter opens the point's entity
  ([Interactions](#interactions)), + and − zoom a zoomable chart (its description says so). The tooltip adds to what the chart shows: everything in it is in the table.
- **Table view** (`accessibility.table: true`, the default): the button in the card's top right corner (over the chart
  when the card has no header, shown on hover and focus) switches the chart area to a table and back; Escape in the
  table brings the chart back. The table has a row per time (per category for bars on a category axis, per bin for a
  histogram, per day of a heatmap with a column per hour) and a column per series, with its unit in the header and
  its values as the tooltip writes them (raw states of several entities hold until they change, as in the tooltip);
  facets add their cell to a series' name. It shows the latest 500 rows (the caption says how many there are), every
  series and the whole window, and is as high as the chart (at least 150 px), scrolling inside. It is drawn again with
  every draw while it is open.

Lines differ by more than their color when you make them: dashes (`strokeDasharray`) and widths (`strokeWidth`) are
TanStack options of `lineY`, and when one line of a legend is dashed, the legend draws every line's swatch as a short
line in its own dash. Labels at the ends of lines need no legend at all: a dataset derived with `select` (the last row)
and a `text` mark:

```yaml
type: custom:chart-grammar-card
name: Outdoor, today vs yesterday
span: {length: 24h, start: day}
data:
  today: {history: sensor.outdoor_temperature, resample: 30min}
  yesterday: {history: sensor.outdoor_temperature, resample: 30min, offset: -1d}
  today_end: {from: today, pipeline: [{select: {select: last}}]}
  yesterday_end: {from: yesterday, pipeline: [{select: {select: last}}]}
marks:
  - lineY: {data: yesterday, x: t, y: v, stroke: '#94a3b8', strokeDasharray: '4 4', curve: smooth, label: yesterday, unit: '°C'}
  - lineY: {data: today, x: t, y: v, stroke: '#fb923c', strokeWidth: 2.5, curve: smooth, label: today, unit: '°C'}
  - text: {data: yesterday_end, x: t, y: v, text: "= 'yesterday'", fill: '#94a3b8', anchor: end, dy: 14, decorative: true}
  - text: {data: today_end, x: t, y: v, text: "= 'today'", fill: '#fb923c', anchor: start, dx: 6, decorative: true}
```

A heatmap's color has its numbers in the table view; on large cells a `text` mark can write them too
(`text: {data: energy, x: hour, y: day, text: "= fmt(d.v, 1)", decorative: true}`).

## Theming

Colors follow the Home Assistant theme (`--primary-text-color`, `--secondary-text-color`, `--divider-color`,
`--card-background-color`, `--ha-card-*`). A theme can restyle just this card with these variables:

| Variable | Default |
| --- | --- |
| `chart-grammar-palette` | TanStack palette (comma-separated colors for series without an explicit color) |
| `chart-grammar-foreground`, `chart-grammar-muted`, `chart-grammar-grid` | `secondary-text-color`, `divider-color` |
| `chart-grammar-card-background`, `-card-border-radius`, `-card-border-width`, `-card-box-shadow`, `-card-backdrop-filter` | the `ha-card` defaults |
| `chart-grammar-icon-background`, `chart-grammar-icon-color` | translucent gray, `primary-text-color` |
| `chart-grammar-tooltip-background`, `-tooltip-color`, `-tooltip-border`, `-tooltip-border-radius`, `-tooltip-shadow` | card background, text color, divider |
| `chart-grammar-range-color`, `-range-border-color` | `primary-text-color`, `divider-color`: the time range buttons |
| `chart-grammar-range-active-background`, `-range-active-color` | `primary-color`, `text-primary-color`: the pressed one |

Numbers, times and dates follow the language, number format and time format of the user's Home Assistant profile. Units
too, as Home Assistant writes them in the header, the tooltip and `format: {unit}`: "21 °C" and "2 kW" with a space,
"270°" and "45%" without one ("45 %" in Czech, German, Finnish, French, Slovak and Swedish).

## Security

Expressions (`= …`, `transform`, `filter`, `definition`) are JavaScript from the dashboard configuration and run in
the browser of everyone who opens the dashboard, as with `EVAL:` in apexcharts-card or config-template-card. Only
dashboard administrators can change that configuration; do not paste expressions you do not understand.

## Development

The sources, the tests and the release script are in
[tobiasz/grammar-cards](https://github.com/tobiasz/grammar-cards), with the data layer this card shares with other
cards (datasets, Home Assistant, the pipeline, formatting); this repository holds what HACS installs and what you
read here. Report problems with the card here; pull requests with code go to grammar-cards.

## License

MIT. The built file bundles TanStack Charts (MIT) and d3 modules (ISC); their license texts are appended to
`dist/chart-grammar-card.js`.
