/**
 * `cuck serve`'s password flags are START-UP settings (server/core/lan/controller.ts › the start-up password seeds,
 * never overwrites; the rules' own proof is tests/node/lan/startup-password.test.ts): `--password-stdin` and
 * `--no-password` go as `startup`, `--reset-password` with them, never as a Settings password change, and the lines it
 * prints say where the page's password came from.
 *
 * Negative control: before this change `--password-stdin` sent `{ password }`, which the first case refuses.
 */
import { describe, expect, it } from 'vitest';
import type { LanPatch, LanStatus } from '../../../server/core/lan/controller.ts';
import { parseServeArgs } from '../src/commands/serve/args.ts';
import type { Control } from '../src/commands/serve/control.ts';
import { applyLanFlags, lanLines } from '../src/commands/serve/lan.ts';

const STARTUP = 'from-the-env-file-1';

describe('cuck serve: the start-up flags', () => {
  const fakeControl = (current: Partial<LanStatus>) => {
    const sent: LanPatch[] = [];
    const control = {
      lan: () => Promise.resolve({ body: { interfaces: [], passwordSet: false, ...current } }),
      setLan: (patch: LanPatch) => {
        sent.push(patch);
        return Promise.resolve({ body: current });
      },
    } as unknown as Control;
    return { control, sent };
  };
  const flags = (argv: string[], password?: string) => ({ ...parseServeArgs(argv).flags, password });

  it('sends the password as start-up settings, with the reset when asked', async () => {
    const plain = fakeControl({ passwordSet: true });
    await applyLanFlags(plain.control, flags(['--lan', '--password-stdin'], STARTUP));
    expect(plain.sent).toEqual([{ enabled: true, startup: { password: STARTUP } }]);
    const reset = fakeControl({ passwordSet: true });
    await applyLanFlags(reset.control, flags(['--lan', '--password-stdin', '--reset-password'], STARTUP));
    expect(reset.sent).toEqual([{ enabled: true, startup: { password: STARTUP, reset: true } }]);
    const none = fakeControl({ passwordSet: true });
    await applyLanFlags(none.control, flags(['--lan', '--no-password']));
    expect(none.sent).toEqual([{ enabled: true, startup: { none: true } }]);
  });

  it('--reset-password needs what to reset to', () => {
    expect(() => parseServeArgs(['--lan', '--reset-password'])).toThrow(/--reset-password/);
    expect(() => parseServeArgs(['--no-lan', '--reset-password', '--no-password'])).toThrow();
  });

  it('says where the password came from', () => {
    const base = { enabled: true, running: false, problem: null, warnings: [] } as unknown as LanStatus;
    expect(lanLines({ ...base, passwordSource: 'app' }).join('\n')).toContain('set in the app');
    expect(lanLines({ ...base, passwordSource: 'startup' }).join('\n')).toContain('start-up one');
  });
});
