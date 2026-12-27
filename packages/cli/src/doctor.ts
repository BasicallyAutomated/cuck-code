/**
 * `<command> doctor`: what the CLI depends on, checked and reported one line each — Node, the folder, git, the
 * settings, the test command, colours, and (unless `--mock`) the server. Exits 1 when a check
 * fails (warnings do not fail).
 */
import { spawnSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CommonOptions } from './args.ts';
import { loadConfig } from './config.ts';
import { say } from './copy.ts';
import { EXIT, type ExitCode } from './exit.ts';
import { cliPaths } from './paths.ts';
import type { Painter } from './terminal/colors.ts';
import { vendorKeysOf } from './engine/vendor-keys.ts';
import { LOCAL_SERVER } from './local/index.ts';

export interface Check {
  readonly level: 'ok' | 'warn' | 'fail';
  readonly text: string;
}

const MIN_NODE = [24, 15] as const;

export function nodeCheck(version: string = process.versions.node): Check {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  const ok = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
  return ok
    ? { level: 'ok', text: say('doctor.checks.node', { version }) }
    : { level: 'fail', text: say('doctor.checks.nodeOld', { version }) };
}

function gitChecks(root: string): Check[] {
  const version = spawnSync('git', ['--version'], { encoding: 'utf8' });
  if (version.status !== 0) return [{ level: 'warn', text: say('doctor.checks.gitMissing') }];
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' });
  return [
    { level: 'ok', text: say('doctor.checks.git', { version: version.stdout.trim().replace(/^git version /, '') }) },
    inside.status === 0 && inside.stdout.trim() === 'true'
      ? { level: 'ok', text: say('doctor.checks.repository') }
      : { level: 'warn', text: say('doctor.checks.notRepository') },
  ];
}

export interface DoctorIo {
  readonly stdout: { write(text: string): unknown };
  readonly painter: Painter;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
}

/**
 * The folder's own test script (package.json `scripts.test`) as the command that runs it, or null. A folder with one
 * has a way to run its tests even with no test command set (doctor warned "No test command" there, overnight
 * 2026-11-19, while the agent ran `npm test` fine).
 */
export async function testScriptOf(root: string): Promise<string | null> {
  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  const scripts = (manifest as { readonly scripts?: unknown } | null)?.scripts;
  const test = typeof scripts === 'object' && scripts !== null ? (scripts as Record<string, unknown>)['test'] : null;
  if (typeof test !== 'string' || test.trim() === '') return null;
  const exists = async (file: string): Promise<boolean> =>
    (await stat(path.join(root, file)).catch(() => null)) !== null;
  if (await exists('pnpm-lock.yaml')) return 'pnpm test';
  if (await exists('yarn.lock')) return 'yarn test';
  return 'npm test';
}

export async function runDoctor(options: CommonOptions, io: DoctorIo): Promise<ExitCode> {
  const env = io.env ?? process.env;
  const root = path.resolve(io.cwd ?? process.cwd(), options.root ?? '.');
  const paths = cliPaths(env);
  const checks: Check[] = [nodeCheck()];
  const folder = await stat(root).catch(() => null);
  checks.push(
    folder?.isDirectory() === true
      ? { level: 'ok', text: say('doctor.checks.folder', { path: root }) }
      : { level: 'fail', text: say('doctor.checks.folderMissing', { path: root }) },
  );
  checks.push(...gitChecks(root));
  const config = await loadConfig(paths, root, env);
  const files = [config.files.user, config.files.project];
  checks.push({ level: 'ok', text: say('doctor.checks.config', { files: files.join(', ') }) });
  const script = config.settings.testCommand === null ? await testScriptOf(root) : null;
  checks.push(
    config.settings.testCommand !== null
      ? { level: 'ok', text: say('doctor.checks.testCommand', { line: config.settings.testCommand }) }
      : script !== null
        ? { level: 'ok', text: say('doctor.checks.testScript', { line: script }) }
        : { level: 'warn', text: say('doctor.checks.noTestCommand') },
  );
  checks.push({
    level: 'ok',
    text: say('doctor.checks.colors', {
      level: say(`doctor.colorLevels.${String(io.painter.level) as `${typeof io.painter.level}`}`),
    }),
  });
  const server = options.server ?? config.settings.server;
  if (!options.mock) {
    if (server === null) checks.push({ level: 'warn', text: say('doctor.checks.serverUnset') });
    else if (server === LOCAL_SERVER) {
      // Any one vendor's key is enough (the engine makes each an account of the app default pool): never only Anthropic.
      const vendors = vendorKeysOf(env);
      checks.push(
        vendors.length === 0
          ? { level: 'fail', text: say('doctor.checks.noVendorKey') }
          : { level: 'ok', text: say('doctor.checks.local', { vendors: vendors.join(', ') }) },
      );
    } else {
      checks.push({ level: 'ok', text: say('doctor.checks.server', { server }) });
      const started = Date.now();
      try {
        // Any HTTP answer means the server is there; the status endpoint is anonymous.
        await fetch(new URL('/v1/status', server), { signal: AbortSignal.timeout(5_000) });
        checks.push({ level: 'ok', text: say('doctor.checks.reachable', { ms: Date.now() - started }) });
      } catch (error) {
        checks.push({
          level: 'fail',
          text: say('doctor.checks.unreachable', { message: error instanceof Error ? error.message : String(error) }),
        });
      }
    }
  }
  const { painter } = io;
  io.stdout.write(`${painter.bold(say('doctor.title'))}\n`);
  for (const check of checks) {
    const mark =
      check.level === 'ok'
        ? painter.paint('success', painter.glyphs.done)
        : check.level === 'warn'
          ? painter.paint('warning', painter.glyphs.warn)
          : painter.paint('danger', painter.glyphs.failed);
    io.stdout.write(`${mark} ${check.text}\n`);
  }
  const failures = checks.filter((check) => check.level === 'fail').length;
  const warnings = checks.filter((check) => check.level === 'warn').length;
  io.stdout.write(`${painter.dim(say('doctor.summary', { failures, warnings }))}\n`);
  return failures > 0 ? EXIT.failed : EXIT.ok;
}
