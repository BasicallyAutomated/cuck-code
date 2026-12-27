/**
 * A2b.17: the launcher's sizes and the argv that puts the engine in a capped scope with no swap (the real scope is
 * made in the destructive proof on the disposable target: ../../features/engine/testing/guard-proof.ts).
 */
import { describe, expect, it } from 'vitest';
import { cappedArgv, parseBytes } from './index.ts';
import { GUARD_COPY, groupText, holdText } from './copy.ts';

describe('the engine launcher', () => {
  it('reads sizes', () => {
    expect(parseBytes('4G')).toBe(4 * 1024 ** 3);
    expect(parseBytes('1.5g')).toBe(Math.floor(1.5 * 1024 ** 3));
    expect(parseBytes('512MiB')).toBe(512 * 1024 ** 2);
    expect(parseBytes('1024')).toBe(1024);
    expect(parseBytes('lots')).toBeNull();
    expect(parseBytes('0')).toBeNull();
  });

  it('a user scope with MemoryMax and MemorySwapMax=0; root uses the system manager', () => {
    const user = cappedArgv({
      memoryBytes: 2 * 1024 ** 3,
      root: false,
      unit: 'cuck-engine-1.scope',
      command: ['node', 'main.ts'],
    });
    expect(user).toEqual([
      'systemd-run',
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '--unit=cuck-engine-1.scope',
      '-p',
      `MemoryMax=${String(2 * 1024 ** 3)}`,
      '-p',
      'MemorySwapMax=0',
      '--',
      'node',
      'main.ts',
    ]);
    expect(cappedArgv({ memoryBytes: 1, root: true, unit: 'u', command: ['x'] })).not.toContain('--user');
  });

  it('says why an agent waits and what an uncapped engine risks, in en, es and pt', () => {
    const reason = {
      kind: 'engine_memory',
      usedBytes: 1.2 * 1024 ** 3,
      capBytes: 1.5 * 1024 ** 3,
      agentBytes: 0.3 * 1024 ** 3,
    } as const;
    expect(holdText(reason)).toBe('the engine is using 1.2 of its 1.5 GB; the next agent needs about 0.3 GB');
    for (const locale of ['en', 'es', 'pt'] as const) {
      expect(holdText(reason, locale)).toMatch(/1\.2.*1\.5/);
      expect(groupText('not_capped', locale).length).toBeGreaterThan(20);
      expect(Object.keys(GUARD_COPY[locale].hold).sort()).toEqual(Object.keys(GUARD_COPY.en.hold).sort());
    }
  });
});
