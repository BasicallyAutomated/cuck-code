/**
 * The health gate: a deployment counts as up only when it answers properly, never when "the container is up".
 *
 *   version  GET the URL, read a JSON field, and it must equal the version being deployed
 *   page     GET the URL: 200 and the body contains a marker (a sign-in page that renders)
 *   read     GET or POST the URL: 2xx and the body contains a marker (a real read through the API)
 *
 * Any check may name `tlsPin`: its HTTPS answer then counts only from that exact certificate (tls-pin.ts).
 */
import { pinnedRequest } from './tls-pin.ts';
import type { HealthCheck } from './types.ts';

export interface CheckResult {
  readonly kind: HealthCheck['kind'];
  readonly url: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface GateResult {
  readonly ok: boolean;
  readonly results: readonly CheckResult[];
  /** The version the deployment answered, when its version check answered at all. */
  readonly servedVersion: string | null;
}

export type HttpGet = (
  url: string,
  init: {
    readonly method: 'GET' | 'POST';
    readonly body?: string;
    /** The certificate the HTTPS answer must come with (tls-pin.ts); absent: the system's authorities decide. */
    readonly tlsPin?: string;
  },
) => Promise<{ readonly status: number; readonly body: string }>;

export const fetchGet: HttpGet = async (url, init) => {
  if (init.tlsPin !== undefined) {
    const answer = await pinnedRequest(
      url,
      { method: init.method, ...(init.body === undefined ? {} : { body: init.body }) },
      init.tlsPin,
    );
    return { status: answer.status, body: answer.body };
  }
  const response = await fetch(url, {
    method: init.method,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    ...(init.body === undefined ? {} : { body: init.body, headers: { 'content-type': 'application/json' } }),
  });
  const body = (await response.text()).slice(0, 1_000_000);
  return { status: response.status, body };
};

const pinned = (check: HealthCheck): { tlsPin?: string } =>
  check.tlsPin === undefined ? {} : { tlsPin: check.tlsPin };

function field(value: unknown, path: string): unknown {
  let current = value;
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * Runs every check once. `expectedVersion` null: the version check only has to answer (a rollback to a version the
 * runner never saw served); `skipVersion` leaves it out entirely (the watchdog's own look at a target).
 */
export async function checkHealth(
  checks: readonly HealthCheck[],
  expectedVersion: string | null,
  http: HttpGet = fetchGet,
  options: { readonly skipVersion?: boolean } = {},
): Promise<GateResult> {
  let servedVersion: string | null = null;
  const results = await Promise.all(
    checks
      .filter((check) => !(options.skipVersion === true && check.kind === 'version'))
      .map(async (check): Promise<CheckResult> => {
        try {
          if (check.kind === 'version') {
            const answer = await http(check.url, { method: 'GET', ...pinned(check) });
            if (answer.status !== 200)
              return { kind: check.kind, url: check.url, ok: false, detail: `status ${String(answer.status)}` };
            const value = field(JSON.parse(answer.body) as unknown, check.field);
            if (typeof value !== 'string')
              return { kind: check.kind, url: check.url, ok: false, detail: `no ${check.field}` };
            servedVersion = value;
            const ok = expectedVersion === null || value === expectedVersion;
            return {
              kind: check.kind,
              url: check.url,
              ok,
              detail: ok ? `version ${value}` : `version ${value}, expected ${expectedVersion}`,
            };
          }
          if (check.kind === 'page') {
            const answer = await http(check.url, { method: 'GET', ...pinned(check) });
            const ok = answer.status === 200 && answer.body.includes(check.contains);
            return {
              kind: check.kind,
              url: check.url,
              ok,
              detail: ok
                ? 'renders'
                : `status ${String(answer.status)}${answer.status === 200 ? ', marker missing' : ''}`,
            };
          }
          const answer = await http(check.url, {
            method: check.method,
            ...(check.body === undefined ? {} : { body: check.body }),
            ...pinned(check),
          });
          const ok = answer.status >= 200 && answer.status < 300 && answer.body.includes(check.contains);
          return {
            kind: check.kind,
            url: check.url,
            ok,
            detail: ok ? 'answers' : `status ${String(answer.status)}, no answer`,
          };
        } catch (error) {
          return {
            kind: check.kind,
            url: check.url,
            ok: false,
            detail: error instanceof Error ? error.message : String(error),
          };
        }
      }),
  );
  return { ok: results.length > 0 && results.every((r) => r.ok), results, servedVersion };
}

export const describeGate = (gate: GateResult): string => gate.results.map((r) => `${r.kind}: ${r.detail}`).join('; ');
