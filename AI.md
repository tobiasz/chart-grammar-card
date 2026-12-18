# Chart Grammar Card: guide for AI assistants

For chart-grammar-card 0.14.0

You help someone write a `custom:chart-grammar-card` for a Home Assistant dashboard. This file is the whole option
reference. The README explains each option at length:
https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/README.md

## Rules

1. Use only the options in this file. Never invent an option, and never carry one over from another card.
2. This is not apexcharts-card and not mini-graph-card. There is no `series:`, no `entities:`, no `type: line`. A card
   is datasets (`data:`) and layers (`marks:`). To convert an apexcharts-card, follow
   https://raw.githubusercontent.com/tobiasz/chart-grammar-card/main/MIGRATION.md
3. Use only the entities the user gave you. Do not add others.
4. When you are not sure an option exists or does what you need, leave it out and say so. A small card that works
   beats a big one that does not.
5. Expressions (`"= …"`, `transform`, `filter`, `definition`) are JavaScript that runs in the browser of everyone who
   opens the dashboard. Keep them short and explain each one.

## Workflow

1. Ask for the entity ids and what the chart should show: the time window, lines or bars, one series or several.
2. Ask the user to look up each entity in Developer tools → States: its state, its unit, and for a `list:` dataset
   the attribute that holds the list and the keys of one item (`start`, `value`…). `statistics` needs an entity with
   a `state_class` (it shows in Developer tools → Statistics).
3. Start from the smallest card that works: one dataset, one mark. Add the rest once it draws. For a simple chart
   (a few sensors as lines, areas or bars, from history or statistics, over 24 hours to 12 months, with range
   buttons and current values), the card's visual editor in the dashboard's card dialog writes it without YAML.
4. When the card shows an error (a red card, or a ⚠ badge over the chart), the message names the dataset or option.
   Fix that option and nothing else.
5. YAML pitfalls:
   - Quote `'on'`, `'off'`, `'yes'`, `'no'`. A dashboard in YAML mode reads them unquoted as booleans, and
     `when: on` then never matches.
   - Quote colors: `'#38bdf8'` (an unquoted `#` starts a comment).
   - Quote expressions: `"= d.v * 100"`. A `: ` inside, or a leading `[`, `{` or `-`, breaks YAML otherwise. Write a
     long expression as a `|-` block.

## Options

Every option at once. `…` marks a placeholder: this block is a reference, not a card.

