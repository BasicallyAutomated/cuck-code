/**
 * L.15's proof: the release defaults are local only (scripts/verify-release-defaults.ts). The real tree passes; each
 * mutant, one default put back the way it was before the strip (or a way it could drift), is reported by name — the
 * negative control that the check can fail. Plus the two owner rules the defaults leave open: direct control and a
 * LAN page with no password are allowed (a warning, never a block).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createLanController } from '../server/core/lan/controller.ts';
import { LAN_OFF, fileStateStore, memoryStateStore } from '../server/core/lan/state.ts';
import { releaseDefaultFacts, releaseDefaultProblems, type ReleaseDefaultFacts } from './verify-release-defaults.ts';

const scratch = mkdtempSync(path.join(tmpdir(), 'release-defaults-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('release defaults (L.15)', () => {
  it('the real tree is local only', async () => {
    const facts = await releaseDefaultFacts();
    expect(releaseDefaultProblems(facts)).toEqual([]);
    expect(facts).toMatchObject({
      code: { enabled: true, localMode: true },
      brandGenLocalMode: true,
      bundlesEngine: true,
      desktopApiMode: 'http',
      cliServer: 'local',
      engine: { host: '127.0.0.1', sandbox: 'on' },
      directChoice: { kind: 'direct', reason: 'off' },
      lan: { enabled: false, passwordHash: null },
    });
  });

  it('negative control: every pre-strip default is reported by name', async () => {
    const real = await releaseDefaultFacts();
    const mutants: readonly [string, Partial<ReleaseDefaultFacts>, RegExp][] = [
      ['localModeOff', { code: { enabled: true, localMode: false } }, /localMode is not on/],
      ['brandGenStale', { brandGenWanted: false }, /stale: run pnpm brand:sync/],
      ['brandGenOff', { brandGenLocalMode: false, brandGenWanted: false }, /does not turn local mode on/],
      ['noEngineInBundle', { bundlesEngine: false }, /would not bundle the engine/],
      ['desktopOnMock', { desktopApiMode: 'mock' }, /does not talk to its own engine/],
      ['cliNoServer', { cliServer: null }, /plain cuck does not run local/],
      ['cliHub', { cliServer: 'https://hub.example.com' }, /plain cuck does not run local/],
      ['engineOnEveryAddress', { engine: { host: '0.0.0.0', sandbox: 'on' } }, /listens on 0\.0\.0\.0/],
      ['sandboxOff', { engine: { host: '127.0.0.1', sandbox: 'off' } }, /sandboxed commands are not on/],
      ['noDirect', { directChoice: { kind: 'sandboxed', tool: '/usr/bin/bwrap' } }, /direct control/],
      ['lanOn', { lan: { ...real.lan, enabled: true } }, /LAN page is on/],
    ];
    for (const [name, patch, expected] of mutants) {
      const problems = releaseDefaultProblems({ ...real, ...patch });
      expect(problems, name).toHaveLength(1);
      expect(problems[0], name).toMatch(expected);
    }
  });

  it('the LAN page: off with nothing saved; on with no password carries the warning, it is not refused', () => {
    expect(fileStateStore(path.join(scratch, 'missing', 'lan.json')).load().enabled).toBe(false);
    const options = { engineUrl: () => null, engineToken: 't'.repeat(32), appName: 'App', port: 0 };
    expect(createLanController({ ...options, store: memoryStateStore() }).status()).toMatchObject({
      enabled: false,
      warnings: [],
    });
    // Turning it on with `skipPassword` (the page itself: server/features/lan/verify-lan-page.test.ts) saves this.
    const open = createLanController({ ...options, store: memoryStateStore({ ...LAN_OFF, enabled: true }) }).status();
    expect(open).toMatchObject({ enabled: true, passwordSet: false });
    expect(open.warnings).toContain('no-password');
  });
});
