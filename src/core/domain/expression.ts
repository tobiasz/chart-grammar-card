// JavaScript from the dashboard: "= …" channels and formats, data `transform` / `filter`, list `fields`, pipeline
// accessors, header transforms, the tooltip title and the `definition` escape hatch are all compiled here, into
// functions with fixed parameters.
// The code runs in the browser of everyone who opens the dashboard (see README, "Security").

import { isRecord } from './objects.ts';

/** A JavaScript expression from the dashboard. Where a field name is also allowed, an expression starts with "=". */
export type Expression = string;

/** A number formatter: `fmt(v, decimals)`, at most `decimals` decimals in the user's number format. */
export type NumberFormat = (value: unknown, precision?: unknown) => string;

/**
 * `fmt` in chart expressions: the number formatter, with date helpers in the user's language. A date is a Date, a
 * time in ms or a time text as in data (ISO 8601, a date, a local time); anything else gives "–".
 */
export interface ExpressionFormat extends NumberFormat {
  /** A time pattern (yyyy, yy, MMMM, MMM, MM, ddd, dd, d, HH, mm), or the localized date without one. */
  date(d: unknown, pattern?: string): string;
  /** The time of day, as tooltip headings show it ("14:00", "2:00 PM"). */
  time(d: unknown): string;
  /** The derived `day` label ("6.12", "12/6"). */
  day(d: unknown): string;
  /** The derived `month` label ("gru 2026", "Dec 2026"). */
  month(d: unknown): string;
}

/** True for text starting with "=" (after spaces): an expression where a field name or a pattern is also allowed. */
export function isExpression(value: unknown): value is string {
  return typeof value === 'string' && value.trimStart().startsWith('=');
}

/** The code of an expression, without its leading "=". */
export function expressionCode(text: unknown): string {
  return String(text).replace(/^\s*=/, '');
}

// The one place that turns dashboard text into code. A syntax error says which snippet: `${source}: ${message}`.
function compile<Args extends unknown[]>(params: readonly string[], body: string, source: string): (...args: Args) => unknown {
  try {
    return new Function(...params, body) as (...args: Args) => unknown;
  } catch (e) {
    throw new Error(`${source}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** An expression (with or without "=") over `params`; a syntax error reads `label "code": message`. */
export function compileExpression<Args extends unknown[]>(
  text: unknown,
  params: readonly string[],
  label = 'invalid expression',
): (...args: Args) => unknown {
  const code = expressionCode(text);
  return compile<Args>(params, `return (${code});`, `${label} "${code}"`);
}

/**
 * What dataset expressions (`transform`, `filter`, `fields`) see besides their row: `hass`, Home Assistant's current
 * states (`hass.states['input_number.limit'].state`), and `range`, the chart window ({start, end, now} in ms), as
 * mark `values` do. Opaque here: the card hands them over.
 */
export interface ExpressionScope {
  readonly hass: unknown;
  readonly range: unknown;
}

/** No `hass` and no `range` (tests, and code that builds rows without a card). */
export const NO_SCOPE: ExpressionScope = { hass: undefined, range: undefined };

/** Context of a data `transform`: the entity the value belongs to. */
export interface TransformRow {
  entity: string;
}

/** Data `transform`: a value `v` → the value drawn (null: a gap); `row`, `hass` and `range` in scope. */
export function compileValueTransform(text: unknown, scope: ExpressionScope = NO_SCOPE): (v: number, row: TransformRow) => unknown {
  const f = compileExpression<[v: number, row: TransformRow, hass: unknown, range: unknown]>(text, ['v', 'row', 'hass', 'range'], 'transform');
  return (v, row) => f(v, row, scope.hass, scope.range);
}

/** Data `filter`: false for rows to drop; `d` is the row, `v` its value; `hass` and `range` in scope. */
export function compileRowFilter(text: unknown, scope: ExpressionScope = NO_SCOPE): (d: unknown, v: unknown) => unknown {
  const f = compileExpression<[d: unknown, v: unknown, hass: unknown, range: unknown]>(text, ['d', 'v', 'hass', 'range'], 'filter');
  return (d, v) => f(d, v, scope.hass, scope.range);
}

/** A `fields:` expression of a list, forecast or state dataset: the item `d` → the field's value; `hass`, `range`. */
export function compileFieldExpression(text: unknown, scope: ExpressionScope = NO_SCOPE): (d: unknown) => unknown {
  const f = compileExpression<[d: unknown, hass: unknown, range: unknown]>(text, ['d', 'hass', 'range'], 'fields');
  return (d) => f(d, scope.hass, scope.range);
}

// `hass.states['domain.object_id']` (or "…", `…`, `?.[…]`) as written in an expression.
const STATE_READ = /\bhass\s*\.\s*states\s*(?:\?\.\s*)?\[\s*(['"`])([a-z0-9_]+\.[a-z0-9_]+)\1\s*\]/gi;

/**
 * The entities `text` reads by name through `hass.states[…]`, in order, each once. A name built at run time
 * (`hass.states['sensor.' + room]`) is not found.
 */
export function statesRead(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return [...new Set([...text.matchAll(STATE_READ)].map((m) => String(m[2])))];
}

/**
 * The entities that the texts in these config values (mappings and lists, a few levels deep) read by name, each
 * once (see statesRead).
 */
export function entitiesReadIn(values: readonly unknown[]): string[] {
  const texts: string[] = [];
  for (const value of values) collectTexts(value, texts);
  return [...new Set(texts.flatMap(statesRead))];
}

// The texts in a config value (mappings and lists, a few levels deep).
function collectTexts(value: unknown, out: string[], depth = 0): void {
  if (typeof value === 'string') out.push(value);
  else if (depth < 6 && Array.isArray(value)) for (const v of value) collectTexts(v, out, depth + 1);
  else if (depth < 6 && isRecord(value)) for (const v of Object.values(value)) collectTexts(v, out, depth + 1);
}

/** An accessor in `pipeline:` options: the row `d` (and TanStack's `ctx`: index, data) → a value. */
export function compilePipelineExpression(text: unknown): (d: unknown, ctx: unknown) => unknown {
  return compileExpression<[d: unknown, ctx: unknown]>(text, ['d', 'ctx'], 'pipeline');
}

/** Header `transform`: the state value `v` → the value shown; `hass` for other entities. */
export function compileHeaderTransform(text: unknown): (v: number, hass: unknown) => unknown {
  return compileExpression<[v: number, hass: unknown]>(text, ['v', 'hass'], 'transform');
}

/**
 * Chart expressions (channels, formats, domain ends, `values`, tooltip lines and title, facet labels): `params`
 * and then `fmt`, the number formatter with its date helpers.
 */
export function compileChartExpression<Args extends unknown[]>(
  text: unknown,
  params: readonly string[],
): (...args: [...Args, ExpressionFormat]) => unknown {
  return compileExpression<[...Args, ExpressionFormat]>(text, [...params, 'fmt']);
}

/** A function body (the `definition` escape hatch) with `names` destructured from its one argument. */
export function compileFunctionBody<Api extends object>(body: unknown, names: readonly (keyof Api & string)[]): (api: Api) => unknown {
  return compile<[api: Api]>(['api'], `const {${names.join(', ')}} = api;\n${String(body)}`, 'definition');
}
