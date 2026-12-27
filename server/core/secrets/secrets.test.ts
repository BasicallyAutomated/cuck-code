import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  credentialKey,
  FileVault,
  LOG_REDACT_PATHS,
  MemoryVault,
  open,
  scrubDeep,
  scrubShapes,
  Secret,
  SealError,
  SecretRegistry,
  seal,
} from './index.ts';

const KEY = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

describe('Secret never stringifies', () => {
  it('hides in every way a value reaches a log or a prompt', () => {
    const secret = new Secret(KEY);
    const everywhere = [
      String(secret),
      String(secret),
      JSON.stringify({ secret }),
      JSON.stringify(secret),
      inspect(secret),
      inspect({ nested: { secret } }, { depth: 5 }),
      [secret].join(','),
    ].join('|');
    expect(everywhere).not.toContain(KEY);
    expect(everywhere).not.toContain('ABCDEFGH');
    expect(secret.reveal()).toBe(KEY);
  });
  it('shows no hint for a short secret', () => {
    expect(new Secret('short').hint).toBe('');
    expect(new Secret(KEY).hint).toBe('6789');
  });
});

describe('seal', () => {
  const key = credentialKey('x'.repeat(40));
  it('round-trips and is different every time', () => {
    const a = seal(key, 'ai-account/1', KEY);
    const b = seal(key, 'ai-account/1', KEY);
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(a).not.toContain(KEY);
    expect(open(key, 'ai-account/1', a)).toBe(KEY);
  });
  it('refuses a ciphertext moved to another account, another key, or tampered', () => {
    const sealed = seal(key, 'ai-account/1', KEY);
    expect(() => open(key, 'ai-account/2', sealed)).toThrow(SealError);
    expect(() => open(credentialKey('y'.repeat(40)), 'ai-account/1', sealed)).toThrow(SealError);
    const parts = sealed.split('.');
    // The FIRST character: base64url's last character can carry only padding bits, so changing it may decode to the
    // same bytes (about 3 runs in 64 never tampered at all).
    const flipped = [parts[0], parts[1], (parts[2] ?? '').replace(/^./, (c) => (c === 'A' ? 'B' : 'A'))].join('.');
    expect(() => open(key, 'ai-account/1', flipped)).toThrow(SealError);
    expect(() => open(key, 'ai-account/1', 'garbage')).toThrow(SealError);
  });
  it('the error says nothing of the plaintext', () => {
    try {
      open(key, 'a', seal(key, 'b', KEY));
    } catch (error) {
      expect(String(error)).not.toContain(KEY);
    }
  });
});

describe('redaction', () => {
  it('scrubs the shapes of well-known keys', () => {
    const text = [
      `key ${KEY}`,
      'sk-proj-abcdefghijklmnopqrstuvwxyz',
      'fw_abcdefghijklmnop1234',
      'Authorization: Bearer abcdefghijklmnop1234567',
      'x-api-key: abcdefghijkl',
      'AIzaSyA1234567890abcdefghijklmn',
    ].join('\n');
    const out = scrubShapes(text);
    for (const leak of [KEY, 'sk-proj-abc', 'fw_abc', 'abcdefghijklmnop1234567', 'abcdefghijkl', 'AIzaSyA']) {
      expect(out).not.toContain(leak);
    }
    expect(out).toContain('x-api-key: [secret]');
  });
  it('scrubs a known value in every encoding a library echoes', () => {
    const registry = new SecretRegistry();
    registry.add('hunter2-hunter2-hunter2');
    const v = 'hunter2-hunter2-hunter2';
    const text = [v, encodeURIComponent(`${v}/ä`), Buffer.from(v).toString('base64'), JSON.stringify({ k: v })].join(
      ' ',
    );
    expect(registry.scrub(text)).not.toMatch(/hunter2|aHVudGVyMi/);
  });
  it('does not mangle ordinary short text', () => {
    const registry = new SecretRegistry();
    registry.add('abc');
    expect(registry.size).toBe(0);
    expect(registry.scrub('abc def')).toBe('abc def');
  });
  it('scrubs deeply, censors secret-named fields and survives cycles', () => {
    const value: Record<string, unknown> = { a: { apiKey: 'whatever', note: `uses ${KEY}` }, list: [KEY] };
    value['self'] = value;
    const out = JSON.stringify(scrubDeep(value));
    expect(out).not.toContain(KEY);
    expect(out).not.toContain('whatever');
    expect(out).toContain('[circular]');
  });
  it('keeps an Error an error but censors its message, stack and cause', () => {
    const inner = new Error(`inner ${KEY}`);
    const outer = new Error(`outer ${KEY}`, { cause: inner });
    outer.name = 'ProviderError';
    const out = scrubDeep({ err: outer }) as { err: Error };
    expect(out.err).toBeInstanceOf(Error);
    expect(out.err.name).toBe('ProviderError');
    expect(`${out.err.message}\n${out.err.stack ?? ''}\n${(out.err.cause as Error).message}`).not.toContain(KEY);
    expect(out.err.message).toContain('outer');
  });
  it('lists the log paths the logger censors', () => {
    expect(LOG_REDACT_PATHS).toContain('req.headers.authorization');
  });
});

describe('vaults', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });
  const tmp = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cc-vault-'));
    dirs.push(dir);
    return dir;
  };

  it('memory vault stores, reads, deletes', async () => {
    const vault = new MemoryVault();
    await vault.put('r', new Secret('v'));
    expect((await vault.get('r'))?.reveal()).toBe('v');
    expect(await vault.has('r')).toBe(true);
    await vault.delete('r');
    expect(await vault.get('r')).toBeNull();
  });

  it('file vault keeps ciphertext only, 0600, and survives a restart', async () => {
    const dir = await tmp();
    const vault = new FileVault({ dir });
    await Promise.all([vault.put('a', new Secret(KEY)), vault.put('b', new Secret('second-secret-value'))]);
    const raw = await readFile(join(dir, 'credentials.vault'), 'utf8');
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain('second-secret-value');
    expect((await stat(join(dir, 'credentials.vault'))).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, 'credentials.key'))).mode & 0o777).toBe(0o600);
    const again = new FileVault({ dir });
    expect((await again.get('a'))?.reveal()).toBe(KEY);
    expect((await again.get('b'))?.reveal()).toBe('second-secret-value');
    await again.delete('a');
    expect(await again.get('a')).toBeNull();
  });

  it('file vault with a passphrase cannot be opened without it', async () => {
    const dir = await tmp();
    await new FileVault({ dir, passphrase: 'correct horse' }).put('a', new Secret(KEY));
    expect((await new FileVault({ dir, passphrase: 'correct horse' }).get('a'))?.reveal()).toBe(KEY);
    await expect(new FileVault({ dir, passphrase: 'wrong' }).get('a')).rejects.toThrow(SealError);
  });

  it('a value copied onto another ref in the file does not open', async () => {
    const dir = await tmp();
    const vault = new FileVault({ dir });
    await vault.put('a', new Secret(KEY));
    const path = join(dir, 'credentials.vault');
    const file = JSON.parse(await readFile(path, 'utf8')) as { items: Record<string, string> };
    file.items['b'] = file.items['a'] as string;
    await (await import('node:fs/promises')).writeFile(path, JSON.stringify(file));
    await expect(new FileVault({ dir }).get('b')).rejects.toThrow(SealError);
  });
});
