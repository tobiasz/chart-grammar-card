# Architecture

The card is strict TypeScript in four layers. Node 24 runs the sources and the tests directly (type stripping);
esbuild bundles `src/index.ts` into `dist/chart-grammar-card.js`.

```
src/
  index.ts            entry: the custom element, window.customCards, window.chartGrammarCard
  names.ts            every public name (element, CSS prefix, registry, version)
  domain/             pure logic: config, time, rows, resampling, intervals, expressions
  application/        the use case "datasets for a window" and the ports it needs
  adapters/           Home Assistant (ports over hass), formatting (Intl), TanStack Charts (config + rows → chart)
  ui/                 the custom element, its header, CSS and theme
```

## Layers

- **domain**: what the YAML means, without any platform. `config.ts` has the types of the whole card config, its
  vocabulary (mark, curve, scale names), the checks with the messages users see and the readers that give every
  option one meaning (`resampleOptions`, `intervalStates`, `entitiesOf`, …). `time.ts` (durations, local calendar
  periods, the chart window), `rows.ts` (row shapes and derived fields), `states.ts`, `resample.ts` and
  `intervals.ts` turn recorded states into rows. `expression.ts` is the one place that compiles dashboard
  JavaScript ("= …" expressions, `transform`, `filter`, header transforms, `definition`).
- **application**: `load-datasets.ts` is the use case: the `data:` config and the window → rows per dataset
  (one history query per offset, statistics per dataset, all in parallel; dataset `span` and `offset`; long and
  wide rows; `filter` last). It talks to the outside only through `ports.ts`: `HistorySource` (recorded states,
  statistics periods) and `EntityInfo` (names, units), in decoded shapes, not Home Assistant's wire format.
- **adapters**: `home-assistant.ts` implements the ports over `hass.callWS` (compressed history, statistics) and
  `hass.states`; `format.ts` is the Intl formatter for `hass.locale`. `tanstack/` builds the chart:
  `chart-builder.ts` picks the definition, facet or spec path; `spec.ts` assembles one spec from `marks.ts`
  (with `series.ts` for automatic `z` and `mark-data.ts` for rows and labels), `scales.ts` (with
  `local-time-scale.ts`), `color.ts` and `tooltip.ts`; `facet.ts` and `definition.ts` are the other two paths;
  `context.ts` holds what every part reads and the two named loose boundaries (`AnyMark`, `asTanStackOptions`).
- **ui**: `card.ts` is the element's lifecycle (config, hass updates, one fetch at a time, refresh timer, chart
  host); `header.ts`, `styles.ts`, `theme.ts` and `error-text.ts` are its parts. The card composes the layers: it
  loads datasets with the Home Assistant ports and hands the rows to `ChartBuilder`.

## Dependency rule

`ui → adapters → application → domain`, never the other way. The domain imports only the domain: no packages,
no browser globals. The application imports only the domain and its own ports. Adapters never import the UI.
`test/architecture.test.ts` checks this on every test run.

## Where to add…

- **A mark option** (a card addition like `gradient` or `unit`): its type in `MarkOptionsConfig`
  (`domain/config.ts`), its handling in `adapters/tanstack/marks.ts` (and `tooltip.ts` if the tooltip reads it),
  and its name in `CARD_OPTIONS` there, so it is not passed to TanStack. A TanStack option needs nothing: options
  go to the mark function as written. A new TanStack mark goes into `MARK_NAMES`.
- **A dataset source** (besides `history`, `statistics`, `rows`): its option in `DatasetConfig`, a query method
  on `HistorySource` (`application/ports.ts`) with its Home Assistant implementation in
  `adapters/home-assistant.ts`, and its rows in `application/load-datasets.ts`; pure steps (decoding states,
  aggregating) go into `domain/`.
- **A scale type**: its name in `SCALE_TYPES` (`domain/config.ts`) and its factory in `scaleFactory`
  (`adapters/tanstack/scales.ts`); the switch there is exhaustive, so the compiler points at what is missing.
- **A curve**: its name in `CURVE_NAMES` and its d3 curve in `CURVES` (`adapters/tanstack/marks.ts`), a record
  over all names.

## Tests

`test/` mirrors `src/`: `domain/`, `application/` (through the Home Assistant adapter over a fake websocket),
`adapters/`, `ui/` (the element in a minimal DOM, `test/fixtures/dom.ts`, with a recording chart host),
`examples.test.ts` (every card in `examples/`, README.md and MIGRATION.md against the fake Home Assistant in
`test/fixtures/fake-hass.js`, which stays JavaScript for the demo page) and `dist.test.ts` (the built bundle in
the same DOM). `npm test` runs them in three time zones.
