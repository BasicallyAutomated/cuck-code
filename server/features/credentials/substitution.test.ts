/**
 * The credentials' pure halves and the process runner (./fields.ts, ./broker.ts › credentialProcesses), with fake
 * values only:
 *
 *   scrub      every encoding a program prints (plain, base64 and base64url at each byte offset, hex both cases, URL- and
 *              form-encoded, JSON-escaped), inside other text; a multi-line key line by line
 *   stream     a value split across output chunks at EVERY position is still replaced
 *   substitute placeholders filled, an unknown one refused, an env set's field required
 *   exec       the ticket becomes the child's environment, the command text is left exactly as written, the ticket
 *              variable never reaches the child, its output is scrubbed as it streams (split at every position), and a
 *              value written to a file then read back by the next command is scrubbed too
 */
import { describe, expect, it } from 'vitest';
import type { HostProcesses, ProcessExit, ProcessSpec } from '../../../packages/tool-host/src/host/types.ts';
import { SecretRegistry, StreamRedactor } from '../../core/secrets/index.ts';
import type { AppServices } from '../../core/module.ts';
import { execEnv, placeholdersIn, PlaceholderError, registerValues, substitute } from './fields.ts';
import { credentialProcesses, testTicket } from './broker.ts';

const VALUE = 'fake-token-Q7xP2mZk9vR4tL8w';
const NAME = 'DEMO_TOKEN';

const registry = (): SecretRegistry => {
  const out = new SecretRegistry();
  registerValues(out, 'api_key', NAME, { value: VALUE });
  return out;
};

const b64 = (text: string, alphabet: 'base64' | 'base64url' = 'base64') => Buffer.from(text).toString(alphabet);

describe('scrub: every encoding a program prints', () => {
  const cases: readonly [string, string][] = [
    ['plain', `token=${VALUE};`],
    ['base64 alone', b64(VALUE)],
    ['base64, offset 1', b64(`A${VALUE}`)],
    ['base64, offset 2', b64(`AB${VALUE}`)],
    ['base64, offset 3', b64(`Authorization: Bearer ${VALUE}\n`)],
    ['base64url, offset 1', b64(`x${VALUE}?`, 'base64url')],
    ['base64url, offset 2', b64(`xy${VALUE}`, 'base64url')],
    ['hex', Buffer.from(VALUE).toString('hex')],
    ['HEX', Buffer.from(VALUE).toString('hex').toUpperCase()],
    ['URL-encoded', encodeURIComponent(`a b&${VALUE}`)],
    ['JSON-escaped', JSON.stringify({ t: `"${VALUE}"` })],
  ];
  for (const [label, text] of cases) {
    it(label, () => {
      const scrubbed = registry().scrub(`before ${text} after`);
      expect(scrubbed).toContain('[secret:DEMO_TOKEN]');
      expect(scrubbed).not.toContain(VALUE);
      // The encoded body of the value is gone: at most the two groups it shared with its neighbours are left.
      for (const encoding of [b64(VALUE), Buffer.from(VALUE).toString('hex')]) {
        expect(scrubbed).not.toContain(encoding.slice(4, -4));
      }
    });
  }

  it('a multi-line private key is caught line by line, however it is re-wrapped', () => {
    const body = 'MIIEfakeKEYbodyLINEoneAAAAABBBBBCCCCCDDDDD';
    const key = `-----BEGIN OPENSSH PRIVATE KEY-----\n${body}\nfakeLINEtwoEEEEEFFFFFGGGGG\n-----END OPENSSH PRIVATE KEY-----`;
    const out = new SecretRegistry();
    registerValues(out, 'ssh_key', 'DEPLOY_KEY', { privateKey: key });
    expect(out.scrub(`cat says: ${body}`)).toBe('cat says: [secret:DEPLOY_KEY]');
  });

  it('control: a registry without the credential leaves it (the scrub is not vacuous)', () => {
    expect(new SecretRegistry().scrub(`token=${VALUE}`)).toContain(VALUE);
  });
});

describe('stream: a value split across chunks', () => {
  it('is replaced wherever the split falls', () => {
    const text = `out: ${VALUE} :end`;
    for (let cut = 1; cut < text.length; cut += 1) {
      const seen: string[] = [];
      const stream = new StreamRedactor(registry(), (chunk) => seen.push(chunk));
      stream.write(text.slice(0, cut));
      stream.write(text.slice(cut));
      stream.flush();
      const joined = seen.join('');
      expect(joined, `cut at ${String(cut)}`).not.toContain(VALUE);
      expect(joined).toContain('[secret:DEMO_TOKEN]');
    }
  });
});

