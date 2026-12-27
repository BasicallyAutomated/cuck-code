/**
 * A failed probe of an SSH machine names its real cause (2026-12-07: list_machines said for Linux machines probed while the app was updating).
 */
import { describe, expect, it } from 'vitest';
import type { SshConnection } from './connection.ts';
import { probeOn } from './scan.ts';

const connectionThat = (run: () => Promise<unknown>): SshConnection => ({ run, sftp: run }) as unknown as SshConnection;

describe('probeOn names why a probe failed', () => {
  it('says timeout, not "no POSIX shell", when the command timed out', async () => {
    const result = await probeOn(
      connectionThat(() => Promise.reject(new Error('Timed out while waiting for handshake'))),
      '/root',
    );
    expect(result).toMatchObject({ ok: false, problem: 'timeout' });
  });

  it('says unreachable when the channel could not open or closed with no answer', async () => {
    const dropped = await probeOn(
      connectionThat(() => Promise.reject(new Error('Not connected'))),
      '/root',
    );
    expect(dropped.problem).toBe('unreachable');
    const silent = await probeOn(
      connectionThat(() => Promise.resolve({ stdout: '', stderr: '', code: null })),
      '/root',
    );
    expect(silent.problem).toBe('unreachable');
  });

  it('still says not_posix when the shell ran and failed', async () => {
    const result = await probeOn(
      connectionThat(() => Promise.resolve({ stdout: '', stderr: 'not found', code: 127 })),
      '/root',
    );
    expect(result.problem).toBe('not_posix');
  });
});
