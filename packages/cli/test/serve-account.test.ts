/**
 * `cuck serve` once the LAN page signs in by the admin account (accounts plan, phase 1c): its status line says so,
 * and names the way back for a forgotten password (`--reset-password --password-stdin`, which resets the account's).
 */
import { describe, expect, it } from 'vitest';
import type { LanStatus } from '../../../server/core/lan/controller.ts';
import { lanLines } from '../src/commands/serve/lan.ts';

describe('cuck serve: by account', () => {
  it('says the page signs in with the admin account, and how to reset its password', () => {
    const base = { enabled: true, running: false, problem: null, warnings: [] } as unknown as LanStatus;
    const said = lanLines({ ...base, passwordSource: 'account' }).join('\n');
    expect(said).toContain('admin account');
    expect(said).toContain('--reset-password --password-stdin');
  });
});
