// Declaration emit keeps `.ts` in relative specifiers (the JavaScript emit rewrites them with
// rewriteRelativeImportExtensions), which a consumer without allowImportingTsExtensions rejects.
// Run from a package folder after tsc: rewrites them to `.js` in dist/**/*.d.ts.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])(\.{1,2}\/[^'"]*?)\.ts\2/g;

/** @param {string} dir */
function walk(dir) {
  let changed = 0;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) changed += walk(path);
    else if (name.endsWith('.d.ts')) {
      const before = readFileSync(path, 'utf8');
      const after = before.replace(
        SPECIFIER,
        (/** @type {string} */ _m, /** @type {string} */ lead, /** @type {string} */ q, /** @type {string} */ spec) =>
          `${lead}${q}${spec}.js${q}`,
      );
      if (after !== before) {
        writeFileSync(path, after);
        changed += 1;
      }
    }
  }
  return changed;
}

console.log(`fix-dts-extensions: ${String(walk('dist'))} declaration files rewritten`);