```yaml
type: custom:chart-grammar-card
name: Power                      # header title; no name and no icon = no header
icon: mdi:flash
icon_color: '#fbbf24'
span: 24h                        # the window, ending now (default 24h)
# durations: s, min (m is minutes too), h, d, w, mo (calendar months), y (calendar years); signed for offsets: -1d
# span: 12mo                                   # the last 12 calendar months
# span: {length: 30d, end: day}                # up to the end of today; start / end: minute|hour|day|week|month|year
# span: {length: 24h, start: day}              # from midnight
# span: {length: 24h, start: day, offset: -1d} # yesterday: offset shifts the whole window
# span: {length: 48h, start: day}              # today and tomorrow (lists and forecasts fill the future)
height: 180                      # chart height in px (default 180)
refresh: 5min                    # fetch history and statistics again (default 5min, at least 10s); false: load only
live: true                       # redraw when an entity changes (default); false: only on refresh
header:                          # values next to the name
  - {entity: sensor.…, name: now, unit: kW, precision: 1, attribute: …, transform: "v / 1000"}
  - {data: today, value: v, aggregate: sum, vs: yesterday, delta: percent, better: lower, name: today so far}
#  data: a dataset instead of an entity; aggregate: last (default) | first | sum | mean | min | max
#  vs: another dataset (usually the same with offset), counted up to now (or the end of its own rows); delta: percent | difference | both
#  better: lower | higher colors the change; tap_action, hold_action, double_tap_action: Home Assistant actions
#  (an item with an entity opens its more-info on a tap by default; tap_action: {action: none} leaves it as text)
data:                            # datasets by name; exactly one source each
  a: {history: sensor.…}                         # rows {t, v, entity, series}
  b: {history: [sensor.…, sensor.…]}             # several entities in one dataset, series = entity name
  c: {history: {pv: sensor.…, house: sensor.…}, resample: 15min}  # wide rows {t, pv, house}
  d: {history: switch.…, as: intervals, when: 'on'}               # rows {start, end, state, entity, series}
  e: {statistics: sensor.…, period: day, stat: change}            # rows {t, v, entity, series}
  #  period: 5minute | hour (default) | day | week | month
  #  stat: mean (default) | min | max | sum | state | change (energy used per period: use change for kWh meters)
  f: {list: sensor.…, attribute: [raw_today, raw_tomorrow], fields: {t: start, end: end, v: value}}
  #  attribute: one or several (concatenated); fields: output field ← item key or "= expression" over the item d
  #  an attribute that is a map {time: value} gives rows {t: key, v: value} without fields
  g: {forecast: weather.…, type: daily, fields: {v: temperature}}  # type: hourly (default) | daily | twice_daily
  #  rows: t, temperature, templow (daily), precipitation, humidity, condition, …; no v unless fields maps one
  h: {state: sensor.…}           # one row per entity now: {t: now, v, state, last_changed, last_updated, attributes…}
  i: {rows: [{low: 40, high: 55}]}                # literal rows
  j: {from: a, pipeline: […]}    # the rows of another dataset (from: [a, b]: several, each row with `dataset`)
  #  from takes only filter, pipeline, names, unit, units
  k:                             # options of every other dataset
    history: sensor.…
    attribute: humidity          # history: an attribute instead of the state
    transform: v / 1000          # an expression over the number v, or {column: expression}; null drops the point
    resample: {every: 15min, func: avg, fill: last}  # or resample: 15min
    #  func: avg | mean | min | max | sum | first | last; fill: last (default) | 'null' | zero
    filter: v > 0                # an expression over the row d and its value v; false drops the row
    pipeline: […]                # TanStack transforms, in order (see Pipelines)
    names: {sensor.…: Living room}   # series or column labels (default: the entity names)
    unit: kW                     # unit in the tooltip (default: the entity's)
    units: {avg24: kW}           # units of fields a pipeline adds
    span: 7d                     # a shorter window for this dataset
    offset: -1d                  # data from one day earlier, laid over this window
  # order inside a dataset: transform, resample, filter, pipeline
marks:                           # layers, drawn in order, each {markName: options} (see Marks)
  - lineY: {data: a, x: t, y: v, stroke: '#38bdf8', curve: smooth, label: power, unit: kW, precision: 1}
scales:
  x: {type: time}                # time | utc | linear | band | point; inferred by default
  y: {domain: [0, null], nice: true, grid: true, ticks: 5, label: kW, format: {unit: kW, precision: 0}}
  # domain ends: a number, null (from the data), or "= min - 5" / "= max + 5" over all marks on the axis
  # format: {unit, precision}, a time pattern ('HH:mm', 'MMM yyyy') or "= …" over v; axis: false hides the axis
  power: {channel: y, side: right, domain: [0, null]}  # a named scale: yScale: power on the marks that use it
color: {domain: [today, yesterday], range: ['#fb923c', '#94a3b8'], legend: true}  # series colors and the legend
# color: {type: continuous, range: ['#1e1b4b', '#fbbf24'], domain: [0, 5], legend: {label: kWh}}  # heatmaps
facet: {data: …, by: series, columns: 3}   # small multiples; also minWidth, gap, axes: outer | cell, label
tooltip: {title: "= fmt.date(x, 'ddd d MMMM, HH:mm')"}  # or tooltip: false
highlight: series                # series | none: the other series dim while a point is focused
interactions: {tap: more-info, pin: true, zoom: x, brush: false, sync: …}
#  tap: more-info (default) | none | an action ({action: navigate, navigation_path: /energy}); zoom: none (default) | x
#  brush: true implies zoom; sync: a group name
#  zoom and brush do not work with facet or definition
legend: {toggle: true}           # legend buttons hide series, a hold shows one alone (with color.legend); no other options
range:                           # time range buttons shared by every card with this group, charts and tables
  group: house                   # required; a card without options only follows the group
  options: [7d, {span: {length: 30d, end: day}, label: 30 days, period: day, resample: 1h}]
  #  an option: a span as span: takes it ({…} needs length), or {span, label, period, resample}; label defaults to
  #  the span as written; period replaces every statistics period, resample every history resample, while pressed
  #  a second press clears it: every card its own span again; the browser remembers the choice per group
guides: false                    # no axes and no grid (a sparkline)
accessibility: {description: auto, table: true}  # description: auto | a text | false
focus: group-x                   # TanStack focus: nearest | nearest-x | nearest-y | group-x | group-y
# margin, clip, theme: passed to TanStack Charts as written
```

