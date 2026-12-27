/**
 * `cuck init` (A2.26): the headless subcommand over the same pipeline as the `/init` dialog.
 *
 *  - `--yes` writes exactly the files the dialog's `/init --no-run` then `/init apply` writes, with the same contents
 *    (the ids and times a run stamps aside), and an existing CLAUDE.md stays byte-identical;
 *  - NEGATIVE CONTROL: without `--yes` it proposes and writes nothing (the folder is unchanged), and a mutant that
 *    writes anyway is caught by the same check;
 *  - `.env` is never read (the secret never reaches the output); bad flags are usage errors (exit 2).
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROJECT_DIR } from '../src/brand.ts';
import { DEFAULT_SETTINGS } from '../src/config.ts';
import { DirectoryHost } from '../src/features/directories.ts';
import { createLocalHost, parseToolRules } from '../src/host.ts';
import { initMain, parseInitArgs } from '../src/init/command.ts';
import { EXIT } from '../src/exit.ts';
import type { Runtime } from '../src/runtime.ts';
import { runSlash } from '../src/tui/commands.ts';
import { testEnv } from './helpers.ts';

const SECRET = 'sk-live-init-test-0123456789abcdef';
const CLAUDE_MD = '# House rules\n\nNever touch the generated folder.\n';

async function project(root: string): Promise<void> {
  await mkdir(path.join(root, 'src', 'lib'), { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'demo', scripts: { test: 'node -e "process.exit(0)"' } }),
  );
  await writeFile(path.join(root, 'CLAUDE.md'), CLAUDE_MD);
  await writeFile(path.join(root, '.env'), `API_KEY=${SECRET}\n`);
  await writeFile(path.join(root, 'src', 'index.ts'), "export { add } from './lib/math.ts';\n");
  await writeFile(path.join(root, 'src', 'lib', 'math.ts'), 'export const add = (a: number, b: number) => a + b;\n');
}

/** Every file under `root` with its text, ids and times blanked (a run stamps them; the content is the proof). */
async function tree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const text = await readFile(file, 'utf8');
    out[path.relative(root, file)] = text
      .replaceAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
      .replaceAll(/\d{4}-\d{2}-\d{2}T[\d:.]+Z|\b1[67]\d{11}\b/g, '<time>');
  }
  return out;
}

function ioFor(env: Record<string, string | undefined>, cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: {
      env,
      cwd,
      stdout: { write: (text: string) => out.push(text) },
      stderr: { write: (text: string) => err.push(text) },
    },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

/** The dialog, as the CLI runs it: `/init --no-run`, then `/init apply`, on a real tool host. */
async function viaDialog(root: string, stateDir: string): Promise<void> {
  const options = {
    settings: DEFAULT_SETTINGS,
    mode: 'ask',
    allowBypass: false,
    rules: parseToolRules([], []),
    auditFile: null,
  } as const;
  const local = new DirectoryHost({
    primary: await createLocalHost({ ...options, root }),
    primaryRoot: root,
    open: (folder) => createLocalHost({ ...options, root: folder }),
  });
  const runtime = {
    local,
    projectRoot: root,
    root,
    paths: { stateDir },
    session: { record: { projectId: 'local' } },
    connection: { mock: true, server: 'mock' },
  } as unknown as Runtime;
  const ctx = {
    runtime,
    print: () => undefined,
    clear: () => undefined,
    showTranscript: () => undefined,
    refresh: () => undefined,
    exit: () => undefined,
    signal: new AbortController().signal,
  };
  try {
    await runSlash('/init --no-run', ctx);
    await runSlash('/init apply', ctx);
  } finally {
    await local.dispose();
  }
}

describe('cuck init (A2.26)', () => {
  it('parses its flags and refuses anything else', () => {
    expect(parseInitArgs([])).toEqual({ depth: 'standard', refresh: false, yes: false, folder: null, help: false });
    expect(parseInitArgs(['deep', '--refresh', '--yes', '--folder', 'x'])).toEqual({
      depth: 'deep',
      refresh: true,
      yes: true,
      folder: 'x',
      help: false,
    });
    expect(() => parseInitArgs(['--bogus'])).toThrow(/Unknown option/);
    expect(() => parseInitArgs(['--folder'])).toThrow(/needs a value/);
  });

  it('with --yes writes the same files as the /init dialog, and leaves CLAUDE.md byte-identical', async () => {
    const env = await testEnv();
    try {
      const dialog = path.join(env.dir, 'a', 'demo');
      const headless = path.join(env.dir, 'b', 'demo');
      for (const root of [dialog, headless]) {
        await mkdir(root, { recursive: true });
        await project(root);
      }
      await viaDialog(dialog, path.join(env.dir, 'state-dialog'));
      const run = ioFor(env.env, headless);
      expect(await initMain(['--yes'], run.io)).toBe(EXIT.ok);
      expect(run.out()).toContain('/init wrote');
      expect(run.out() + run.err()).not.toContain(SECRET);
      const a = await tree(dialog);
      const b = await tree(headless);
      expect(Object.keys(b).filter((file) => file.startsWith(PROJECT_DIR)).length).toBeGreaterThan(0);
      expect(b).toEqual(a);
      expect(await readFile(path.join(headless, 'CLAUDE.md'), 'utf8')).toBe(CLAUDE_MD);
    } finally {
      await env.dispose();
    }
  }, 120_000);

  it('without --yes proposes and writes nothing (a mutant that writes anyway is caught)', async () => {
    const env = await testEnv();
    try {
      const root = path.join(env.dir, 'demo');
      await mkdir(root);
      await project(root);
      const before = await tree(root);
      const run = ioFor(env.env, root);
      expect(await initMain([], run.io)).toBe(EXIT.ok);
      expect(run.out()).toContain('cuck init proposes');
      expect(run.out()).not.toContain('/init apply writes');
      expect(run.out()).toContain('init --yes');
      expect(await tree(root)).toEqual(before);
      // The mutant: --yes is implied. The check ("the folder is unchanged") must fail for it.
      const mutant = ioFor(env.env, root);
      await initMain(['--yes'], mutant.io);
      expect(await tree(root)).not.toEqual(before);
      const bad = ioFor(env.env, root);
      expect(await initMain(['--bogus'], bad.io)).toBe(EXIT.usage);
    } finally {
      await env.dispose();
    }
  }, 120_000);
});
