/** One conformance run: the groups in order, then the report (./report.ts formats it). */
import { ENDPOINT_IDS } from '../../src/api/contract/index.ts';
import {
  authChecks,
  connect,
  contract,
  Discovery,
  envelopeAudit,
  errors,
  pagination,
  realtime,
  streams,
  uploads,
  writes,
} from './checks.ts';
import { Kit, type CheckResult, type KitOptions, type Status } from './kit.ts';

export interface ConformanceReport {
  readonly kit: 'backend-conformance';
  readonly version: 1;
  readonly baseUrl: string;
  readonly writes: boolean;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly summary: { readonly pass: number; readonly fail: number; readonly skip: number };
  readonly coverage: {
    readonly endpoints: number;
    readonly exercised: number;
    /** Each contract endpoint: `pass`/`fail` once a check reached it, `skip` when none did. */
    readonly byEndpoint: Readonly<Record<string, Status>>;
  };
  readonly results: readonly CheckResult[];
}

export async function runConformance(options: KitOptions): Promise<ConformanceReport> {
  const started = Date.now();
  const kit = new Kit(options);
  const discovery = new Discovery(options.fixtures);
  try {
    const reachable = await connect(kit);
    if (reachable) {
      if (kit.wants('contract')) {
        await contract(kit, discovery);
        await writes(kit, discovery);
      }
      if (kit.wants('pagination')) {
        if (!kit.wants('contract')) await contract(kit, discovery);
        await pagination(kit, discovery);
      }
      if (kit.wants('errors')) await errors(kit, discovery);
      if (kit.wants('streams')) await streams(kit);
      if (kit.wants('uploads')) await uploads(kit);
      if (kit.wants('realtime')) await realtime(kit);
      if (kit.wants('auth')) {
        await authChecks(kit);
      }
      await envelopeAudit(kit);
    }
  } finally {
    kit.backend.dispose();
  }
  const results = kit.results.filter((result) => kit.wants(result.group) || result.group === 'connect');
  const summary = {
    pass: results.filter((result) => result.status === 'pass').length,
    fail: results.filter((result) => result.status === 'fail').length,
    skip: results.filter((result) => result.status === 'skip').length,
  };
  const byEndpoint: Record<string, Status> = {};
  for (const id of ENDPOINT_IDS) if (kit.inAreas(id)) byEndpoint[id] = kit.touched.get(id) ?? 'skip';
  return {
    kit: 'backend-conformance',
    version: 1,
    baseUrl: options.baseUrl,
    writes: options.writes,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    ok: summary.fail === 0,
    summary,
    coverage: {
      endpoints: Object.keys(byEndpoint).length,
      exercised: Object.values(byEndpoint).filter((status) => status !== 'skip').length,
      byEndpoint,
    },
    results,
  };
}
