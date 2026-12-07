# Architecture

The card is strict TypeScript in four layers. Node 24 runs the sources and the tests directly (type stripping);
esbuild bundles `src/index.ts` into `dist/chart-grammar-card.js`.

```
src/
  index.ts            entry: the custom element, window.customCards, window.chartGrammarCard
  names.ts            every public name (element, CSS prefix, registry, version)
  domain/             pure logic: config, time, rows, resampling, intervals, lists, pipeline steps, expressions
  application/        the use case "datasets for a window", forecast subscriptions, and the ports they need
  adapters/           Home Assistant (ports over hass), formatting (Intl), TanStack Charts (config + rows → chart,
                      pipeline transforms)
  ui/                 the custom element, its header, CSS and theme
```

## Layers

- **domain**: what the YAML means, without any platform. `config.ts` has the types of the whole card config, its
  vocabulary (mark, curve, scale, transform, reducer and interval names, forecast types), the checks with the
  messages users see (`parseCardConfig`, `checkDatasets`: sources, `from:` and its cycles) and the readers that
  give every option one meaning (`resampleOptions`, `intervalStates`, `entitiesOf`, `sourceOf`, `datasetOrder`,
  `rowStep`, …). `time.ts` (durations, local calendar periods, the chart window and `windowWords`, the window as words
  describe it, `parseTime` for times in data), `table.ts` (the grid of the table view: series merged into rows by
  key, pivot columns, step-wise fill, the row cap, each series' extent and value now),
  `zoom.ts` (zoom windows on a continuous x axis: zooming around an anchor, panning, brushing, following a window
  that moved on), `rows.ts` (row shapes, derived fields and the rows of several datasets as one, `from: [a, b]`), `states.ts`, `resample.ts` and `intervals.ts` turn recorded states
  into rows; `lists.ts` turns list items (attributes, forecasts) into rows; `pipeline.ts` resolves the card's
  additions in transform options (accessors, reducer names, durations as row counts, local calendar intervals)
  without TanStack. `expression.ts` is the one place that compiles dashboard JavaScript ("= …" expressions,
  `transform`, `filter`, `fields`, pipeline accessors, header transforms, `definition`).
- **application**: `load-datasets.ts` is the use case, in two steps so the card can rebuild without querying:
  `fetchRecorded` asks the recorder (one history query per offset, statistics per dataset, all in parallel) and
  `buildDatasets` turns its answers, the current list attributes and states and the latest forecasts into rows per
  dataset (dataset `span` and `offset`; long and wide rows; `filter`, then the pipeline; derived datasets in
  dependency order; dataset expressions get `hass`, which the application passes on without knowing it, and the window as
`range`); `advanceRecorded` moves the kept answers on to a later window with the new states of live
  history entities (appended, deduplicated, trimmed to the window). `pipeline.ts` runs a dataset's steps; `forecasts.ts` (`ForecastFeed`) keeps one forecast subscription
  per entity and type and the latest forecast of each. They talk to the outside only through `ports.ts`:
  `HistorySource` (recorded states, statistics periods), `EntityInfo` (names, units, current attributes and states),
  `ForecastSource` (forecast subscriptions) and `TransformRunner` (one pipeline step), in decoded shapes, not
  Home Assistant's wire format or TanStack's types.
- **adapters**: `home-assistant.ts` implements the Home Assistant ports over `hass.callWS` (compressed history,
  statistics), `hass.connection.subscribeMessage` (`weather/subscribe_forecast`) and `hass.states`; `format.ts`
  is the Intl formatter for `hass.locale`; `texts.ts` holds every text the card shows or announces, one record per
  language (English for others). `tanstack/transforms.ts` is the `TransformRunner` on TanStack's
  transforms and reducers. `tanstack/` builds the chart:
  `chart-builder.ts` picks the definition, facet or spec path; `spec.ts` assembles one spec from `marks.ts`
  (with `series.ts` for automatic `z`, `mark-data.ts` for rows and labels and `area-baseline.ts` for areas that fill
  to the bottom of their axis, read from the resolved scale in TanStack's `resolveLayout`, and `highlight.ts` for the
  dim state that `highlight: series` adds to every mark: TanStack's focus-driven `states`), `scales.ts` (x, y and
  named scales alike, with `local-time-scale.ts`), `color.ts` and `tooltip.ts`; `facet.ts` and `definition.ts` are the other two paths;
  `data-series.ts` reads the built marks as series (every value as the tooltip writes it, through `pointParts`) and
  `accessible.ts` turns them into the description and the table view's model (`ChartBuilder.description`, `table`);
  `cursor.ts` is the sync cursor's host extension (TanStack's cursor host, resolving a shared x step-wise) and
  `legend.ts` the legend of `legend.toggle` (TanStack host control buttons). What the card on screen adds to a build
  is its `ChartView` (`context.ts`): the zoom window (the x axis `viewport`, `scales.ts`), the series hidden from the
  legend (their rows are left out in `marks.ts`, the color domain keeps them), the sync cursor (`spec.ts`, with a
  default x crosshair); `ChartBuilder.entityOf` names a point's entity for more-info;
  `context.ts` holds what every part reads and the two named loose boundaries (`AnyMark`, `asTanStackOptions`).
