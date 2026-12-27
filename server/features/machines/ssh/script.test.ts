/**
 * The SSH machines' command wrapper (./script.ts), run by the local POSIX shell exactly as a machine's would run it
 * (`$SHELL -c RUN_COMMAND`): values arrive escaped and are never parsed, the login environment is cut to the base
 * names, the command runs in its folder with its stdin, its group is reported first, and a kill to that group ends
 * the whole tree. Negative controls: an unescaped value WOULD have been parsed (the escaping is what stops it), and a
 * kill to the wrapper's own pid alone leaves the background child running.
 */
import { spawn, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { header, HEADER_END, killScript, PgidReader, RUN, RUN_COMMAND } from './script.ts';

const POSIX = process.platform !== 'win32';

async function run(input: {
  readonly command: string;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly login?: Readonly<Record<string, string>>;
}): Promise<{ stdout: string; stderr: string; code: number | null; pgid: number | null }> {
  const child = spawn('/bin/sh', ['-c', RUN_COMMAND], {
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: '/tmp', ...input.login },
  });
  const reader = new PgidReader();
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (stderr += Buffer.from(reader.push(chunk)).toString('utf8')));
  child.stdin.write(header({ command: input.command, cwd: input.cwd ?? '/tmp', env: input.env ?? {} }));
  child.stdin.end(input.stdin ?? '');
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  return { stdout, stderr: stderr + Buffer.from(reader.end()).toString('utf8'), code, pgid: reader.pgid };
}

describe.skipIf(!POSIX)('the SSH command wrapper', () => {
  it('delivers every value byte for byte, never parsed by the shell', async () => {
    const tricky = `a'b"c $(touch /tmp/cc-never) \`id\` \\x %s\n\nend\n`;
    const result = await run({ command: 'printf %s "$V"', env: { V: tricky } });
    expect(result.stdout).toBe(tricky);
    expect(result.code).toBe(0);
    expect(spawnSync('test', ['-e', '/tmp/cc-never']).status).not.toBe(0);
  });

  it('negative control: the same value written as a plain assignment WOULD be expanded', () => {
    const shell = spawnSync('/bin/sh', ['-c', 'eval "V=\\"$1\\""; printf %s "$V"', 'x', '$(echo expanded)'], {
      encoding: 'utf8',
    });
    expect(shell.stdout).toBe('expanded');
  });

  it('cuts the login environment to the base names and adds the call’s own', async () => {
    const result = await run({
      command: 'printf "%s|%s|%s|%s" "${SSH_CONNECTION-unset}" "${LEAKY-unset}" "${COLOR-unset}" "$HOME"',
      env: { COLOR: 'blue' },
      login: { SSH_CONNECTION: '1.2.3.4 5 6.7.8.9 22', LEAKY: 'x', SSH_AUTH_SOCK: '/tmp/agent' },
    });
    expect(result.stdout).toBe('unset|unset|blue|/tmp');
  });

  it('runs in its folder with its stdin, reports its group first, and answers its exit code', async () => {
    const result = await run({ command: 'pwd; cat; echo oops >&2; exit 7', cwd: '/', stdin: 'piped' });
    expect(result.stdout).toBe('/\npiped');
    expect(result.stderr).toBe('oops\n');
    expect(result.code).toBe(7);
    expect(result.pgid).toBeGreaterThan(1);
  });

  it('refuses a folder that is not there', async () => {
    const result = await run({ command: 'echo never', cwd: '/nonexistent-cc-folder' });
    expect(result.code).toBe(97);
    expect(result.stdout).toBe('');
  });

  it('a kill to the group ends the whole tree (a background child included)', async () => {
    const marker = `cc-tree-${String(process.pid)}-${String(Date.now())}`;
    const child = spawn('/bin/sh', ['-c', RUN_COMMAND]);
    const reader = new PgidReader();
    child.stderr.on('data', (chunk: Buffer) => reader.push(chunk));
    child.stdin.end(header({ command: `sh -c 'sleep 30; : ${marker}' & sleep 30`, cwd: '/tmp', env: {} }));
    await expect.poll(() => reader.pgid, { timeout: 5_000 }).not.toBeNull();
    await expect.poll(() => spawnSync('pgrep', ['-f', marker]).status, { timeout: 5_000 }).toBe(0);
    const script = killScript(reader.pgid ?? 0, 'KILL');
    expect(script).not.toBeNull();
    spawnSync('/bin/sh', ['-c', script ?? 'false']);
    await expect.poll(() => spawnSync('pgrep', ['-f', marker]).status, { timeout: 5_000 }).toBe(1);
  });

  it('negative control: killing only the wrapper leaves the job’s tree running', async () => {
    const marker = `cc-orphan-${String(process.pid)}-${String(Date.now())}`;
    const child = spawn('/bin/sh', ['-c', RUN_COMMAND]);
    const reader = new PgidReader();
    child.stderr.on('data', (chunk: Buffer) => reader.push(chunk));
    child.stdin.end(header({ command: `sh -c 'sleep 30; : ${marker}'`, cwd: '/tmp', env: {} }));
    await expect.poll(() => spawnSync('pgrep', ['-f', marker]).status, { timeout: 5_000 }).toBe(0);
    child.kill('SIGKILL');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(spawnSync('pgrep', ['-f', marker]).status).toBe(0);
    spawnSync('/bin/sh', ['-c', killScript(reader.pgid ?? 0, 'KILL') ?? 'false']);
    await expect.poll(() => spawnSync('pgrep', ['-f', marker]).status, { timeout: 5_000 }).toBe(1);
  });
});