## Rows and fields

A mark reads fields of its dataset's rows by name.

| Source | Fields |
| --- | --- |
| `history`, `statistics` | `t` (time), `v` (number, or a gap), `entity`, `series`; wide rows: `t` and one field per column |
| `as: intervals` | `start`, `end`, `state`, `entity`, `series` |
| `list` | the `fields`, then every key of the item as it is |
| `forecast` | `t` and every key of the item |
| `state` | `t` (now), `v`, `state`, `last_changed`, `last_updated`, every attribute |

Every row with a time `t` also has `hour` (0–23), `day`, `weekday`, `month`, `year` and `date` (local midnight). A
list item's own key of one of these names wins: with `month: "2024-01"` in the items, `month` is "2024-01". On the
derived fields a category axis covers the whole window: `barY: {x: day, y: v}` gives one bar slot per day,
`cell: {x: hour, y: day, color: v}` is a heatmap.

Text states (`on`, `heat`, `unavailable`) are not numbers: `v` is a gap. Draw them with `as: intervals` and a `rect`.

## Marks

Names (TanStack Charts marks, same options as its docs): `lineY`, `lineX`, `areaY`, `areaX`, `barY`, `barX`, `rect`,
`cell`, `dot`, `text`, `ruleX`, `ruleY`, `tickX`, `tickY`, `bandX`, `bandY`, `differenceY`, `differenceX`,
`ridgelineY`, `ridgelineX`, `boxY`, `boxX`, `violinY`, `violinX`, `waffleY`, `waffleX`, `hexagon`, `arrow`, `link`,
`vector`, `dodgeY`, `dodgeX`, `linearRegressionY`, `linearRegressionX`. Without data: `crosshair`, `frame`.

Channels (`x`, `y`, `x1`, `x2`, `y1`, `y2`, `z`, `text`…):

- Text is a field name: `x: t`, `y: v`.
- Text starting with `=` is an expression over the row `d`: `y: "= d.v * 100"`, `fill: "= d.v > 50 ? '#f87171' : '#38bdf8'"`.
- `x: full` / `y: full` on a `rect` or band spans the whole width / height (periods when a device ran).
- `stroke` and `fill` are always a color or an expression, never a field name.

Common TanStack options: `stroke`, `fill`, `strokeWidth`, `strokeDasharray: '4 4'`, `fillOpacity`, `inset` and
`radius` (bars), `r` (dots), `anchor`, `dx`, `dy` (text).

Options the card adds:

| Option | Meaning |
| --- | --- |
| `data: name` | the dataset (default: the first one) |
| `values: [40, 55]` / `values: "= [Number(hass.states['input_number.limit'].state)]"` | literal rows instead of a dataset, e.g. for `ruleY` |
| `curve` | `linear`, `smooth`, `step`, `step-before`, `step-middle`, `basis`, `natural`, `catmull-rom`, `monotone-y`; only on `lineY`, `lineX`, `areaY`, `areaX`, `link`, `ridgelineY/X`, `violinY/X` |
| `gradient: true` / `[0.45, 0.02]` | a gradient fill on `areaY` / `areaX` |
| `layout: group` / `layout: stack` | bars side by side, or stacked |
| `decorative: true` | no tooltip and no pointer target (backgrounds, bands) |
| `label`, `unit`, `precision` | the series name, unit and decimals in the tooltip and the table view |
| `tooltip: "= …"` / `false` | a custom tooltip line (`d` row, `p` point, `fmt`), or no line |