- **ui**: `card.ts` is the element's lifecycle (config, hass updates, one fetch at a time, refresh timer, forecast
  subscriptions while attached and connected, rebuilds from the kept recorder answers when a forecast arrives or a
  history, state or list entity, or an entity an expression reads by name (`expressionEntities`), changes, throttled, with live history states appended, chart host, its name and
  description, the table button and view, the zoom window and hidden series that outlive refreshes);
  `interactions.ts` wires the chart area's browser events (capture phase, before TanStack's host) to `activation.ts`
  (what a click, a tap or Enter does: more-info, else TanStack's pin) and `gestures.ts` (zoom, pan, brush, pinch,
  double click, keys; DOM-free); `sync.ts` is the page's registry of sync groups (one TanStack cursor controller per
  group while its cards' charts are mounted); `header.ts`, `styles.ts`, `theme.ts`, `table-view.ts` and
  `error-text.ts` are its parts. The
  card composes the layers: it loads datasets with the Home Assistant ports and the TanStack transform runner and
  hands the rows to `ChartBuilder`.

## Dependency rule

`ui → adapters → application → domain`, never the other way. The domain imports only the domain: no packages,
no browser globals. The application imports only the domain and its own ports, so it runs the pipeline without
knowing TanStack: a step is resolved in the domain and run through the `TransformRunner` port, which the adapter
implements. Adapters never import the UI. `test/architecture.test.ts` checks this on every test run.

## Where to add…

- **A mark option** (a card addition like `gradient` or `unit`): its type in `MarkOptionsConfig`
  (`domain/config.ts`), its handling in `adapters/tanstack/marks.ts` (and `tooltip.ts` if the tooltip reads it),
  and its name in `CARD_OPTIONS` there, so it is not passed to TanStack. A TanStack option needs nothing: options
  go to the mark function as written. A new TanStack mark goes into `MARK_NAMES`, and into `STATE_MARKS`
  (`adapters/tanstack/highlight.ts`) when its options take `states`, so it dims with `highlight: series`.
- **A dataset source** (besides `history`, `statistics`, `rows`, `list`, `forecast`, `state`): its option in
  `DatasetConfig` and `SOURCES` (`domain/config.ts`, with its checks in `checkDatasets`), a port method
  (`application/ports.ts`: a query on `HistorySource` when the recorder answers it, so `fetchRecorded` asks for it;
  something current like `EntityInfo.attribute` and `EntityInfo.state`, or a subscription like `ForecastSource`,
  when it changes on its own) with its Home Assistant implementation in `adapters/home-assistant.ts`, and its rows in `sourceRows`
  (`application/load-datasets.ts`); pure steps (decoding, mapping items, aggregating) go into `domain/`. A source
  that changes by itself also needs the card to rebuild (`ui/card.ts`: `_rebuild`), and `datasetWindow` decides
  whether its data ends at now (recorded data) or at the window end (lists, forecasts).
- **A pipeline transform**: its name in `TRANSFORM_NAMES` (`domain/config.ts`); its required options in
  `REQUIRED` and any card addition to its options in `pipelineStep` (`domain/pipeline.ts`); its TanStack function in
  `TRANSFORMS` (`adapters/tanstack/transforms.ts`), a record over all names, so the compiler points at what is
  missing; its output fields in the README table. A reducer: its name in `OUTPUT_REDUCER_NAMES` (and
  `REDUCER_FUNCTION_NAMES` with its function in `REDUCER_FUNCTIONS` when it is not one of TanStack's strings).
- **A scale type**: its name in `SCALE_TYPES` (`domain/config.ts`) and its factory in `scaleFactory`
  (`adapters/tanstack/scales.ts`); the switch there is exhaustive, so the compiler points at what is missing.
- **A curve**: its name in `CURVE_NAMES` and its d3 curve in `CURVES` (`adapters/tanstack/marks.ts`), a record
  over all names.
- **An interaction option**: its type and check in `InteractionsConfig` / `checkInteractions` and its default in
  `interactionOptions` (`domain/config.ts`); what it changes in a build goes through `ChartView` (adapters, no DOM),
  what it does with events into `ui/interactions.ts`, with the decision itself DOM-free (`activation.ts`,
  `gestures.ts`) so it is tested without a browser.
- **A text the user sees** (a button label, an announcement): its key in `Texts` and in every language's record
  (`adapters/texts.ts`); the UI reads `textsFor(language)` with the formatter's language. A button in the card's
  corner goes into `.actions` (`ui/styles.ts`), after the error badge.

## Tests

`test/` mirrors `src/`: `domain/`, `application/` (through the Home Assistant adapter over a fake websocket),
`adapters/` (the forecast subscription races, every pipeline transform on TanStack), `ui/` (the element in a
minimal DOM, `test/fixtures/dom.ts`, with a recording chart host: fetches, forecast subscriptions, list rebuilds,
live history, the table view; with `recorder.scenes` the host lays its definition out and resolves pointers, for
the interactions: more-info, zoom, brush, legend and sync), the zoom gestures and press policy without a DOM,
`examples.test.ts` (every card in `examples/`, README.md and MIGRATION.md against the fake Home Assistant in
`test/fixtures/fake-hass.js`, which stays JavaScript for the demo page; each card's description and table view, which
holds the value of every tooltip line) and `dist.test.ts` (the built bundle in
the same DOM). `npm test` runs them in three time zones.