describe('the wrapper’s pieces', () => {
  it('is one line with no quote inside its own, so a login shell that is not POSIX runs it too (csh, the router)', () => {
    expect(RUN_COMMAND).not.toContain('\n');
    const inner = /^exec \/bin\/sh -c '(.*)'$/.exec(RUN_COMMAND)?.[1] ?? '';
    expect(inner).not.toBe('');
    expect(inner).not.toContain("'");
  });

  it('a header names only shell-safe variables and ends with the end line', () => {
    const text = header({ command: 'ls', cwd: '/w', env: { GOOD: '1', 'BAD-NAME': '2', __cc_cmd: 'x', NUL: 'a\0b' } });
    expect(text).toContain('export GOOD=');
    expect(text).not.toContain('BAD-NAME');
    expect(text).not.toContain('export __cc_cmd');
    expect(text).not.toContain('export NUL=');
    expect(text.trimEnd().endsWith(HEADER_END)).toBe(true);
    // No value travels as itself: only escapes.
    expect(header({ command: 'secret-command-text', cwd: '/w', env: { K: 'hunter2' } })).not.toMatch(
      /hunter2|secret-command/,
    );
  });

  it('a kill names a group, never pid 0, 1 or a non-number', () => {
    expect(killScript(4242, 'TERM')).toBe('kill -TERM -4242 2>/dev/null; true');
    expect(killScript(1, 'KILL')).toBeNull();
    expect(killScript(0, 'KILL')).toBeNull();
    expect(killScript(Number.NaN, 'KILL')).toBeNull();
  });

  it('works under dash (Debian and Ubuntu /bin/sh): its own group by setsid, and no `kill --`', () => {
    // dash turns `set -m` off with no tty (the job stays in the wrapper's group, and its warning came before the PGID
    // line) and its kill refuses `--`; both were measured on a Debian 13 sshd, where a cancel then killed nothing.
    expect(RUN).toContain('command -v setsid');
    expect(RUN).not.toMatch(/kill -[A-Z]+ --/);
    expect(killScript(4242, 'KILL')).not.toContain('--');
  });

  it('the PGID line is split off however the bytes arrive, and anything else passes through', () => {
    const reader = new PgidReader();
    expect(reader.push(Buffer.from('__CC_PG'))).toHaveLength(0);
    expect(Buffer.from(reader.push(Buffer.from('ID__ 812\nhello'))).toString()).toBe('hello');
    expect(reader.pgid).toBe(812);
    const other = new PgidReader();
    expect(Buffer.from(other.push(Buffer.from('cc-ssh: the folder is not there\n'))).toString()).toBe(
      'cc-ssh: the folder is not there\n',
    );
    expect(other.pgid).toBeNull();
  });
});
