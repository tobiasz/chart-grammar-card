// JavaScript from the dashboard: "= …" channels and formats, data `transform` / `filter`, list `fields`, pipeline
// accessors, header transforms, the tooltip title and the `definition` escape hatch are all compiled here, into
// functions with fixed parameters.
// The code runs in the browser of everyone who opens the dashboard (see README, "Security").

/** The number formatter expressions get as `fmt(v, decimals)`. */
export type NumberFormat = (value: unknown, precision?: unknown) => string;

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

/** Context of a data `transform`: the entity the value belongs to. */
export interface TransformRow {
  entity: string;
}

/** Data `transform`: a value `v` → the value drawn (null: a gap). */
export function compileValueTransform(text: unknown): (v: number, row: TransformRow) => unknown {
  return compileExpression<[v: number, row: TransformRow]>(text, ['v', 'row'], 'transform');
}

/** Data `filter`: false for rows to drop; `d` is the row, `v` its value. */
export function compileRowFilter(text: unknown): (d: unknown, v: unknown) => unknown {
  return compileExpression<[d: unknown, v: unknown]>(text, ['d', 'v'], 'filter');
}

/** A `fields:` expression of a list or forecast dataset: the item `d` → the field's value. */
export function compileFieldExpression(text: unknown): (d: unknown) => unknown {
  return compileExpression<[d: unknown]>(text, ['d'], 'fields');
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
 * and then `fmt`, the number formatter.
 */
export function compileChartExpression<Args extends unknown[]>(
  text: unknown,
  params: readonly string[],
): (...args: [...Args, NumberFormat]) => unknown {
  return compileExpression<[...Args, NumberFormat]>(text, [...params, 'fmt']);
}

/** A function body (the `definition` escape hatch) with `names` destructured from its one argument. */
export function compileFunctionBody<Api extends object>(body: unknown, names: readonly (keyof Api & string)[]): (api: Api) => unknown {
  return compile<[api: Api]>(['api'], `const {${names.join(', ')}} = api;\n${String(body)}`, 'definition');
}
