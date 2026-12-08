// Builds dist/<card>.js: one ES module with the third-party license notices appended (MIT/ISC require them,
// and HACS installs only this file). `node build.mjs --dev` writes an unminified dist/<card>-dev.js under the
// element name from CARD_TAG (default <card>-dev), so it can be loaded next to the installed card.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { CARD_TAG, VERSION } from './src/chart/names.ts';

const dev = process.argv.includes('--dev');
const tag = dev ? process.env.CARD_TAG || `${CARD_TAG}-dev` : null;
const outfile = dev ? `dist/${CARD_TAG}-dev.js` : `dist/${CARD_TAG}.js`;

const result = await esbuild.build({
  entryPoints: ['src/chart/index.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: !dev,
  legalComments: 'none',
  metafile: true,
  write: false,
  outfile,
  define: tag ? { CARD_TAG_OVERRIDE: JSON.stringify(tag) } : {},
});

// Packages with code in the bundle. A path belongs to the package after its LAST node_modules/ (code under
// a/node_modules/b/ is b's, e.g. the d3-shape copy nested in @tanstack/charts), and only inputs esbuild kept bytes
// of count: a module that is imported but tree-shaken away needs no notice.
const NM = 'node_modules/';
const bytesByDir = new Map(); // package directory, relative to the cwd → bytes in the output
for (const [input, { bytesInOutput }] of Object.entries(result.metafile.outputs[outfile].inputs)) {
  const i = input.lastIndexOf(NM);
  if (i < 0 || !bytesInOutput) continue;
  const dir = input.slice(0, i + NM.length) + /^(?:@[^/]+\/)?[^/]+/.exec(input.slice(i + NM.length))[0];
  bytesByDir.set(dir, (bytesByDir.get(dir) || 0) + bytesInOutput);
}
const packages = [...bytesByDir]
  .map(([dir, bytes]) => ({ dir, bytes, pkg: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) }))
  .sort((a, b) => a.pkg.name.localeCompare(b.pkg.name) || a.pkg.version.localeCompare(b.pkg.version));
const kB = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
// One package bundled from two directories: pin our dependency to the version the other user of it wants
// (package.json), so npm installs it once.
for (const [name, copies] of Map.groupBy(packages, ({ pkg }) => pkg.name)) {
  if (copies.length > 1) {
    console.warn(`warning: ${name} is bundled ${copies.length} times: ${copies.map((c) => `${c.pkg.version} (${c.dir}, ${kB(c.bytes)})`).join(', ')}`);
  }
}
const notices = [...new Map(packages.map((p) => [`${p.pkg.name}@${p.pkg.version}`, p])).values()].map(({ dir, pkg }) => {
  const file = readdirSync(dir).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `License: ${pkg.license}`;
  return `${pkg.name}@${pkg.version} (${pkg.license})\n\n${text}`;
});
const license = readFileSync('LICENSE', 'utf8').trim();
const header = `/*! ${CARD_TAG} ${VERSION} | ${license.split('\n')[0]} | see the end of this file for bundled licenses */\n`;
const footer = `\n/*! Bundled third-party code:\n\n${notices.join('\n\n---\n\n').replaceAll('*/', '* /')}\n*/\n`;

const code = result.outputFiles[0].text;
writeFileSync(outfile, header + code + footer);
const list = packages.map(({ pkg, bytes }) => `${pkg.name}@${pkg.version} ${kB(bytes)}`).join(', ');
console.log(`${outfile}  ${kB(code.length)} + licenses (${list})`);
