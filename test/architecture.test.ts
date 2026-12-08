// The dependency rules (docs/architecture.md). Packages: `core` (datasets, the pipeline, Home Assistant, formatting,
// the header) imports only itself; a card (`chart`) imports only itself and `core`, never another card. Layers, in
// every package: ui → adapters → application → domain, never back. The domain is pure: it imports only the domain,
// no packages, and uses no browser globals. The application imports only the domain and itself. Adapters never
// import the UI or the entry. A layer of a card may use the same layer and the ones below it in `core`.
//
// Sources are scanned as text: comments and string contents are blanked first (import specifiers are read before
// that), which is enough for this code base (no regex literal here holds a quote or "//").

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const BROWSER_GLOBALS = ['document', 'window', 'customElements', 'HTMLElement', 'globalThis'];

/** `code` with comments removed; with `blankStrings`, string and template contents blanked too. */
function strip(code: string, blankStrings: boolean): string {
  let out = '';
  for (let i = 0; i < code.length;) {
    const c = code[i] ?? '';
    const next = code[i + 1];
    if (c === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end < 0 ? code.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== c) j += code[j] === '\\' ? 2 : 1;
      out += blankStrings ? `${c}${c}` : code.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Module specifiers of static imports and re-exports (type-only ones too) and of dynamic imports. */
function specifiers(code: string): string[] {
  const text = strip(code, false);
  const found = [
    ...text.matchAll(/\b(?:import|export)\s[^;]*?\sfrom\s*['"]([^'"]+)['"]/g),
    ...text.matchAll(/\bimport\s*['"]([^'"]+)['"]/g),
    ...text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
  ];
  return found.map((m) => m[1] ?? '');
}

/** Browser globals the code uses (as identifiers, not as properties). */
function browserGlobals(code: string): string[] {
  const text = strip(code, true);
  return BROWSER_GLOBALS.filter((name) => new RegExp(`(?<![.\\w$])${name}(?![\\w$])`).test(text));
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return []; // a package without this layer
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return e.name.endsWith('.ts') ? [path] : [];
  });
}

const PACKAGES = readdirSync(SRC, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const CORE = 'core';

/** The packages `pkg` may import: itself, and `core` for a card. */
const reachable = (pkg: string): string[] => (pkg === CORE ? [CORE] : [pkg, CORE]);

/** Relative imports of the files under `dir` (relative to SRC), with their targets relative to SRC. */
function imports(dir: string): { name: string; spec: string; target: string | null }[] {
  return sourceFiles(join(SRC, dir)).flatMap((file) => specifiers(readFileSync(file, 'utf8')).map((spec) => ({
    name: relative(SRC, file),
    spec,
    target: spec.startsWith('.') ? relative(SRC, resolve(dirname(file), spec)) : null,
  })));
}

/**
 * Imports of the files in `layer` of every package that leave the allowed layers (of the package and of the ones it
 * may import) or files of the package: "file: specifier".
 */
function violations(layer: string, allowed: readonly string[], allowPackages: boolean, files: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const pkg of PACKAGES) {
    const paths = [...reachable(pkg).flatMap((p) => allowed.map((l) => `${p}/${l}`)), ...files.map((f) => `${pkg}/${f}`)];
    for (const { name, spec, target } of imports(`${pkg}/${layer}`)) {
      if (target === null) {
        if (!allowPackages) out.push(`${name}: ${spec}`);
      } else if (!paths.some((path) => target === path || target.startsWith(`${path}/`))) {
        out.push(`${name}: ${spec}`);
      }
    }
  }
  return out;
}

describe('architecture', () => {
  it('the scanner sees imports and browser globals, not comments or strings', () => {
    const code = [
      "import { a } from '../adapters/x.ts';",
      "import type { B } from '@tanstack/charts';",
      "export { c } from './c.ts';",
      "import 'd3-shape';",
      "const later = await import('../ui/card.ts');",
      "// import { no } from 'comment';",
      "const text = 'window and document';",
      'const el = document.createElement("div"); const w = options.window;',
    ].join('\n');
    assert.deepEqual(specifiers(code).sort(), ['../adapters/x.ts', '../ui/card.ts', './c.ts', '@tanstack/charts', 'd3-shape']);
    assert.deepEqual(browserGlobals(code), ['document']);
  });

  it('core imports only core; a card imports only itself and core', () => {
    assert.ok(PACKAGES.includes(CORE) && PACKAGES.includes('chart'), PACKAGES.join(', '));
    const out = PACKAGES.flatMap((pkg) => imports(pkg)
      .filter(({ target }) => target !== null && !reachable(pkg).some((p) => target.startsWith(`${p}/`)))
      .map(({ name, spec }) => `${name}: ${spec}`));
    assert.deepEqual(out, []);
  });

  it('the domain imports only the domain: no packages (TanStack, d3), adapters, application or UI', () => {
    assert.deepEqual(violations('domain', ['domain'], false), []);
  });

  it('the domain uses no browser globals', () => {
    const used = PACKAGES.flatMap((pkg) => sourceFiles(join(SRC, pkg, 'domain')))
      .flatMap((file) => browserGlobals(readFileSync(file, 'utf8')).map((g) => `${relative(SRC, file)}: ${g}`));
    assert.deepEqual(used, []);
  });

  it('the application imports only the domain and itself, no packages', () => {
    assert.deepEqual(violations('application', ['application', 'domain'], false), []);
  });

  it('adapters import neither the UI nor the entry', () => {
    assert.deepEqual(violations('adapters', ['adapters', 'application', 'domain'], true, ['names.ts']), []);
  });
});
