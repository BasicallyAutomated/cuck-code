/**
 * Local mode's import from the command line (A2d.1): `cuck --server local import <folder>` over the real state folder:
 * the project and the import's row land in `local.db`, the copy lands under the state folder's `projects/`, and a
 * secret planted in the source is moved into the vault, never printed and never written to a file or a record. Without
 * `--server local` it refuses (a hub imports through its Import screen).
 */
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { localDbOf } from '../src/local/index.ts';
import { main } from '../src/main.ts';
import { captureIo, testEnv, type TestEnv } from './helpers.ts';

const TOKEN = ['gh', 'p_', 'Ab3', 'y'.repeat(30), 'Q8z1'].join('');
const ENV_VALUE = ['planted', 'cli', 'value', '71ce'].join('-');

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.dispose();
  env = null;
}, 60_000);

async function legacy(dir: string): Promise<string> {
  const source = path.join(dir, 'legacy-app');
  const files: Record<string, string> = {
    'package.json': `${JSON.stringify({ name: 'legacy-app', scripts: { test: 'vitest run' } })}\n`,
    'src/index.ts': `export const token = '${TOKEN}';\n`,
    '.env': `DB_PASSWORD=${ENV_VALUE}\n`,
    'node_modules/x/index.js': 'x;\n',
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(source, file)), { recursive: true });
    await writeFile(path.join(source, file), text);
  }
  await symlink('src/index.ts', path.join(source, 'link.ts'));
  return source;
}

async function everyFile(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}

describe('cuck import (local mode)', () => {
  it('imports a folder into local.db; a planted secret is moved to the vault and reaches no file, record or output', async () => {
    env = await testEnv();
    const source = await legacy(env.dir);
    const io = captureIo(env.env, env.dir);
    const code = await main(['import', source, '--server', 'local', '--json'], io);
    expect(code, io.stderrText()).toBe(0);
    const printed = JSON.parse(io.stdoutText()) as { projectId: string; dir: string; import: { phase: string } };
    expect(printed.import.phase).toBe('done');

    const state = path.join(env.dir, 'state');
    const db = new DatabaseSync(localDbOf(state));
    try {
      expect(db.prepare('select name from local_projects').all()).toEqual([{ name: 'legacy-app' }]);
      const saved = db.prepare('select phase, history, files_done, ignored from local_imports').all();
      expect(saved).toEqual([{ phase: 'done', history: 'imported', files_done: 3, ignored: 1 }]);
    } finally {
      db.close();
    }
    // The copy is the project's folder, with the marker and without the .env or the link.
    expect(printed.dir).toBe(path.join(state, 'projects', printed.projectId));
    expect(await readFile(path.join(printed.dir, 'src/index.ts'), 'utf8')).toContain('[secret:');
    await expect(stat(path.join(printed.dir, '.env'))).rejects.toThrow();
    await expect(stat(path.join(printed.dir, 'link.ts'))).rejects.toThrow();
    expect(execFileSync('git', ['-C', printed.dir, 'log', '--format=%s'], { encoding: 'utf8' }).trim()).toBe(
      'chore(import): Imported',
    );
    // No value anywhere the CLI wrote: the state folder (db, wal, copy, vault), or on its output.
    const written = (await everyFile(state)).filter((file) => !file.includes(`${path.sep}.git${path.sep}`));
    expect(written.some((file) => file.includes(`${path.sep}vault${path.sep}`))).toBe(true);
    for (const file of written) {
      const bytes = await readFile(file);
      for (const value of [TOKEN, ENV_VALUE]) expect(bytes.includes(Buffer.from(value)), file).toBe(false);
    }
    for (const text of [io.stdoutText(), io.stderrText()]) {
      for (const value of [TOKEN, ENV_VALUE]) expect(text).not.toContain(value);
    }
  });

  it('prints a summary (names and counts only) and refuses outside local mode and a missing folder', async () => {
    env = await testEnv();
    const source = await legacy(env.dir);
    const ok = captureIo(env.env, env.dir);
    expect(await main(['import', source, '--server', 'local', '--name', 'Legacy'], ok)).toBe(0);
    expect(ok.stdoutText()).toContain('Imported "Legacy" as a local project (3 files, 1 left out');
    expect(ok.stdoutText()).toContain('secret value(s) were moved into the local vault');
    const hub = captureIo(env.env, env.dir);
    expect(await main(['import', source, '--server', 'https://hub.example.com'], hub)).toBe(2);
    expect(hub.stderrText()).toContain('--server local');
    const missing = captureIo(env.env, env.dir);
    expect(await main(['import', path.join(env.dir, 'nope'), '--server', 'local'], missing)).toBe(1);
    expect(missing.stderrText()).toContain('That folder does not exist');
  });
});