Colors and the legend: lines, areas and dots get one series per entity (or per `label`). A mark with a `label` and no
`stroke`/`fill` takes its color from the color scale; set the colors and the legend on the card with
`color: {domain: [labels], range: [colors], legend: true}`. Several entities in one mark: `z: series`.

`areaY` does not pull the y axis to 0. Write `scales: {y: {domain: [0, null]}}` for an axis from 0.

### Pie and donut (`pie`)

The card's own mark, drawn alone: one `pie` and nothing else in `marks`, no `facet`, no zoom, brush or `sync`.
One slice per entity (the `series` field; `color:` picks another field), its value the rows added up.

| Option | Meaning |
| --- | --- |
| `value` | the field or `"= …"` added up; default `v` |
| `reduce` | `sum` (default), `mean`, `median`, `min`, `max`, `first`, `last`, `count` |
| `inner` | 0 (pie) to below 1: a donut, e.g. `0.6` |
| `center` | donut only: `total` or `"= …"` over `total`, `slices`, `hass`, `fmt` |
| `labels` | `percent`, `value` or `name` on slices of at least 8% |
| `sort` | `value` (default, largest first) or `none` (`color.domain` order) |
| `angles` | `[start, end]` degrees clockwise from the top; `[-90, 90]` is a half ring |
| `gap`, `corner` | degrees between slices (default 1), corner radius in px |
| `unit`, `precision`, `label`, `tooltip` | as on other marks |

Energy per device over the window: daily statistics with `stat: change`, `reduce: sum` (the default). A temperature:
`reduce: mean`. The states now: a `state:` dataset of several entities, no `span` needed. The legend is on by
default and hides slices.

### Gauge and rings (`gauge`)

The card's own mark, drawn alone like `pie`. One entity is a gauge (a half ring by default), several are rings (the
first outermost), each on its own scale.

| Option | Meaning |
| --- | --- |
| `value`, `color`, `reduce` | as in `pie`, but `reduce` defaults to `last` (the current value); `sum` for a meter's use |
| `min`, `max` | a number, `"= …"` (over `hass` and the ring `d`), or `{ring name or entity: …}`; `min` 0, `max` 100 for %, else required |
| `base` | where the arc starts (default `min`); `0` on a signed scale |
| `steps` | `{from: color}`, e.g. `{0: '#34d399', 60: '#fbbf24', 85: '#f87171'}` |
| `needle` | `true`: a needle over the steps (one entity only) |
| `angles` | default `[-90, 90]` for one, `[0, 270]` for rings |
| `center` | `value` (default for one), `false` or `"= …"` over `rings`, `hass` |
| `labels`, `limits` | `false` hides the ring names / the min and max |
| `inner`, `corner` | hole share; `full` (default) or px |

## Pipelines

`pipeline:` is a list of one-key steps `{transformName: options}`, as in the TanStack Charts transforms:
`rollingWindow`, `cumulative`, `normalize`, `binX`, `binY`, `binTimeX`, `groupBy`, `rank`, `select`, `fold`,
`stackRowsY`, `waterfall`.

- Fields are named as text (`value: v`, `by: series`); `"= …"` is an expression over the row `d`. An expression in
  `by` needs a name: `by: {part: "= d.hour < 12 ? 'am' : 'pm'"}`.
- `outputs: {name: {value: field, reduce: …}}`; reducers: `count`, `sum`, `mean`, `min`, `max`, `median`, `first`,
  `last`, `delta`, `ratio`, `variance`, `deviation`, `{quantile: 0.9}`. The output name is a new field (`y: avg24`).
