/**
 * The sandbox egress module's pure parts (A4b.3): the runner link's `egress` frame is checked strictly (anything
 * malformed closes the link, so a runner cannot write a path, a header or an unknown reason into the log), and a
 * project's network setting becomes the runner's policy (`off` is no policy at all, so the sandbox has no network).
 */
import { describe, expect, it } from 'vitest';
import type { EgressLogEntry } from '../../../runner/src/egress/log.ts';
import { parsePolicy } from '../../../runner/src/egress/policy.ts';
import { REGISTRY_HOSTS } from '../../../runner/src/egress/registries.ts';
import { parseEgressFrame } from '../sandboxes/egress-frame.ts';
import { egressPolicyFor } from './policy.ts';

const entry: EgressLogEntry = {
  requestId: 'r-1',
  sandboxId: 'abc123',
  projectId: '0b6a3c1e-6a43-4a5e-9c55-2a3c1c7b9f10',
  method: 'CONNECT',
  host: 'registry.npmjs.org',
  port: 443,
  route: null,
  decision: 'allowed',
  reason: 'allowed',
  status: 200,
  bytesUp: 512,
  bytesDown: 20_000,
  canary: null,
  startedAt: '2026-11-15T20:00:00.000Z',
  durationMs: 42,
};

describe('the egress frame', () => {
  it('accepts a batch and the dropped count', () => {
    expect(parseEgressFrame({ egress: [entry], dropped: 3 })).toEqual({ entries: [entry], dropped: 3 });
    expect(parseEgressFrame({ egress: [] })).toEqual({ entries: [], dropped: 0 });
  });

  it('refuses an unknown reason, a canary value, a bad port, a missing field and an oversized batch', () => {
    const bad: readonly unknown[] = [
      { ...entry, reason: 'because' },
      { ...entry, canary: 'cc-canary-value' },
      { ...entry, port: 70_000 },
      { ...entry, decision: 'maybe' },
      { ...entry, startedAt: 'yesterday' },
      { ...entry, host: 'x'.repeat(300) },
      { ...entry, bytesDown: -1 },
      (({ host: _host, ...rest }) => rest)(entry),
    ];
    for (const item of bad) expect(parseEgressFrame({ egress: [item] }), JSON.stringify(item)).toBeNull();
    expect(parseEgressFrame({ egress: Array.from({ length: 501 }, () => entry) })).toBeNull();
    expect(parseEgressFrame({ egress: [entry], dropped: -1 })).toBeNull();
    expect(parseEgressFrame({ egress: 'all of it' })).toBeNull();
  });
});

describe('a project network as the runner policy', () => {
  const settings = { networkAllow: ['api.example.com'], networkBlock: ['evil.example.com'] };

  it('off is no policy (NetworkMode none)', () => {
    expect(egressPolicyFor({ network: 'off', ...settings })).toBeUndefined();
  });

  it('registries asks the runner for its own registry list, plus the project’s hosts; the block list goes along', () => {
    const policy = parsePolicy(egressPolicyFor({ network: 'registries', ...settings }));
    expect(policy.allow).toEqual([...REGISTRY_HOSTS, 'api.example.com']);
    expect(policy.block).toEqual(['evil.example.com']);
    expect(policy.routes).toEqual([]);
  });

  it('custom is only the project’s own hosts; canaries are carried', () => {
    const policy = parsePolicy(egressPolicyFor({ network: 'custom', ...settings }, ['cc-canary-0123456789abcdef']));
    expect(policy.allow).toEqual(['api.example.com']);
    expect(policy.canaries).toEqual(['cc-canary-0123456789abcdef']);
  });
});
