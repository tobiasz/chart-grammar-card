# Migrating from apexcharts-card: instructions for an AI agent

This file is written for an AI agent (Claude Code or another) that moves `custom:apexcharts-card` cards to
`custom:chart-grammar-card`. For example, in your Home Assistant configuration repository:

> Move the ApexCharts cards in `dashboards/energy.yaml` to chart-grammar-card following MIGRATION.md and README.md from
> the chart-grammar-card repository. Do not save anything; show me the YAML and a list of differences.

Or paste this file, README.md and your card's YAML to the agent.

---

## Task

You move `custom:apexcharts-card` cards (and wrapper cards that take the same configuration) to
`custom:chart-grammar-card`. The goal is the same message, not the same pixels: the same data, time window, series,
colors, units and header states. README.md describes the target format; read it before the first card. Cards written
for apexcharts-card 3.0 (December 2026) also use the options in "Mapping: apexcharts-card 3.0".

## Rules

1. **Only entities and attributes from the source card.** Do not add new ones. If you can reach Home Assistant (MCP,
   API, templates), check that the entities exist, their units, and that `statistics` sources have a `state_class`.
2. **Keep** series names (as `label`), colors, `unit`, `float_precision` (as `precision`), `graph_span`, height and
   header states.
3. **One y axis.** Several `yaxis` with the same unit become one axis. Axes with different units are two measures:
   propose two cards or a `facet`. Build a second axis (a named scale, `scales.<name>: {channel: y, side: right}` and
   `yScale: <name>` on the mark; it takes `domain`, `format`, `ticks` and `nice` like `y`) only when the user asks
   for it.
4. **JS expressions** in apexcharts-card are function bodies (`transform: "return x / 1000;"`, `EVAL:function…`, and
   in 3.0 `[[[ return …; ]]]` in any option). Here they are expressions after `=`, or bare in `transform` / `filter`;
   an option that takes no expression here gets a fixed value, listed under "Differences":
   - `transform` gets the number `v` (the state is already a number): `return x / 1000;` → `v / 1000`. `null` drops
     the point (a gap). Turn several statements into one expression or `(() => { … })()`.
   - A text state (`on`/`off`, modes) does not reach `transform`, because it is not a number: use `as: intervals` with
     `when` and a `rect` mark (intervals `start`–`end`).
   - Axis formatters (`yaxis.labels.formatter`, `xaxis.labels.format`) → `scales.y.format` (`{unit, precision}`, `"= …"`
     with `v`, or a time pattern such as `'MMM yyyy'`; README, "Formats and `fmt`").
   - A custom tooltip (`tooltip.custom`) → `tooltip: "= …"` on a mark (`d` row, `p` point, `fmt(v, decimals)` and the
     date helpers `fmt.date(d, 'd MMMM yyyy')`, `fmt.time(d)`, `fmt.day(d)`, `fmt.month(d)`). A custom line replaces
     the default one entirely (no label in front). Different decimals per series in one mark: `precision: {bought: 0,
     sold: 2}` (keys are `series` values or the `label`).
   - Logic over several series at once (e.g. "which one is active") → `tooltip.title` on the card. The expression gets
     `x` (the hovered time) and `at('dataset')`: the dataset's `v` at that time (`at('dataset', 'field')` for another
     field, `null` when missing), and for an `as: intervals` dataset the interval row containing `x`, or `null`. Set
     `tooltip: false` on the marks so only the title builds the tooltip; separate lines with `'\n'`. Return text, not
     HTML. (There are also `points`, the focused marks' points: `p.markId` is the mark's `id`, `p.datum` the row,
     `p.xValue`, `p.yValue`; a `rect` band is rarely among them, so use `at` for intervals.)
   - Quote expressions in YAML (`transform: "v > 0 ? v : null"`): a colon followed by a space, or a leading `-`, `[`
     or `{`, breaks YAML otherwise. Write multi-line expressions as a `|-` block (a newline in JS text is then a plain
     `'\n'`); inside YAML double quotes you would need `\\n`.
   - Order inside a dataset: `transform`, then `resample`, then `filter`, then `pipeline`.
5. **Leave styling to the card.** Drop options the theme handles: `toolbar`, `animations`, grid and axis
   colors (`grid.*`, `foreColor`, `labels.style`), `tooltip.theme`, `legend.labels.colors`, `datetimeUTC`, `locale`,
   `hours_12`, `cache`, `update_delay` (new states are appended as Home Assistant sends them).