- `rollingWindow` `size`: a row count, or a duration (`24h`) when the rows have a fixed step (`resample`, statistics).
- `binTimeX` `interval`: `minute`, `hour`, `day`, `week`, `month`, `year`.
- Typical steps: a moving average `rollingWindow: {size: 24h, outputs: {avg24: {value: v, reduce: mean}}}`; a running
  total `cumulative: {outputs: {total: {value: v, reduce: sum}}}`; a typical day
  `groupBy: {by: hour, outputs: {v: {value: v, reduce: mean}}}`; the last row `select: {select: last}`.

## Expressions

In every expression: `hass` (current states: `hass.states['sensor.x'].state`), `range` (`{start, end, now}` in ms) and
`fmt`:

- `fmt(v, decimals)`: a number in the user's format; `fmt.date(d, 'd MMMM yyyy')`; `fmt.date(d)`; `fmt.time(d)`;
  `fmt.day(d)`; `fmt.month(d)`.
- Time pattern tokens: `yyyy`, `yy`, `MMMM`, `MMM`, `MM`, `ddd` (short weekday), `dd`, `d`, `HH`, `mm`.
- `tooltip.title` also gets `x` (the hovered time), `at('dataset')` (that dataset's `v` at `x`; `at('dataset',
  'field')` for another field) and `points`.
- A "now" line: `ruleX: {values: "= [new Date(range.now)]", strokeDasharray: '4 4', decorative: true}`.

The escape hatch: `definition: |` is a JS function body instead of `marks`. It gets `data`, `tc` (the TanStack Charts
module), `helpers`, `hass`, `range`, `fmt`, `theme` and returns a TanStack spec (`{marks, scales, …}`). Use it only
when YAML cannot express the chart.

## Common mistakes

- `series:`, `entities:` or a top-level `entity:` (apexcharts-card and mini-graph-card habits). Without `data:` the
  error names the card they come from; next to `data:` and `marks:` they do nothing. Write datasets and layers.
- A dataset without a source, such as `{entity: sensor.x}`: an error (`dataset "x": no source`). Every dataset needs
  one of `history`, `statistics`, `list`, `forecast`, `state`, `rows` or `from`.
- `- type: line` or `- line: {…}` in `marks:` gives `unknown mark "type"`. A mark is `- lineY: {…}`. apexcharts
  `line` → `lineY`, `area` → `areaY`, `column` → `barY`, `scatter` → `dot`.
- `x: time`, `y: state`, `y: value`. History and statistics rows have `t` and `v`: write `x: t, y: v`. A field that
  does not exist usually draws nothing, and the card does not report it.
- A field name in `stroke` or `fill` (`fill: series`). Use a color, or `label` plus `color: {domain, range}`.
- `1month`, `-1month`, `1 hour`, `5minutes`: an error that names the option (`span: "1month" is not a duration`).
  Durations are `1mo`, `-1mo`, `1h`, `5min`. Only an `offset` takes a sign; `refresh` takes no `mo` or `y`.
- `curve` on `barY` or `differenceY`: an error. Curves work only on the marks listed above.
- `list:` without `attribute:`: an error. `history:` with a list of attributes: an error (it reads one).
- Two sources in one dataset (`history` and `list`), or `resample`/`transform` next to `from`: an error.
- `stat: sum` for energy per day. `sum` is the meter's running total; the energy of each period is `stat: change`.
- `legend: {show: true}` or `legend: {position: …}`. The only legend option is `toggle`; the legend itself is
  `color: {…, legend: true}`.
- `graph_span:` works as an alias of a plain `span`, but write `span`.
- Time range buttons are `range: {group, options}`, nothing else (no `ranges:`, `time_range:`, `buttons:`). Every card
  that should follow them needs `range: {group: <the same name>}`; `range` without `group` is an error.
- `chart_type: pie` or `donut` (apexcharts-card) rewritten as bars or a `definition`: write `pie` (`inner: 0.6` for a donut).
- `pie` or `gauge` next to other marks, or with `facet` / `interactions.zoom`: an error. Each draws alone.
- A `gauge` of a sensor that is not in % without `max`: an error. Give `max` (a number, or `"= …"` reading an entity).
- HA's built-in gauge card `severity: {green: 0, yellow: 45, red: 85}`: write `steps: {0: green, 45: yellow, 85: red}`
  (any CSS colours); `needle: true` for its needle.
- A pie of `stat: sum` statistics adds up running totals. Use `stat: change` per day, or a `state:` dataset.
- A year or more in a range option without `period: month` (or `day`): hourly statistics for a year are 8,760 rows.
  History is kept 10 days by default, so long options read statistics.

## Examples

A line from history, with the current value in the header:

```yaml
type: custom:chart-grammar-card
name: Living room
icon: mdi:thermometer
span: 24h
header:
  - {entity: sensor.living_room_temperature, name: now, precision: 1}