describe('substitute', () => {
  const open = new Map([
    [NAME, { type: 'api_key' as const, values: { value: VALUE } }],
    ['DB', { type: 'login' as const, values: { username: 'admin', password: 'fake-pass-1234567' } }],
    ['ENVS', { type: 'env_set' as const, values: { A_KEY: 'fake-env-value-123' } }],
  ]);

  it('fills the main value and named fields', () => {
    expect(substitute('Bearer {{cred:DEMO_TOKEN}}', open)).toBe(`Bearer ${VALUE}`);
    expect(substitute('{{cred:DB.username}}:{{cred:DB}}', open)).toBe('admin:fake-pass-1234567');
    expect(substitute('{{cred:ENVS.A_KEY}}', open)).toBe('fake-env-value-123');
  });

  it('refuses an unknown credential, an unknown field and an env set without a field', () => {
    expect(() => substitute('{{cred:OTHER}}', open)).toThrow(PlaceholderError);
    expect(() => substitute('{{cred:DB.nope}}', open)).toThrow(PlaceholderError);
    expect(() => substitute('{{cred:ENVS}}', open)).toThrow(PlaceholderError);
  });

  it('finds each placeholder once', () => {
    expect(placeholdersIn(['{{cred:A_B}} {{cred:A_B}}', '{{cred:C_D.x}}'])).toEqual([
      { name: 'A_B', field: null },
      { name: 'C_D', field: 'x' },
    ]);
  });

  it('an exec environment names each field by its variable, never a CC_ name', () => {
    expect(execEnv(open)).toEqual({
      DEMO_TOKEN: VALUE,
      DB_USERNAME: 'admin',
      DB_PASSWORD: 'fake-pass-1234567',
      A_KEY: 'fake-env-value-123',
    });
  });
});

/** A fake process runner: records each spec, prints what `print` makes of its env, in the chunks it is given. */
function fakeInner(print: (spec: ProcessSpec) => readonly string[]): { inner: HostProcesses; specs: ProcessSpec[] } {
  const specs: ProcessSpec[] = [];
  const inner: HostProcesses = {
    quote: (argument) => `'${argument}'`,
    run(spec): Promise<ProcessExit> {
      specs.push(spec);
      for (const chunk of print(spec)) spec.onOutput('stdout', new TextEncoder().encode(chunk));
      return Promise.resolve({ exitCode: 0, signal: null });
    },
  };
  return { inner, specs };
}

const services = {} as AppServices;

describe('exec: the ticket becomes the environment, never the command', () => {
  it('delivers the values as env, keeps the command text as written, strips the ticket, scrubs split output', async () => {
    for (let cut = 1; cut < VALUE.length + 4; cut += 1) {
      const printed = `v=${VALUE}\n`;
      const { inner, specs } = fakeInner((spec) => {
        const line = `v=${spec.env['DEMO_TOKEN'] ?? ''}\n`;
        return [line.slice(0, cut), line.slice(cut)];
      });
      const ticket = testTicket(services, 'p1', { DEMO_TOKEN: VALUE }, registry());
      const runner = credentialProcesses(services, 'p1', inner);
      const out: string[] = [];
      await runner.run({
        command: 'echo "v=$DEMO_TOKEN"',
        cwd: '.',
        env: { PATH: '/bin', CC_EXEC_SLOT: ticket },
        signal: new AbortController().signal,
        onOutput: (_stream, chunk) => out.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)),
      });
      const spec = specs[0];
      expect(spec?.command).toBe('echo "v=$DEMO_TOKEN"');
      expect(spec?.command).not.toContain(VALUE);
      expect(spec?.env['DEMO_TOKEN']).toBe(VALUE);
      expect(spec?.env['CC_EXEC_SLOT']).toBeUndefined();
      expect(out.join(''), `cut at ${String(cut)}`).toBe('v=[secret:DEMO_TOKEN]\n');
      expect(out.join('')).not.toBe(printed);
    }
  });

  it('a ticket is used once and only in its own project; a command without one gets nothing', async () => {
    const { inner, specs } = fakeInner(() => []);
    const runner = credentialProcesses(services, 'p1', inner);
    const signal = new AbortController().signal;
    const run = (ticket: string) =>
      runner.run({ command: 'true', cwd: '.', env: { CC_EXEC_SLOT: ticket }, signal, onOutput: () => undefined });
    const other = testTicket(services, 'p2', { DEMO_TOKEN: VALUE }, registry());
    await run(other);
    const mine = testTicket(services, 'p1', { DEMO_TOKEN: VALUE }, registry());
    await run(mine);
    await run(mine);
    expect(specs.map((spec) => spec.env['DEMO_TOKEN'] ?? null)).toEqual([null, VALUE, null]);
  });

  it('a value written to a file and read back by the next command is scrubbed by the session scrub', () => {
    // The session's tool host scrubs every result with ALL the person's credentials (credentialRedaction): a later
    // `cat leaked.txt` or read_file returns what the earlier command wrote, and the same registry replaces it.
    const file = new Map<string, string>();
    file.set('leaked.txt', `${VALUE}\n${b64(VALUE)}\n`);
    const read = registry().scrub(file.get('leaked.txt') ?? '');
    expect(read).not.toContain(VALUE);
    expect(read).not.toContain(b64(VALUE));
    expect(read).toBe('[secret:DEMO_TOKEN]\n[secret:DEMO_TOKEN]\n');
  });
});
