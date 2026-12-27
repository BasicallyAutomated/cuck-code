/** Keys held in memory (A2.2): a key opened once keeps serving while the hub's vault is unreachable; never stored. */
import { describe, expect, it } from 'vitest';
import { MemoryVault, Secret, type CredentialVault } from '../../core/secrets/index.ts';
import { heldKeys } from './keys.ts';

function flaky(inner: CredentialVault): CredentialVault & { down: boolean } {
  const vault = {
    down: false,
    put: (ref: string, secret: Secret) => inner.put(ref, secret),
    get: (ref: string) => (vault.down ? Promise.reject(new Error('the hub is unreachable')) : inner.get(ref)),
    delete: (ref: string) => inner.delete(ref),
    has: (ref: string) => (vault.down ? Promise.reject(new Error('the hub is unreachable')) : inner.has(ref)),
  };
  return vault;
}

describe('heldKeys (A2.2)', () => {
  it('serves a key it opened while the hub is down; cannot invent one it never opened; never stores', async () => {
    const hub = new MemoryVault();
    await hub.put('a', new Secret('sk-a'));
    await hub.put('b', new Secret('sk-b'));
    const source = flaky(hub);
    const keys = heldKeys(source);
    expect((await keys.get('a'))?.reveal()).toBe('sk-a');
    source.down = true;
    expect((await keys.get('a'))?.reveal()).toBe('sk-a');
    await expect(keys.get('b')).rejects.toThrow('unreachable');
    await expect(keys.put('c', new Secret('x'))).rejects.toThrow('never stores');
    expect(keys.held()).toEqual(['a']);
    source.down = false;
    await hub.delete('a');
    expect(await keys.get('a')).toBeNull();
    expect(keys.held()).toEqual([]);
  });

  it('negative control: without it, the same outage fails the call', async () => {
    const hub = new MemoryVault();
    await hub.put('a', new Secret('sk-a'));
    const source = flaky(hub);
    expect((await source.get('a'))?.reveal()).toBe('sk-a');
    source.down = true;
    await expect(source.get('a')).rejects.toThrow('unreachable');
  });
});
