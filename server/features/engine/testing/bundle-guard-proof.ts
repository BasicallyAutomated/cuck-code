/**
 * Builds the A2b.17 proof (./guard-proof.ts) for the disposable target: three self-contained Node 24 ESM files in
 * `<outdir>` (the launcher, the engine child and the driver), so nothing but `node` is needed there.
 *
 *   node server/features/engine/testing/bundle-guard-proof.ts <outdir>
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '../../../..');
const out = path.resolve(process.argv[2] ?? path.join(REPO, 'node_modules/.tmp/guard-proof'));
mkdirSync(out, { recursive: true });
// esbuild is the CLI's build dependency (packages/cli/build.ts); resolved from there.
interface Esbuild {
  build(options: Record<string, unknown>): Promise<unknown>;
}
const esbuild = createRequire(path.join(REPO, 'packages/cli/package.json'))('esbuild') as Esbuild;

const entries: Record<string, string> = {
  launch: path.join(REPO, 'server/core/memory-guard/launch.ts'),
  'guard-child': path.join(REPO, 'server/features/engine/testing/guard-child.ts'),
  'guard-proof': path.join(REPO, 'server/features/engine/testing/guard-proof.ts'),
};
await esbuild.build({
  entryPoints: entries,
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  // CommonJS dependencies inside an ESM bundle call require(): give them one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
process.stdout.write(`built ${Object.keys(entries).join(', ')} into ${out}\n`);