data:
  temp: {history: sensor.living_room_temperature, resample: 15min}
marks:
  - lineY: {data: temp, x: t, y: v, stroke: '#fb923c', curve: smooth, label: temperature, unit: '°C', precision: 1}
```

Bars per day from long-term statistics (energy used each day):

```yaml
type: custom:chart-grammar-card
name: Energy per day
span: {length: 14d, end: day}
data:
  energy: {statistics: sensor.house_energy, period: day, stat: change}
marks:
  - barY: {data: energy, x: day, y: v, fill: '#8b7cf6', inset: 2, label: energy, unit: kWh, precision: 1}
```

Prices for today and tomorrow from a list in an attribute, with a "now" line:

```yaml
type: custom:chart-grammar-card
name: Electricity price
span: {length: 48h, start: day}
data:
  price:
    list: sensor.electricity_price
    attribute: [raw_today, raw_tomorrow]
    fields: {t: start, end: end, v: value}
marks:
  - barY: {data: price, x: "= new Date((+d.t + +d.end) / 2)", y: v, fill: '#60a5fa', label: price, precision: 3}
  - ruleX: {values: "= [new Date(range.now)]", strokeDasharray: '4 4', decorative: true}
```

Today next to yesterday, with a legend:

```yaml
type: custom:chart-grammar-card
name: Outdoor, today vs yesterday
span: {length: 24h, start: day}
data:
  today: {history: sensor.outdoor_temperature, resample: 30min}
  yesterday: {history: sensor.outdoor_temperature, resample: 30min, offset: -1d}
marks:
  - lineY: {data: yesterday, x: t, y: v, strokeDasharray: '4 4', curve: smooth, label: yesterday, unit: '°C'}
  - lineY: {data: today, x: t, y: v, curve: smooth, label: today, unit: '°C'}
color: {domain: [today, yesterday], range: ['#fb923c', '#94a3b8'], legend: true}
```

Energy per device over the last 7 days as a donut, the total in the middle:

```yaml
type: custom:chart-grammar-card
name: Energy by device
span: {length: 7d, end: day}
data:
  devices:
    statistics: [sensor.heat_pump_energy, sensor.washer_energy, sensor.dishwasher_energy]
    period: day
    stat: change
    names: {sensor.heat_pump_energy: heat pump, sensor.washer_energy: washer, sensor.dishwasher_energy: dishwasher}
marks:
  - pie: {data: devices, inner: 0.6, center: total, labels: percent, unit: kWh, precision: 1}
```

Sensor batteries as rings, red below 20 %:

```yaml
type: custom:chart-grammar-card
name: Batteries
data:
  batteries:
    state: [sensor.front_door_battery, sensor.window_battery, sensor.motion_battery]
    names: {sensor.front_door_battery: front door, sensor.window_battery: window, sensor.motion_battery: motion}
marks:
  - gauge: {data: batteries, precision: 0, steps: {0: '#f87171', 20: '#fbbf24', 40: '#34d399'}}
```
