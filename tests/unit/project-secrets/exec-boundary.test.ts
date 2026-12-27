/**
 * Secrets by reference (A3.14), the parts that need no database: the exec boundary's argv and env (run for real
 * through this machine's /bin/sh and env, the same shape the sandbox runs), output redaction with named markers,
 * the terminal's stream redaction across chunk boundaries, and the runner's `env` field.
 */
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parseRequest } from '../../../runner/src/vocabulary.ts';
import {
  HELD_SECRETS,
  scrubDeep,
  Secret,
  SecretRegistry,
  secretMarker,
  StreamRedactor,
} from '../../../server/core/secrets/index.ts';
import type { SecretEnvSource } from '../../../server/features/project-secrets/env.ts';
import { atExecBoundary, redactingStream } from '../../../server/features/project-secrets/exec-boundary.ts';

const PLANTED = 'planted-value-7f3a9c "quoted" $HOME `tick` \\ end';

function source(values: Record<string, string>, calls: string[] = []): SecretEnvSource {
  const map = new Map(Object.entries(values).map(([name, value]) => [name, new Secret(value)]));
  return {
    names: () => Promise.resolve([...map.keys()]),
    resolve: () => {
      calls.push('resolve');
      return Promise.resolve(map);
    },
    redactor: () => {
      calls.push('redactor');
      const registry = new SecretRegistry();
      for (const [name, value] of map) registry.add(value.reveal(), secretMarker(name));
      return Promise.resolve(registry);
    },
  };
}

/** The sandbox's command shape: `env -i <scrubbed vars> /bin/sh -c <command>`. */
const sandboxArgv = (command: string) => [
  '/usr/bin/env',
  '-i',
  'PATH=/usr/bin:/bin',
  'HOME=/work',
  '/bin/sh',
  '-c',
  command,
];

function run(argv: readonly string[], env: Readonly<Record<string, string>>) {
  const [file, ...args] = argv;
  return spawnSync(file ?? '', args, { env: { PATH: '/usr/bin:/bin', ...env }, encoding: 'utf8' });
}

describe('the exec boundary', () => {
  it('delivers each value by name through env -i, and the argv names variables only', async () => {
    const calls: string[] = [];
    const prepared = await atExecBoundary(
      source({ API_TOKEN: PLANTED, DATABASE_URL: 'postgres://user:pw@db/app' }, calls),
      sandboxArgv('printf "%s|%s|%s" "$API_TOKEN" "$DATABASE_URL" "$HOME"'),
    );
    expect(calls).toEqual(['resolve']);
    expect(prepared.count).toBe(2);
    expect(prepared.argv.join('\n')).not.toContain('planted-value');
    expect(prepared.argv.join('\n')).not.toContain('postgres://');
    const result = run(prepared.argv, prepared.env);
    expect(result.status, result.stderr).toBe(0);
    // The command received the values (and the sandbox's own HOME), exactly.
    expect(result.stdout).toBe(`${PLANTED}|postgres://user:pw@db/app|/work`);
    // What comes back is scrubbed, naming the variable.
    expect(prepared.redact(result.stdout)).toBe('[secret:API_TOKEN]|[secret:DATABASE_URL]|/work');
  });

  it('keeps the slot token and the names list out of the command, and the sandbox variables win', async () => {
    const prepared = await atExecBoundary(source({ HOME: 'not-the-home-12345' }), sandboxArgv('env'));
    const result = run(prepared.argv, prepared.env);
    expect(result.stdout).toContain('HOME=/work');
    expect(result.stdout).not.toContain('CC_SECRET_');
  });

  it('redacts every common encoding a command might print', async () => {
    const value = 'tok_9b8c7d6e5f4a3b2c1d';
    const prepared = await atExecBoundary(source({ TOKEN: value }), sandboxArgv('true'));
    const encodings = [
      value,
      encodeURIComponent(value),
      Buffer.from(value).toString('base64'),
      Buffer.from(value).toString('base64url'),
    ];
    for (const encoded of encodings) expect(prepared.redact(`x ${encoded} y`)).toBe('x [secret:TOKEN] y');
  });

  it('passes the argv through untouched with no source or no secrets', async () => {
    const argv = sandboxArgv('echo hi');
    expect(await atExecBoundary(undefined, argv)).toMatchObject({ argv, env: {}, count: 0 });
    expect(await atExecBoundary(source({}), argv)).toMatchObject({ argv, env: {}, count: 0 });
  });

  it('refuses a command that is not run under env -i rather than run it without its secrets', async () => {
    await expect(atExecBoundary(source({ A_TOKEN: PLANTED }), ['/bin/sh', '-c', 'true'])).rejects.toThrow(/env -i/);
  });

  it('never delivers a CC_ name or a name the shell could misread', async () => {
    const prepared = await atExecBoundary(
      source({ CC_STDIN: 'injected-value-1', 'BAD;NAME': 'injected-value-2', GOOD: 'good-value-123' }),
      sandboxArgv('env'),
    );
    expect(Object.keys(prepared.env).sort()).toEqual(['CC_SECRET_NAMES', 'CC_SECRET_SLOT', 'GOOD']);
  });
});

describe('the terminal stream', () => {
  it('redacts a value split across chunks, naming it', async () => {
    const out: string[] = [];
    const stream = await redactingStream(source({ API_TOKEN: 'abcdefghijklmnop' }), (text) => out.push(text));
    for (const chunk of ['echo abcdef', 'ghij', 'klmnop done\n']) stream.write(chunk);
    stream.flush();
    expect(out.join('')).toBe('echo [secret:API_TOKEN] done\n');
  });

  it('is a plain pass-through without secrets', async () => {
    const out: string[] = [];
    const stream = await redactingStream(undefined, (text) => out.push(text));
    stream.write('hello');
    expect(out).toEqual(['hello']);
  });

  it('StreamRedactor uses the registry marker', () => {
    const registry = new SecretRegistry();
    registry.add('zzzzzzzzzz-secret', secretMarker('Z'));
    const out: string[] = [];
    const stream = new StreamRedactor(registry, (text) => out.push(text), 10);
    stream.write('a zzzzzzzzzz-secret b');
    stream.flush();
    expect(out.join('')).toBe('a [secret:Z] b');
  });
});

describe('the held-secrets registry (the server log)', () => {
  it('scrubDeep without a registry censors a held value', () => {
    HELD_SECRETS.add('held-value-for-the-log-1234', secretMarker('LOG_TOKEN'));
    expect(scrubDeep({ msg: 'boom held-value-for-the-log-1234' })).toEqual({ msg: 'boom [secret:LOG_TOKEN]' });
  });
});

describe('the runner request env field', () => {
  const base = { op: 'exec', args: { sandboxId: 'a'.repeat(64), argv: ['/bin/true'] } };

  it('carries names to values as NAME=value pairs, outside the argv', () => {
    const request = parseRequest({ ...base, args: { ...base.args, env: { API_TOKEN: PLANTED } } });
    expect(request).toMatchObject({ op: 'exec', argv: ['/bin/true'], env: [`API_TOKEN=${PLANTED}`] });
  });

  it('is empty when absent, and refuses a bad name or a non-string value', () => {
    expect(parseRequest(base)).not.toHaveProperty('env');
    expect(() => parseRequest({ ...base, args: { ...base.args, env: { 'A B': 'x' } } })).toThrow();
    expect(() => parseRequest({ ...base, args: { ...base.args, env: { A: 1 } } })).toThrow();
    expect(() => parseRequest({ ...base, args: { ...base.args, env: ['A=1'] } })).toThrow();
  });
});
