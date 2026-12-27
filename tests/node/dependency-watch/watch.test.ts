import { describe, expect, it } from 'vitest';
import type { DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import { createDoneVerifier, type DoneTask } from '../../../packages/agent-runtime/src/verifier/index.ts';
import {
  OSV_HOST,
  allowlistedFetch,
  fixedVersion,
  osvFeed,
  type AdvisoryFeed,
  type FetchLike,
  type Vulnerability,
} from '../../../server/features/dependency-watch/feeds.ts';
import { parseLockfile } from '../../../server/features/dependency-watch/lockfile.ts';
import { compareVersions } from '../../../server/features/dependency-watch/versions.ts';
import { runWatch, type Offer, type WatchDeps } from '../../../server/features/dependency-watch/watch.ts';

const vuln: Vulnerability = {
  id: 'GHSA-test-0001',
  summary: 'planted',
  affected: [
    {
      package: { name: 'left-pad', ecosystem: 'npm' },
      ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.3.1' }] }],
    },
  ],
};
const lock = JSON.stringify({
  packages: {
    '': { name: 'app' },
    'node_modules/left-pad': { version: '1.3.0' },
    'node_modules/@scope/pkg': { version: '2.0.0' },
    'node_modules/a/node_modules/left-pad': { version: '1.3.0' },
  },
});
const task: DoneTask = { id: 't', sessionId: 's', projectId: 'p', changedPaths: ['package-lock.json'], addedTests: [] };
const definition: DoneDefinition = {
  projectId: 'p',
  version: 3,
  checks: [{ kind: 'tests', id: 'unit', command: null, filter: null }],
  required: ['unit'],
  mutation: { enabled: false, maxMutants: 1, timeoutMs: 1 },
  source: 'person',
  updatedAt: 0,
};

function watch(testsPass: boolean): { deps: WatchDeps; offers: Offer[]; opened: string[] } {
  const offers: Offer[] = [];
  const opened: string[] = [];
  const advisories: AdvisoryFeed = {
    query: () => Promise.resolve(new Map([['left-pad@1.3.0', [vuln]]])),
  };
  const deps: WatchDeps = {
    lockfile: () => Promise.resolve({ path: 'package-lock.json', text: lock }),
    advisories,
    releases: { latest: (name) => Promise.resolve(name === '@scope/pkg' ? '2.1.0' : null) },
    branches: {
      open: ({ changes }) => {
        const branch = `upgrade/${changes.map((c) => c.name).join('+')}`;
        opened.push(branch);
        return Promise.resolve({ branch, task });
      },
    },
    verifier: createDoneVerifier({
      definition: () => Promise.resolve(definition),
      commands: {
        run: () =>
          Promise.resolve({ status: testsPass ? 'passed' : 'failed', detail: '2 failed', jobId: null, durationMs: 1 }),
      },
      workspace: null,
      preview: null,
      invariants: () => Promise.resolve([]),
      now: () => 0,
    }),
    offer: (o) => {
      offers.push(o);
      return Promise.resolve();
    },
    seen: new Set(),
    signal: new AbortController().signal,
  };
  return { deps, offers, opened };
}

describe('lockfile and versions', () => {
  it('reads npm and pnpm lockfiles', () => {
    expect(
      parseLockfile('package-lock.json', lock)
        .map((p) => `${p.name}@${p.version}`)
        .sort(),
    ).toEqual(['@scope/pkg@2.0.0', 'left-pad@1.3.0']);
    const pnpm =
      "lockfileVersion: '9.0'\nimporters:\n  .: {}\npackages:\n  left-pad@1.3.0:\n    resolution: {}\n  '@scope/pkg@2.0.0(x@1.0.0)':\n    resolution: {}\nsnapshots:\n  other@9.9.9:\n";
    expect(parseLockfile('pnpm-lock.yaml', pnpm).map((p) => `${p.name}@${p.version}`)).toEqual([
      'left-pad@1.3.0',
      '@scope/pkg@2.0.0',
    ]);
    expect(parseLockfile('package-lock.json', '{not json')).toEqual([]);
  });
  it('compares versions', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(fixedVersion(vuln, 'left-pad', '1.3.0')).toBe('1.3.1');
    expect(fixedVersion(vuln, 'left-pad', '1.3.1')).toBeNull();
  });
});

describe('the watch', () => {
  it('offers a branch that passes the definition of done', async () => {
    const { deps, offers } = watch(true);
    const result = await runWatch(deps, 'p');
    expect(result.planned.map((c) => `${c.name}:${c.from}->${c.to}:${c.reason}`)).toEqual([
      '@scope/pkg:2.0.0->2.1.0:release',
      'left-pad:1.3.0->1.3.1:advisory',
    ]);
    expect(offers).toHaveLength(1);
    expect(offers[0]?.definitionVersion).toBe(3);
  });
  it('does not offer a branch that fails it, and says why', async () => {
    const { deps, offers } = watch(false);
    const result = await runWatch(deps, 'p');
    expect(offers).toHaveLength(0);
    expect(result.held[0]?.message).toContain('Not done');
  });
  it('does not open the same set twice', async () => {
    const { deps, opened } = watch(true);
    await runWatch(deps, 'p');
    await runWatch(deps, 'p');
    expect(opened).toHaveLength(1);
  });
});

describe('the feeds', () => {
  it('asks only the allowlisted host and parses the answer', async () => {
    const hosts: string[] = [];
    const fake: FetchLike = (url) => {
      hosts.push(new URL(url).hostname);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [{ vulns: [vuln] }, {}] }) });
    };
    const feed = osvFeed(allowlistedFetch([OSV_HOST], fake));
    const out = await feed.query(
      [
        { name: 'left-pad', version: '1.3.0' },
        { name: 'x', version: '1.0.0' },
      ],
      new AbortController().signal,
    );
    expect([...out.keys()]).toEqual(['left-pad@1.3.0']);
    expect(hosts).toEqual([OSV_HOST]);
  });
  it('refuses any other host', () => {
    const wrapped = allowlistedFetch([OSV_HOST], () => Promise.reject(new Error('reached')));
    expect(() => wrapped('https://evil.example/x')).toThrow(/allowlist/);
  });
});
