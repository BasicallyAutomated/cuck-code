/**
 * A served instance's start-up password (`cuck serve --password-stdin`, the container's SERVE_PASSWORD) only SEEDS
 * the LAN page's password (server/core/lan/controller.ts): stored when none is, a password set in the app wins at every
 * later start, and the start-up `reset` (`--reset-password`, SERVE_PASSWORD_RESET=1) replaces it. The status says
 * where the stored one came from. Each "start" here is a new controller over the same saved state, the way a container
 * restart reads `lan.json` again.
 *
 * The CLI half (the flags it sends) is packages/cli/test/serve-startup-password.test.ts.
 *
 * Negative control: the controller before this change set the hash from every start-up password, so the stored-wins
 * case failed (a password set in the app no longer verified after the restart).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLanController } from '../../../server/core/lan/controller.ts';
import { hashPassword, verifyPassword } from '../../../server/core/lan/password.ts';
import { fileStateStore, memoryStateStore, type LanStateStore } from '../../../server/core/lan/state.ts';

const APP_PASSWORD = 'set-in-the-app-1';
const STARTUP = 'from-the-env-file-1';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/** One start of the engine over `store` (no engine to serve: the password rules do not need one). */
const start = (store: LanStateStore) =>
  createLanController({ store, engineUrl: () => null, engineToken: 't'.repeat(32), appName: 'App', port: 0 });

const storedVerifies = async (store: LanStateStore, password: string): Promise<boolean> => {
  const hash = store.load().passwordHash;
  return hash !== null && (await verifyPassword(password, hash));
};

describe('the start-up password seeds, never overwrites', () => {
  it('seeds the password when none is stored, and says it came from the start-up settings', async () => {
    const store = memoryStateStore();
    const status = await start(store).apply({ enabled: true, startup: { password: STARTUP } });
    expect(status).toMatchObject({ enabled: true, passwordSet: true, passwordSource: 'startup', served: true });
    expect(await storedVerifies(store, STARTUP)).toBe(true);
  });

  it('keeps a password set in the app at the next start (stored wins)', async () => {
    const store = memoryStateStore();
    await start(store).apply({ enabled: true, startup: { password: STARTUP } });
    // Changed in Settings › Network on the running engine.
    expect((await start(store).apply({ password: APP_PASSWORD })).passwordSource).toBe('app');
    // The container restarts with the same SERVE_PASSWORD.
    const again = await start(store).apply({ enabled: true, startup: { password: STARTUP } });
    expect(again).toMatchObject({ passwordSet: true, passwordSource: 'app', served: true });
    expect(await storedVerifies(store, APP_PASSWORD)).toBe(true);
    expect(await storedVerifies(store, STARTUP)).toBe(false);
  });

  it('replaces the stored password with the start-up one on a reset', async () => {
    const store = memoryStateStore();
    await start(store).apply({ enabled: true, password: APP_PASSWORD });
    const reset = await start(store).apply({ enabled: true, startup: { password: STARTUP, reset: true } });
    expect(reset).toMatchObject({ passwordSet: true, passwordSource: 'startup' });
    expect(await storedVerifies(store, STARTUP)).toBe(true);
    expect(await storedVerifies(store, APP_PASSWORD)).toBe(false);
  });

  it('a --no-password start keeps a stored password; only a reset removes it', async () => {
    const store = memoryStateStore();
    await start(store).apply({ enabled: true, password: APP_PASSWORD });
    const kept = await start(store).apply({ enabled: true, startup: { none: true } });
    expect(kept).toMatchObject({ passwordSet: true, passwordSource: 'app' });
    expect(kept.warnings).not.toContain('no-password');
    expect(await storedVerifies(store, APP_PASSWORD)).toBe(true);
    const cleared = await start(store).apply({ enabled: true, startup: { none: true, reset: true } });
    expect(cleared).toMatchObject({ passwordSet: false, passwordSource: null });
    expect(cleared.warnings).toContain('no-password');
    // A fresh --no-password start still opens (the owner's rule: a warning, never a block).
    expect(await start(memoryStateStore()).apply({ enabled: true, startup: { none: true } })).toMatchObject({
      enabled: true,
      passwordSet: false,
    });
  });

  it('follows a changed start-up password when nobody set one in the app', async () => {
    const store = memoryStateStore();
    await start(store).apply({ enabled: true, startup: { password: STARTUP } });
    const changed = await start(store).apply({ enabled: true, startup: { password: 'a-new-env-password' } });
    expect(changed.passwordSource).toBe('startup');
    expect(await storedVerifies(store, 'a-new-env-password')).toBe(true);
  });

  it('labels the source: set here, from start-up, and a file written before the source was kept', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lan-startup-'));
    cleanups.push(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const file = join(dir, 'lan.json');
    // An older lan.json: a hash, no source. Read alone it is the app's.
    writeFileSync(file, JSON.stringify({ enabled: true, passwordHash: await hashPassword(STARTUP) }));
    expect(start(fileStateStore(file)).status()).toMatchObject({ passwordSource: 'app', served: false });
    // The start-up password matches it: it was the start-up one all along.
    expect((await start(fileStateStore(file)).apply({ startup: { password: STARTUP } })).passwordSource).toBe(
      'startup',
    );
    expect(fileStateStore(file).load().passwordSource).toBe('startup');
    // Skipping the password leaves no source.
    expect((await start(fileStateStore(file)).apply({ skipPassword: true })).passwordSource).toBeNull();
  });

  it('refuses a start-up password mixed with a Settings change, or a password and none together', async () => {
    const c = start(memoryStateStore());
    await expect(c.apply({ password: APP_PASSWORD, startup: { password: STARTUP } })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(c.apply({ startup: { password: STARTUP, none: true } })).rejects.toMatchObject({ code: 'conflict' });
    await expect(c.apply({ startup: { password: 'short' } })).rejects.toMatchObject({ code: 'password-length' });
  });
});
