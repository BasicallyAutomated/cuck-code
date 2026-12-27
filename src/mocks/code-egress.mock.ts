/** Mock data of a code project's network (A4b.3; src/api/contract/code-egress.ts). */
import type { CodeEgressRequest, CodeProjectEgress } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';

const at = (minutesAgo: number) => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

const line = (
  n: number,
  minutesAgo: number,
  fields: Pick<CodeEgressRequest, 'method' | 'host' | 'port' | 'decision' | 'reason'> & Partial<CodeEgressRequest>,
): CodeEgressRequest => ({
  id: `egress-${String(n)}`,
  route: null,
  status: fields.decision === 'allowed' ? 200 : 403,
  bytesUp: fields.decision === 'allowed' ? 1_840 : 0,
  bytesDown: fields.decision === 'allowed' ? 412_300 : 0,
  canary: null,
  startedAt: at(minutesAgo),
  durationMs: fields.decision === 'allowed' ? 1_250 : 4,
  ...fields,
});

/**
 * Newest first: the agent's browser loading a page's font (a page-asset host, GET) and a refused POST to one, an npm
 * install, a refused telemetry call, a blocked host and a private address.
 */
export const SAMPLE_EGRESS: CodeProjectEgress = {
  network: 'registries',
  canChange: true,
  enforcement: 'sandbox',
  dropped: 0,
  items: [
    line(8, 1, { method: 'GET', host: 'fonts.gstatic.com', port: 443, decision: 'allowed', reason: 'allowed' }),
    line(7, 1, { method: 'POST', host: 'unpkg.com', port: 443, decision: 'refused', reason: 'get_only' }),
    line(6, 2, { method: 'CONNECT', host: 'registry.npmjs.org', port: 443, decision: 'allowed', reason: 'allowed' }),
    line(5, 2, {
      method: 'CONNECT',
      host: 'registry.npmjs.org',
      port: 443,
      decision: 'allowed',
      reason: 'allowed',
      bytesDown: 9_120,
    }),
    line(4, 5, {
      method: 'CONNECT',
      host: 'telemetry.example.net',
      port: 443,
      decision: 'refused',
      reason: 'not_allowed',
    }),
    line(3, 9, {
      method: 'GET',
      host: 'deb.debian.org',
      port: 80,
      decision: 'allowed',
      reason: 'allowed',
      bytesDown: 2_048_000,
    }),
    line(2, 14, { method: 'CONNECT', host: 'tracker.example.com', port: 443, decision: 'refused', reason: 'blocked' }),
    line(1, 20, {
      method: 'CONNECT',
      host: 'metadata.example.internal',
      port: 80,
      decision: 'refused',
      reason: 'private_address',
    }),
  ],
};

export const NO_EGRESS: CodeProjectEgress = {
  network: 'off',
  canChange: true,
  enforcement: 'sandbox',
  dropped: 0,
  items: [],
};
