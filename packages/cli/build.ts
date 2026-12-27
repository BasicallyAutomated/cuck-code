/**
 * `pnpm cli:build`: the CLI as ONE self-contained Node 24 ESM file, ready to install or publish —
 *
 *   packages/cli/dist/
 *     cli.js                   the bundle (esbuild: every dependency, the SDK, the tool host, the brand and copy
 *                              baked in; production React); `#!/usr/bin/env node`, executable
 *     package.json             publishable metadata: the brand's CLI names as `name` and `bin` (from ../package.json,
 *                              which `pnpm brand:sync` keeps in step), no dependencies
 *     THIRD_PARTY_NOTICES.md   every bundled package: name, version, licence, its licence text
 *     README.md                install and first steps
 *
 * The build fails when a bundled package's licence is not on the permissive list (MIT, ISC, BSD, Apache-2.0, …): the
 * owner must be able to sell what ships. Run it after a rebrand (the command's name is baked in).
 *
 *   node packages/cli/build.ts [--outdir <dir>]
 */
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import * as esbuild from 'esbuild';

const HERE = import.meta.dirname;
const REPO = path.resolve(HERE, '../..');

/** SPDX ids (and expressions of them) a sold product may bundle with a notice. */
export const PERMISSIVE = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'CC0-1.0',
  'Unlicense',
  'BlueOak-1.0.0',
  'Python-2.0',
]);

/** True when every alternative of an `(A OR B)` expression, or every part of `A AND B`, is fine. */
export function isPermissive(license: string): boolean {
  const expression = license.replaceAll(/[()]/g, ' ').trim();
  if (expression === '') return false;
  if (/\bOR\b/.test(expression)) return expression.split(/\bOR\b/).some((part) => isPermissive(part));
  return expression.split(/\bAND\b/).every((part) => PERMISSIVE.has(part.trim()));
}

interface BundledPackage {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly licenseText: string | null;
  readonly dir: string;
}

/** The package folder an input file belongs to (`…/node_modules/@scope/name/…`), or null for our own code. */
export function packageDirOf(input: string): string | null {
  const parts = input.split(/[\\/]/);
  const index = parts.lastIndexOf('node_modules');
  if (index === -1) return null;
  const scoped = parts[index + 1]?.startsWith('@') === true;
  return parts.slice(0, index + (scoped ? 3 : 2)).join('/');
}

async function describePackage(dir: string): Promise<BundledPackage> {
  const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: string | { type?: string };
  };
  const license = typeof manifest.license === 'string' ? manifest.license : (manifest.license?.type ?? 'UNKNOWN');
  const files = await readdir(dir).catch(() => [] as string[]);
  const licenseFile = files.find((file) => /^(licen[cs]e|copying)(\.(md|txt|markdown))?$/i.test(file));
  const licenseText = licenseFile === undefined ? null : (await readFile(path.join(dir, licenseFile), 'utf8')).trim();
  return { name: manifest.name, version: manifest.version, license, licenseText, dir };
}

export function noticesMarkdown(appName: string, packages: readonly BundledPackage[]): string {
  const sections = packages.map((entry) =>
    [
      `## ${entry.name} ${entry.version}`,
      '',
      `Licence: ${entry.license}`,
      '',
      entry.licenseText === null
        ? `(No licence file in the package; its manifest declares ${entry.license}.)`
        : '```text\n' + entry.licenseText + '\n```',
    ].join('\n'),
  );
  return [
    `# Third-party notices for the ${appName} CLI`,
    '',
    `The ${appName} command-line bundle (cli.js) includes the following packages. Each is used under its licence, reproduced below.`,
    '',
    ...sections.flatMap((section) => [section, '']),
  ].join('\n');
}

/** ink loads React DevTools only when `DEV=true`; the bundle never ships it. */
const noDevtools: esbuild.Plugin = {
  name: 'no-react-devtools',
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({ path: 'react-devtools-core', namespace: 'stub' }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default {};', loader: 'js' }));
  },
};

export interface BuildResult {
  readonly outdir: string;
  readonly bytes: number;
  readonly packages: readonly BundledPackage[];
}

export async function buildCli(outdir: string = path.join(HERE, 'dist')): Promise<BuildResult> {
  const manifest = JSON.parse(await readFile(path.join(HERE, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    description: string;
    license: string;
    engines: Record<string, string>;
    bin: Record<string, string>;
  };
  const command = Object.keys(manifest.bin)[0] ?? manifest.name;
  await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });
  const outfile = path.join(outdir, 'cli.js');
  const result = await esbuild.build({
    entryPoints: [path.join(HERE, 'src/cli.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    metafile: true,
    // The metafile's input paths are relative to this folder, which the notices resolve against (not the caller's
    // working directory: `pnpm --filter ./packages/cli test` runs from the package).
    absWorkingDir: REPO,
    logLevel: 'warning',
    define: { 'process.env.NODE_ENV': '"production"' },
    // CommonJS dependencies call require() for Node built-ins; an ES module has none of its own.
    banner: {
      js: "import { createRequire as __cliRequire } from 'node:module'; const require = __cliRequire(import.meta.url);",
    },
    plugins: [noDevtools],
  });
  await chmod(outfile, 0o755);

  const dirs = new Set<string>();
  for (const input of Object.keys(result.metafile.inputs)) {
    const dir = packageDirOf(input);
    if (dir !== null) dirs.add(path.resolve(REPO, dir));
  }
  const packages = (await Promise.all([...dirs].map(describePackage))).sort((a, b) => a.name.localeCompare(b.name));
  const refused = packages.filter((entry) => !isPermissive(entry.license));
  if (refused.length > 0) {
    throw new Error(
      `cli:build: not a permissive licence, so it cannot ship in the bundle: ${refused.map((entry) => `${entry.name}@${entry.version} (${entry.license})`).join(', ')}`,
    );
  }
  const brand = (await import('../../brand/brand.config.ts')).brand;
  await writeFile(path.join(outdir, 'THIRD_PARTY_NOTICES.md'), noticesMarkdown(brand.app.name, packages));
  const published = {
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    license: manifest.license,
    type: 'module',
    engines: manifest.engines,
    bin: { [command]: 'cli.js' },
    files: ['cli.js', 'THIRD_PARTY_NOTICES.md', 'README.md'],
    homepage: brand.app.homepage,
  };
  await writeFile(path.join(outdir, 'package.json'), `${JSON.stringify(published, null, 2)}\n`);
  await writeFile(
    path.join(outdir, 'README.md'),
    [
      `# ${command}`,
      '',
      `${brand.app.name} in your terminal: a coding agent that works on the folder you run it in. Needs Node ${manifest.engines['node'] ?? '24'}.`,
      '',
      '```sh',
      `npm install -g ${manifest.name}`,
      `${command} --mock          # try it without a server`,
      `${command} login           # sign in`,
      `${command}                 # start in a project folder`,
      `${command} -p "…"          # one prompt, headless`,
      `${command} --help`,
      '```',
      '',
      'Third-party licences: THIRD_PARTY_NOTICES.md.',
      '',
    ].join('\n'),
  );
  const bytes = result.metafile.outputs[path.relative(process.cwd(), outfile)]?.bytes ?? 0;
  return { outdir, bytes, packages };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { outdir: { type: 'string' } } });
  const built = await buildCli(values.outdir === undefined ? undefined : path.resolve(values.outdir));
  process.stdout.write(
    `cli:build: ${path.relative(process.cwd(), path.join(built.outdir, 'cli.js'))} (${String(Math.round(built.bytes / 1024))} KiB, ${String(built.packages.length)} bundled packages, notices written)\n`,
  );
}