6. **A color is a constant, not a field.** `stroke` and `fill` take a color (`'#f97316'`) or an expression `"= …"`,
   never a field name. To put a mark in the legend, give it no `stroke`/`fill` but a `label` (the card assigns it to
   the color scale under that label; this applies to `lineY` and `areaY` too, also with a single-entity dataset), and
   set the colors in `color: {domain: [labels], range: [colors], legend: true}`. A dataset with several entities in
   one mark: `z: series`, with the `names` values in `domain`. Backgrounds and bands outside the legend keep `fill` and
   `decorative: true`. Without `z`, a labelled multi-entity mark is named `label · series` in the legend and tooltip.
7. **Never guess silently.** List everything that does not map 1:1 under "Differences", with a proposal.

## Mapping: card

| apexcharts-card | chart-grammar-card |
| --- | --- |
| `graph_span: 24h` | `span: 24h` |
| time units `s`, `min` (or `m`), `h`, `d`, `w`, `month`, `y` | the same, but `mo` for a month; `mo` and `y` are calendar months and years (apexcharts-card counts a month as 365.25 / 12 days) |
| `graph_span: 30d` + `span: {end: day}` | `span: {length: 30d, end: day}` (`end`: `hour`, `day`, `week`, `month`, `year`) |
| `graph_span: 24h` + `span: {start: day}` | `span: {length: 24h, start: day}` |
| `span.offset: -1d` | `span: {length: …, start/end: …, offset: -1d}` (shifts the whole window) |
| no `update_interval` (redraws on every state change) | nothing: the card redraws when an entity changes (live updates, at most every 10 s) and fetches again every 5 min |
| `update_interval: 1min` (redraws only then) | `refresh: 1min` (at least 10 s) and `live: false` |
| `header.title` / `name`, `icon` | `name`, `icon` |
| `header.show_states` + series with `show.in_header` | a `header:` list (`entity`, `name`, `unit`, `precision`, `attribute`, `transform`) |
| a series with `show.in_chart: false` | only a `header:` entry, no dataset and no mark |
| `apex_config.chart.height` | `height` |
| `chart.sparkline.enabled: true` | `guides: false` |
| `stroke.curve` | `curve` on `lineY`/`areaY` (not on `differenceY`, which draws straight segments) |
| `fill.type: gradient` + `opacityFrom`/`opacityTo` | `gradient: [opacityFrom, opacityTo]` on `areaY` |
| `yaxis[].min` / `max` | `scales.y.domain: [min, max]`; a missing end is `null` (from the data), e.g. `[0, null]` |
| `min: '\|-5\|'`, `max: '\|+5\|'` (relative to the data) | `domain: ["= min - 5", "= max + 5"]` (`min`, `max` are the extremes of all marks on the axis, `ruleY` thresholds included) |
| `align_to: 5` | round in the expression: `"= Math.floor((min - 5) / 5) * 5"`, `"= Math.ceil((max + 5) / 5) * 5"` |
| `yaxis[].decimals`, `labels.formatter` | `scales.y.format: {precision, unit}` (the ticks then step by at least 10^-precision, so labels never repeat) or `"= …"` |
| `yaxis[].apex_config.tickAmount`, `stepSize` | `scales.y.ticks: <number>` (approximate tick count); exact values: `scales.y.axis.ticks.values: [0, 20, 40]` |
| `plotOptions.bar.columnWidth`, `borderRadius` | `inset` / `maxThickness` (px) and `radius` on `barY` |
| `legend.show: true` (≥ 2 series) | a legend from the color scale: marks without `stroke`/`fill`, with `label`, and `color: {domain: [labels], range: [colors], legend: true}` on the card |
| `legend.position`, `legend.horizontalAlign` | drop (the legend sits above the chart) |
| `header.colorize_states`, `header.floating`, `show.last_updated` | drop |
| `stacked: true` | one dataset with a list of entities (`history: [a, b]`) and one `areaY`/`barY` mark with `y: v` (stacked by default) |
| `all_series_config` | merge into every series before mapping |
| `now.show` | a rule at now: `ruleX: {values: "= [new Date(range.now)]", strokeDasharray: '4 4', decorative: true}` (needed when the window reaches into the future) |
| `span.end` / `graph_span` reaching into the future (forecasts, tomorrow's prices) | `span: {length: 48h, start: day}` (today and tomorrow) or `span: {length: 48h, offset: +24h}` (24 h back, 24 h ahead) |
| `chart_type: scatter` | `dot` |
| `chart_type: pie`, `donut` | one `pie` mark over one dataset of every series' entity (`pie` draws alone); `donut` adds `inner: 0.6` (and `center: total` for a total in the middle). The series' last value: a `state:` dataset (`state: [a, b]`, no `span`); with `group_by` over the span: `statistics` (`stat: change` for meters) or `history` and `reduce: sum` / `mean` / `max`… on the pie. Series `name` → `names` in the dataset, `color` → `color: {domain, range}` |
| `chart_type: radialBar` | one `gauge` mark over one dataset of every series' entity: one series is a gauge, several are rings, each on its own scale (`max` per ring: `{name: 100}`; values in % default to 0–100). Last values as for `pie` (`state:` or `reduce`). `angles: [0, 270]` is the default of rings; ApexCharts' full circle is `angles: [0, 360]` (then the legend names them). Series `color` → `color: {domain, range}`, or `steps` for colours by value |
| `apex_config.chart.zoom.enabled: true`, the toolbar's zoom | `interactions: {zoom: x}` (Ctrl + wheel, pinch, drag to pan, double click resets) |
| `brush` (a small chart selecting the main chart's range) | `interactions: {brush: true}`: a drag on the chart itself zooms to the range; no second chart. List under "Differences" |
| tooltips shared between cards | `interactions: {sync: <group>}` on every card of the group |
| `header_actions`, `color_threshold` on lines | not supported yet; list under "Differences" |

## Mapping: series

| apexcharts-card | chart-grammar-card |
| --- | --- |
| `entity`, `attribute` | a dataset in `data:` (`history: entity`, `attribute`); series with the same settings may share one (`history: [a, b]` or `history: {column: entity}`) |
| `name` | `label` on the mark (and `names` in the dataset) |
| `type: line` | `lineY` |
| `type: area` | `areaY` with `fill` (and `gradient` or `fillOpacity`); with `stroke_width` > 0 also a `lineY` on top, and the area `decorative: true`. It fills to the bottom of the axis and leaves the axis to the data, as ApexCharts does |
| a binary or text state drawn as a band (e.g. `transform: "return x === 'on' ? -10 : 0;"`) | an `as: intervals`, `when: 'on'` dataset and a `rect` with `x1: start`, `x2: end`, `y1`/`y2` (`"= -10"`, `"= 0"`, or `y: full`), `inset: 0` (so short intervals do not vanish) |
| `type: column` | days, hours, months: `barY` with `x: day` / `x: hour` (category axis); several series side by side: `z: series`, `layout: group` (series of different datasets, e.g. today and `offset: -1d`: one dataset `from: [today, yesterday]` and `z: dataset`); on a time axis: `rect` with `x1: t`, `x2: "= new Date(d.t.getTime() + <period ms>)"`, `y1: "= 0"`, `y2: v` |
| `curve: smooth` / `straight` / `stepline` | `curve: smooth` / no `curve` / `curve: step` |
| `color` | `stroke` (line), `fill` (area, bar, `rect`) |
| `opacity` | `fillOpacity` |
| `stroke_width` | `strokeWidth` (0 on an area = no `lineY`) |
| `stroke_dash: 4` | `strokeDasharray: '4 4'` |
| `unit`, `float_precision` | `unit`, `precision` on the mark (the card writes units as Home Assistant does: "21 °C", "45%", "270°"; in your own `"= …"` text write `fmt(v, 0) + '%'`) |
| `group_by: {duration, func}` | `resample: {every: duration, func}`; `func`: `avg`, `min`, `max`, `sum`, `first`, `last` (`raw` = no `resample`); for meters prefer `statistics` with `stat: change` |
| `group_by.func: median`, `delta`, `diff` | a `pipeline` step over the raw or resampled rows: `binTimeX: {value: t, interval: hour, outputs: {v: {value: v, reduce: median}}}` (`delta`: `reduce: delta`; `interval`: `minute`, `hour`, `day`, `week`, `month`; the rows carry `x1`/`x2` dates, so `x: x1`); `diff` between neighbours: `rollingWindow: {size: 2, outputs: {diff: {value: v, reduce: delta}}}` |
| a moving average (`data_generator` or a statistics/filter sensor) | `resample` and `pipeline: [{rollingWindow: {size: 24h, outputs: {avg: {value: v, reduce: mean}}}}]` (`size` a duration at the resample step, or a row count), `y: avg` |
| a running total (`data_generator` summing up) | `pipeline: [{cumulative: {outputs: {total: {value: v, reduce: sum}}}}]`, `y: total` |
| `group_by.fill: last` / `null` / `zero` | `resample.fill: last` (default) / `'null'` / `zero` |
| `start_with_last`, `extend_to` | drop: history starts from the state at the window start and extends to now (or the window end), with or without `resample` |
| `transform` | `transform` (an expression in `v`, see rule 4); `null` is a gap, as in ApexCharts; a `transform` (or `filter`, `fields`) reading another entity (`hass.states['input_number.x'].state`) stays one, and the chart redraws when that entity changes |
| `invert: true` | `transform: -v` |
| `statistics: {type, period}` | `statistics: entity` (or a list / map, as in `history`; `names` sets `series`), `stat: type`, `period: period` |
| `statistics.align` | drop (time = period start); irrelevant for `barY` with `x: day` |
| `data_generator` returning a constant entity state (`[[start, state], [end, state]]`) | `ruleY` with `values: "= [Number(hass.states['entity'].state)]"` |
| `data_generator` returning the current state (or an attribute) as one point or column (`[[new Date(), entity.state]]`, a "forecast for this month" bar) | a `state:` dataset (`{state: entity}`; rows `{t: now, v, state, attributes…}`, `fields: {v: "= d.attribute"}` for an attribute) and a mark on `x: month` / `x: day` / `x: t` |
| `data_generator` mapping a list in the entity's attributes (`entity.attributes.raw_today.map(…)`, Nordpool, Solcast `detailedForecast`, tariffs) | a `list:` dataset: `list: entity`, `attribute: [raw_today, raw_tomorrow]` (concatenated), `fields: {t: <time key>, v: <value key>}`; an object map `{time: value}` needs no `fields`. Times: ISO with offset, a date, a local time without offset or epoch numbers. Arithmetic on the value: `transform` (`v * 100`) or `fields: {v: "= d.value * 100"}` |
| `data_generator` reading a weather forecast (`entity.attributes.forecast`, removed from Home Assistant in 2024, or a template sensor holding one) | a `forecast:` dataset: `forecast: weather.x`, `type: hourly` / `daily` / `twice_daily`, `y: temperature` (or `fields: {v: temperature}`); `templow` comes with daily forecasts |
| any other `data_generator` | the `definition` escape hatch (rows from `hass.states[…]`), or a `rows` dataset when the data is constant |
| `offset` of a few minutes (tooltip alignment) | drop |
| `offset: -1d` and longer (comparison with the past) | a separate dataset with `offset: -1d` (same entity, same `resample` / `transform`) and its own mark and label (`show.offset_in_name` → add the period to the `label`, e.g. "a day earlier"); `-1month` → `-1mo`, `-1y` stays (by the calendar) |
| columns per month (`group_by: {duration: 1month}` is not possible there; `statistics` with `period: month`) | `statistics: …`, `period: month`, `stat: change` and `barY` with `x: month` (one slot per month of the window); a year over year comparison: the same dataset with `offset: -1y` as a second mark |
| `show.legend_value`, `in_legend`, `offset_in_name`, `hidden_by_default`, `extremas` | drop; `datalabels` → a `text` mark only on request |
| `yaxis_id` | see rule 3 |

## Mapping: apexcharts-card 3.0

The tables above hold for both versions. In 3.0 a card without `layout` (or with `layout: modern`) shows the header
with the state of every series and uses it as the legend; `layout: classic` is the 2.x look.

| apexcharts-card 3.0 | chart-grammar-card |
| --- | --- |
| no `layout`, `layout: modern` | a `header:` entry for every series unless `show.in_header: false` (none with `header.show_states: false`), and a legend from the color scale (rule 6) |
| `layout: classic` | as a 2.x card |
| hovering a series in the header fades the others | nothing: `highlight: series` is the default with 2+ series |
| `header.icon` | `icon` |
| `header.colorize_states`, `states_align`, `position`, `mode`, `size`, `show.background: false` | drop |
| `compare: true` or `1` (the previous period, one `graph_span` back) | a second dataset of the same entity with `offset` of minus the span (`span: 24h` → `offset: -24h`, `7d` → `-7d`) and its own mark and label, as for `offset` above |
| `compare: -1y`, `compare: [-1span, -1y]` | one such dataset per period (`offset: -1y`) |
| offsets in spans (`-1span`) that follow the range selector, `show.header_compare`, `show.tooltip_compare`, `diff_pct` | not supported: an `offset` is fixed and a range button keeps it; list under "Differences" |
| `sync` (cards sharing hover, range and zoom) | `interactions: {sync: <group>}` (the moment shown) and `range: {group: <group>}` (the time range) on every card; zoom is not shared, list under "Differences" |
| `range_selector` presets | `range: {group, options}` on the card that shows the buttons (each option a span, or `span` with `label`, `period`, `resample`), `range: {group}` on the others |
| a range selector card without series | the buttons on one of the charts (`range.options`) |
| the `calendar` preset, navigation arrows (`step`, `skip`, `max`), the compare control | not supported; list under "Differences" |
| a window reaching before the recorder's history (3.0 shows hourly statistics there by itself) | a `statistics` dataset (`period: hour`, `stat: mean`) for spans longer than the history (10 days by default); range options with a `period` for long ranges |
| `downsample: true` | `resample` at a step that fits the span (`15min` for a day, `1h` for a week); zooming in does not bring the detail back |
| `modern_tooltip` (the default), `modern_tooltip: {enabled: false}` | drop: the card's tooltip lists every series at the moment |
| `modern_tooltip.custom` | `tooltip.title` on the card or `tooltip: "= …"` on a mark (rule 4) |
| `show.in_tooltip: false` | `tooltip: false` on that mark |
| `show.chart_stats`, `header_stats` | not supported; a `ruleY` at a fixed value only on request; list under "Differences" |
| `energy_date_selection: true` | not supported (the card shows its own `span` or the `range` of its group); list under "Differences" |
| `header_actions`, the `isolate-series` action, buttons of other cards hiding series (`fire-dom-event` with `chart_id`) | not supported: a click on a point opens its entity (`interactions.tap`), the legend's buttons hide and show series (`legend.toggle`); list under "Differences" |
| `chart_type: candlestick` | the `definition` escape hatch, or keep ApexCharts |

## Example: a `data_generator` over an attribute list

Before (apexcharts-card, shortened):

```yaml
type: custom:apexcharts-card
graph_span: 48h
span: {start: day}
now: {show: true}
series:
  - entity: sensor.electricity_price
    type: column
    data_generator: |
      return [...entity.attributes.raw_today, ...entity.attributes.raw_tomorrow]
        .map((p) => [new Date(p.start).getTime(), p.value]);
```

After:

```yaml
type: custom:chart-grammar-card
span: {length: 48h, start: day}
data:
  price:
    list: sensor.electricity_price
    attribute: [raw_today, raw_tomorrow]
    fields: {t: start, end: end, v: value}
marks:
  - barY: {data: price, x: "= new Date((+d.t + +d.end) / 2)", y: v, fill: '#60a5fa', label: price}
  - ruleX: {values: "= [new Date(range.now)]", strokeDasharray: '4 4', decorative: true}
```

Differences: the bars sit in the middle of their hour (`x` from `start` and `end`); the window is today and tomorrow, so
`now` is a rule over `range.now`.

## Output

For every card return:

1. **YAML** of the new card, complete and ready to paste (the same `grid_options` and `visibility` as the source).
2. **Differences**: what you changed, dropped or simplified and why, with a proposal for everything marked "not
   supported yet".
3. **To check**: what the user should look at live (axis range, colors side by side, the tooltip).

If you can render the dashboard (e.g. a browser with Home Assistant), put the new card next to the old one and compare
before you answer. Never save to a dashboard without the user's consent.

## Example (verified live)

Before (apexcharts-card, shortened):

```yaml
type: custom:apexcharts-card
graph_span: 24h
header: {show: true, title: Humidity, 24 h, show_states: true}
yaxis: [{min: '|-5|', max: '|+5|', decimals: 0, align_to: 5}]
series:
  - {entity: sensor.bedroom_humidity, name: room, type: area, color: '#60a5fa', unit: '%', float_precision: 0,
     group_by: {func: avg, duration: 5min}}
  - entity: input_number.humidity_goal_min
    name: goal from
    color: '#9a9ab2'
    stroke_dash: 4
    show: {in_header: false}
    data_generator: return [[start.getTime(), Number(entity.state)], [end.getTime(), Number(entity.state)]];
```

After:

```yaml
type: custom:chart-grammar-card
name: Humidity, 24 h
span: 24h
header:
  - {entity: sensor.bedroom_humidity, name: room, unit: '%', precision: 0}
data:
  rh: {history: sensor.bedroom_humidity, resample: {every: 5min, func: avg}}
marks:
  - areaY: {data: rh, x: t, y: v, fill: '#60a5fa', gradient: [0.4, 0.02], decorative: true}
  - lineY: {data: rh, x: t, y: v, stroke: '#60a5fa', label: room, unit: '%', precision: 0}
  - ruleY: {values: "= [Number(hass.states['input_number.humidity_goal_min'].state)]", stroke: '#9a9ab2',
      strokeDasharray: '4 4', decorative: true}
scales:
  y: {domain: ["= Math.floor((min - 5) / 5) * 5", "= Math.ceil((max + 5) / 5) * 5"], format: {precision: 0}}
```

Differences: area and line are separate marks (the area has no tooltip); the threshold comes from the entity state
instead of `data_generator`; one series, so no legend.
