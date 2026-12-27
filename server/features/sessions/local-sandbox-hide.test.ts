/**
 * The command sandbox hides what is not the project's (2026-11-26, after a sandboxless agent opened the app's
 * own database): a folder named in `hide` reads as empty while the project inside it stays writable, the command
 * sees only its own processes, and the network is off unless the session's mode gives it. The argument tests run
 * everywhere; the namespace tests only where bubblewrap can make one (else they say so and pass nothing).
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sandboxArgs, sandboxTool } from './local-sandbox.ts';

const run = promisify(execFile);

describe('sandbox arguments', () => {
  let data: string;
  let project: string;
  beforeAll(async () => {
    // Outside /tmp: the sandbox has a private /tmp of its own, which would hide it with or without `hide`.
    data = await mkdtemp(path.join(process.cwd(), '.cc-sbx-data-'));
    project = path.join(data, 'projects', 'site');
    await mkdir(project, { recursive: true });
    await writeFile(path.join(data, 'app-secret.key'), 'SECRET-VALUE');
    await writeFile(path.join(project, 'index.html'), '<p>hi</p>');
  });
  afterAll(async () => {
    await rm(data, { recursive: true, force: true });
  });

  it('hides the app folder before binding the project back, in its own pid namespace', () => {
    const args = sandboxArgs(project, { hide: [data] });
    expect(args).toContain('--unshare-pid');
    expect(args).toContain('--unshare-net');
    const hidden = args.findIndex((arg, index) => arg === '--tmpfs' && args[index + 1] === data);
    const bound = args.findIndex((arg, index) => arg === '--bind' && args[index + 1] === project);
    expect(hidden).toBeGreaterThan(-1);
    expect(bound).toBeGreaterThan(hidden);
  });

  it('gives the network only when asked, and never hides inside the project or a missing path', () => {
    expect(sandboxArgs(project, { network: true })).not.toContain('--unshare-net');
    const args = sandboxArgs(project, { hide: [path.join(project, 'inner'), project, '/no/such/place'] });
    expect(args).not.toContain(project + '/inner');
    expect(args.filter((arg) => arg === project)).toHaveLength(2);
    expect(args).not.toContain('/no/such/place');
  });

  it('in bubblewrap: the hidden secret reads as missing, the project is writable, and no outside process shows', async () => {
    const tool = await sandboxTool();
    if (tool === null) {
      console.warn('bubblewrap cannot make a namespace here: the namespace checks did not run');
      return;
    }
    const inside = (command: string, hide: readonly string[]) =>
      run(tool, [...sandboxArgs(project, { hide }), '--chdir', project, '--', '/bin/sh', '-c', command]);
    const hiddenRead = await inside(`cat ${path.join(data, 'app-secret.key')} 2>&1 || echo HIDDEN`, [data]);
    expect(hiddenRead.stdout).toContain('HIDDEN');
    expect(hiddenRead.stdout).not.toContain('SECRET-VALUE');
    // The negative control: the same command, nothing hidden, reads it.
    expect((await inside(`cat ${path.join(data, 'app-secret.key')}`, [])).stdout).toContain('SECRET-VALUE');
    await inside('echo written > out.txt', [data]);
    expect(await readFile(path.join(project, 'out.txt'), 'utf8')).toBe('written\n');
    // Only the sandbox's own processes: bubblewrap's init, the shell and ls itself.
    const pids = (await inside('ls /proc | grep -c "^[0-9]"', [data])).stdout.trim();
    expect(Number(pids)).toBeLessThanOrEqual(4);
  });
});
