/**
 * The two feeds the dependency watch reads (A5.12): advisories in OSV's shape and new releases. Both are PORTS; the
 * real ones go out only through the egress allowlist (`allowlistedFetch`), and tests give local fakes, so the real
 * advisory host is never called in a test.
 */
import { compareVersions } from './versions.ts';
import type { LockedPackage } from './lockfile.ts';

export const OSV_HOST = 'api.osv.dev';
export const NPM_REGISTRY_HOST = 'registry.npmjs.org';

/** The slice of an OSV vulnerability the watch uses. */
export interface Vulnerability {
  readonly id: string;
  readonly summary: string;
  readonly affected: readonly {
    readonly package: { readonly name: string; readonly ecosystem: string };
    readonly ranges: readonly {
      readonly type: string;
      readonly events: readonly { readonly introduced?: string; readonly fixed?: string }[];
    }[];
  }[];
}

export interface AdvisoryFeed {
  /** Advisories per `name@version` (a package with none is absent or empty). */
  query(
    packages: readonly LockedPackage[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, readonly Vulnerability[]>>;
}

export interface ReleaseFeed {
  /** The newest stable version of `name`, or null when it is not known. */
  latest(name: string, signal: AbortSignal): Promise<string | null>;
}

export type FetchLike = (
  url: string,
  init?: { method?: string; body?: string; signal?: AbortSignal },
) => Promise<{
  readonly ok: boolean;
  json(): Promise<unknown>;
}>;

/** A fetch that refuses every host but the allowed ones: the feeds' only way out. */
export function allowlistedFetch(allowed: readonly string[], inner: FetchLike): FetchLike {
  return (url, init) => {
    const host = new URL(url).hostname;
    if (!allowed.includes(host)) throw new Error(`egress: ${host} is not on the allowlist`);
    return inner(url, init);
  };
}

/** The first version of `vuln` that fixes `name`'s `version` (the smallest fixed version above it), or null. */
export function fixedVersion(vuln: Vulnerability, name: string, version: string): string | null {
  let best: string | null = null;
  for (const affected of vuln.affected) {
    if (affected.package.name !== name) continue;
    for (const range of affected.ranges) {
      let introduced: string | null = null;
      for (const event of range.events) {
        if (event.introduced !== undefined) introduced = event.introduced;
        if (event.fixed === undefined) continue;
        const from = introduced ?? '0.0.0';
        const hit = (from === '0' || compareVersions(version, from) >= 0) && compareVersions(version, event.fixed) < 0;
        if (hit && (best === null || compareVersions(event.fixed, best) < 0)) best = event.fixed;
      }
    }
  }
  return best;
}

export function osvFeed(fetcher: FetchLike): AdvisoryFeed {
  return {
    async query(packages, signal) {
      const out = new Map<string, readonly Vulnerability[]>();
      for (let at = 0; at < packages.length; at += 500) {
        const slice = packages.slice(at, at + 500);
        const response = await fetcher(`https://${OSV_HOST}/v1/querybatch`, {
          method: 'POST',
          signal,
          body: JSON.stringify({
            queries: slice.map((p) => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version })),
          }),
        });
        if (!response.ok) throw new Error('the advisory feed refused the query');
        const body = (await response.json()) as { results?: { vulns?: Vulnerability[] }[] };
        slice.forEach((p, i) => {
          const vulns = body.results?.[i]?.vulns ?? [];
          if (vulns.length > 0) out.set(`${p.name}@${p.version}`, vulns);
        });
      }
      return out;
    },
  };
}

export function npmReleaseFeed(fetcher: FetchLike): ReleaseFeed {
  return {
    async latest(name, signal) {
      const response = await fetcher(`https://${NPM_REGISTRY_HOST}/${name.replace('/', '%2F')}/latest`, { signal });
      if (!response.ok) return null;
      const body = (await response.json()) as { version?: unknown };
      return typeof body.version === 'string' ? body.version : null;
    },
  };
}
