/**
 * `pnpm cli:link`: puts the built CLI on this machine's PATH under the brand's command name, for local use while
 * developing (`pnpm cli:build` first; a rebuild needs no re-link). It writes a tiny launcher — no global npm
 * prefix, no sudo:
 *
 *   Linux, macOS: ~/.local/bin/<command>          (#!/bin/sh … exec node …/dist/cli.js "$@")
 *   Windows:      %LOCALAPPDATA%\Microsoft\WindowsApps\<command>.cmd   (on PATH by default)
 *
 *   node packages/cli/link.ts [--bin-dir <dir>] [--remove]
 *
 * To install it like a user would instead: `npm install -g packages/cli/dist` (or publish dist/ and
 * `npm install -g <name>`).
 */
import { access, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const HERE = import.meta.dirname;

export function defaultBinDir(platform = process.platform, env = process.env, home = os.homedir()): string {
  if (platform === 'win32') {
    return path.join(env['LOCALAPPDATA'] ?? path.join(home, 'AppData', 'Local'), 'Microsoft', 'WindowsApps');
  }
  return path.join(home, '.local', 'bin');
}

/** The launcher's file name and content for `bundle` (an absolute path to dist/cli.js). */
export function launcher(
  command: string,
  bundle: string,
  platform = process.platform,
): { name: string; content: string } {
  if (platform === 'win32') return { name: `${command}.cmd`, content: `@echo off\r\nnode "${bundle}" %*\r\n` };
  const quoted = `'${bundle.replaceAll("'", "'\\''")}'`;
  return { name: command, content: `#!/bin/sh\nexec node ${quoted} "$@"\n` };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { 'bin-dir': { type: 'string' }, remove: { type: 'boolean', default: false } },
  });
  const manifest = JSON.parse(await readFile(path.join(HERE, 'package.json'), 'utf8')) as {
    bin: Record<string, string>;
  };
  const command = Object.keys(manifest.bin)[0];
  if (command === undefined) throw new Error('cli:link: packages/cli/package.json has no bin (run pnpm brand:sync)');
  const binDir = path.resolve(values['bin-dir'] ?? defaultBinDir());
  const bundle = path.join(HERE, 'dist', 'cli.js');
  const { name, content } = launcher(command, bundle);
  const target = path.join(binDir, name);
  if (values.remove) {
    await rm(target, { force: true });
    process.stdout.write(`cli:link: removed ${target}\n`);
    return;
  }
  await access(bundle).catch(() => {
    throw new Error('cli:link: no build yet — run pnpm cli:build first');
  });
  await mkdir(binDir, { recursive: true });
  await writeFile(target, content);
  await chmod(target, 0o755);
  const onPath = (process.env['PATH'] ?? '').split(path.delimiter).some((dir) => path.resolve(dir) === binDir);
  process.stdout.write(`cli:link: ${target} → ${bundle}\n`);
  process.stdout.write(
    onPath
      ? `cli:link: run \`${command} --help\`\n`
      : `cli:link: ${binDir} is not on your PATH; add it, then run \`${command} --help\`\n`,
  );
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
