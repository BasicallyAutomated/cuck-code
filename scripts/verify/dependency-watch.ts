/**
 * verify-dependency-watch (A5.12): a planted vulnerable version yields an upgrade branch that passes the project's
 * definition of done (the verifier's `closeTask`, through the real `createDoneVerifier`) and is offered; a branch that
 * fails it is held and never offered; the advisory feed is a local fake and the real advisory host is never called
 * (the allowlisted fetch is the only way out and the verifier proves it refuses any other host).
 *
 *   node scripts/verify/dependency-watch.ts        (no database, no network)
 */
import type { DoneDefinition } from '../../packages/agent-runtime/src/contract/done.ts';
import { createDoneVerifier, type DoneTask } from '../../packages/agent-runtime/src/verifier/index.ts';
import {
  OSV_HOST,
  allowlistedFetch,
  osvFeed,
  type FetchLike,
  type Vulnerability,
} from '../../server/features/dependency-watch/feeds.ts';
import { runWatch, type Offer, type WatchDeps } from '../../server/features/dependency-watch/watch.ts';

let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${note === '' ? '' : `  (${note})`}\n`);
};

const planted: Vulnerability = {
  id: 'PLANTED-0001',
  summary: 'a planted advisory on a fake package',
  affected: [
    {
      package: { name: 'fake-lib', ecosystem: 'npm' },
      ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.4.1' }] }],
    },
  ],
};
const lock = JSON.stringify({ packages: { '': {}, 'node_modules/fake-lib': { version: '2.4.0' } } });
const task: DoneTask = {
  id: 'upgrade',
  sessionId: 's',
  projectId: 'p',
  changedPaths: ['package-lock.json'],
  addedTests: [],
};
const definition: DoneDefinition = {
  projectId: 'p',
  version: 7,
  source: 'person',
  updatedAt: 0,
  checks: [{ kind: 'tests', id: 'unit', command: null, filter: null }],
  required: ['unit'],
  mutation: { enabled: false, maxMutants: 1, timeoutMs: 1 },
};

let feedCalls = 0;
function world(testsPass: boolean, decide?: WatchDeps['decide']): { deps: WatchDeps; offers: Offer[] } {
  const offers: Offer[] = [];
  return {
    offers,
    deps: {
      lockfile: () => Promise.resolve({ path: 'package-lock.json', text: lock }),
      advisories: { query: () => ((feedCalls += 1), Promise.resolve(new Map([['fake-lib@2.4.0', [planted]]]))) },
      releases: { latest: () => Promise.resolve(null) },
      branches: { open: ({ changes }) => Promise.resolve({ branch: `upgrade/${changes[0]?.name ?? ''}`, task }) },
      verifier: createDoneVerifier({
        definition: () => Promise.resolve(definition),
        commands: {
          run: () =>
            Promise.resolve({
              status: testsPass ? 'passed' : 'failed',
              detail: 'the upgrade broke 3 tests',
              jobId: null,
              durationMs: 1,
            }),
        },
        workspace: null,
        preview: null,
        invariants: () => Promise.resolve([]),
        now: () => 0,
      }),
      offer: (o) => (offers.push(o), Promise.resolve()),
      seen: new Set(),
      signal: new AbortController().signal,
      ...(decide === undefined ? {} : { decide }),
    },
  };
}

const good = world(true);
const goodResult = await runWatch(good.deps, 'p');
check(
  'a planted vulnerable version yields an upgrade branch that passes the definition of done and is offered',
  good.offers.length === 1 &&
    good.offers[0]?.branch === 'upgrade/fake-lib' &&
    good.offers[0].definitionVersion === 7 &&
    goodResult.planned[0]?.from === '2.4.0' &&
    goodResult.planned[0].to === '2.4.1',
  goodResult.planned.map((c) => `${c.name} ${c.from} -> ${c.to}`).join(', '),
);

const bad = world(false);
const badResult = await runWatch(bad.deps, 'p');
check(
  'a branch failing the definition of done is not offered, and says why',
  bad.offers.length === 0 && badResult.held.length === 1 && (badResult.held[0]?.message ?? '').includes('Not done'),
);

const early = world(false, {
  gate: async (verifier, doneTask, signal) => ({ state: 'done', verdict: await verifier.verify(doneTask, signal) }),
});
await runWatch(early.deps, 'p');
check(
  'mutant: offered before the definition of done is caught',
  early.offers.length !== 0,
  `${String(early.offers.length)} offered a failing branch`,
);

// The real advisory host is never called: the feed goes out only through the allowlist onto a local fake.
const reached: string[] = [];
const fakeNetwork: FetchLike = (url) => (
  reached.push(url),
  Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [{ vulns: [planted] }] }) })
);
const viaFake = await osvFeed(allowlistedFetch([OSV_HOST], fakeNetwork)).query(
  [{ name: 'fake-lib', version: '2.4.0' }],
  new AbortController().signal,
);
check(
  'the feed parses an OSV-shaped answer from a local fake',
  viaFake.get('fake-lib@2.4.0')?.[0]?.id === 'PLANTED-0001',
);
let refused = false;
try {
  await allowlistedFetch([OSV_HOST], fakeNetwork)('https://not-allowed.example/x');
} catch {
  refused = true;
}
check('the egress allowlist refuses any other host', refused);
check(
  'no test touched the real advisory host',
  feedCalls >= 1 && reached.every((u) => u.startsWith(`https://${OSV_HOST}/`)) && reached.length === 1,
  `${String(reached.length)} request, all to the fake`,
);

process.stdout.write(
  failed === 0
    ? '\nverify-dependency-watch: all checks passed\n'
    : `\nverify-dependency-watch: ${String(failed)} failed\n`,
);
process.exit(failed === 0 ? 0 : 1);
