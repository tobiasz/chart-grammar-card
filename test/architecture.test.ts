// The dependency rule (docs/architecture.md): ui → adapters → application → domain, never back. The domain is
// pure: it imports only the domain, no packages, and uses no browser globals. The application imports only the
// domain and itself. Adapters never import the UI or the entry.
//
// Sources are scanned as text: comments and string contents are blanked first (import specifiers are read before
// that), which is enough for this code base (no regex literal here holds a quote or "//").

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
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
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(path);
    return e.name.endsWith('.ts') ? [path] : [];
  });
}

/** Imports of the files in `layer` that leave the allowed directories or files: "file: specifier". */
function violations(layer: string, allowed: readonly string[], allowPackages: boolean): string[] {
  const out: string[] = [];
  for (const file of sourceFiles(join(SRC, layer))) {
    for (const spec of specifiers(readFileSync(file, 'utf8'))) {
      const name = relative(SRC, file);
      if (!spec.startsWith('.')) {
        if (!allowPackages) out.push(`${name}: ${spec}`);
        continue;
      }
      const target = relative(SRC, resolve(dirname(file), spec));
      if (!allowed.some((path) => target === path || target.startsWith(`${path}/`))) out.push(`${name}: ${spec}`);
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

  it('the domain imports only the domain: no packages (TanStack, d3), adapters, application or UI', () => {
    assert.deepEqual(violations('domain', ['domain'], false), []);
  });

  it('the domain uses no browser globals', () => {
    const used = sourceFiles(join(SRC, 'domain')).flatMap((file) => browserGlobals(readFileSync(file, 'utf8')).map((g) => `${relative(SRC, file)}: ${g}`));
    assert.deepEqual(used, []);
  });

  it('the application imports only the domain and itself, no packages', () => {
    assert.deepEqual(violations('application', ['application', 'domain'], false), []);
  });

  it('adapters import neither the UI nor the entry', () => {
    assert.deepEqual(violations('adapters', ['adapters', 'application', 'domain', 'names.ts'], true), []);
  });
});
