/**
 * The project index never freezes the server (review of 2026-11-24: "large projects freeze the server's event loop
 * for minutes"). The app's SQLite driver is synchronous, so a job that awaits query after query never lets a request,
 * a socket or a timer in: measured on AutoHUB, tagging held the event loop for 100 s at a time and its first FTS
 * rewrite alone for 68 s. In local mode on SQLite, a generated project of 1,500 code files in 30 packages (75,000
 * calls across them, imports, docs and a history) and 800 notes is indexed through the real index runs and tagged
 * through the real tag job while a 20 ms timer measures the longest gap between its ticks:
 *
 *  - index   no gap over MAX_STALL_MS while every file is read, analyzed and written (an in-memory source, so the
 *            reads give no turn of their own: only the runs' own yields do);
 *  - tag     no gap over MAX_STALL_MS while edges are resolved, systems detected, assignments computed and written
 *            and every FTS row rewritten, and the run did all of that (a run that did nothing would pass too);
 *  - again   a second tag after one file changed (what an agent's edit and a knowledge search cost) stays under it.
 *
 * Mutants (each run, 2026-11-24): no turn anywhere (`yieldToEventLoop` a microtask) fails `tag` and `again`; the
 * turn between files removed (./index/run.ts) fails `index` (3.8 s); the FTS rewrite with no turn between its
 * batches (./systems/fts.ts) fails `tag` (3.0 s). The turns inside resolveEdges' and assignmentSteps' loops matter at
 * AutoHUB's size, not this fixture's: docs/architecture/knowledge-index.md › Jobs has that measurement.
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { runIndexJob } from './index/jobs.ts';
import type { Enumeration } from './index/enumerate.ts';
import type { IndexSource } from './index/run.ts';
import { knowledgeDb } from './repo.ts';
import { forgetTagged, runTagSystems, type TagSources } from './systems/jobs.ts';

/** The longest the event loop may go without a turn (a request waits at most this long behind the index). */
const MAX_STALL_MS = 1_000;
const PACKAGES = 30;
const FILES_PER_PACKAGE = 50;
const FUNCTIONS_PER_FILE = 10;
const CALLS_PER_FUNCTION = 5;
const NOTES = 800;

const fn = (p: number, f: number, k: number) => `work_p${String(p)}_f${String(f)}_${String(k)}`;

/** The generated project: path → text (deterministic). */
function project(): Map<string, string> {
  const files = new Map<string, string>();
  for (let p = 0; p < PACKAGES; p += 1) {
    files.set(
      `packages/pkg${String(p)}/package.json`,
      JSON.stringify({ name: `@fx/pkg${String(p)}`, version: '1.0.0' }),
    );
    files.set(
      `packages/pkg${String(p)}/README.md`,
      `# pkg${String(p)}\n\nThe pkg${String(p)} package. It works with pkg${String((p + 1) % PACKAGES)} and pkg${String((p + 2) % PACKAGES)}.\n`,
    );
    for (let f = 0; f < FILES_PER_PACKAGE; f += 1) {
      const targets = [1, 7, 13].map((step) => ({ p: (p + step) % PACKAGES, f: (f * 3 + step) % FILES_PER_PACKAGE }));
      const lines: string[] = targets.map(
        (t) =>
          `import { ${fn(t.p, t.f, 0)}, ${fn(t.p, t.f, 1)} } from '../../pkg${String(t.p)}/src/f${String(t.f)}.ts';`,
      );
      for (let k = 0; k < FUNCTIONS_PER_FILE; k += 1) {
        const calls: string[] = [];
        for (let c = 0; c < CALLS_PER_FUNCTION; c += 1) {
          const t = targets[(k + c) % targets.length] ?? { p, f };
          calls.push(`  total += ${fn(t.p, t.f, c % 2)}(total);`);
        }
        lines.push(
          '',
          `/** Step ${String(k)} of package ${String(p)}, file ${String(f)}. */`,
          `export function ${fn(p, f, k)}(seed: number): number {`,
          '  let total = seed;',
          ...calls,
          '  return total;',
          '}',
        );
      }
      files.set(`packages/pkg${String(p)}/src/f${String(f)}.ts`, `${lines.join('\n')}\n`);
    }
  }
  // Notes in prose: their analyzer never awaits anything, so only the index runs' own turns let the timer in.
  for (let n = 0; n < NOTES; n += 1) {
    const sections = Array.from(
      { length: 12 },
      (_, i) =>
        `## Part ${String(i)}\n\nHow pkg${String((n + i) % PACKAGES)} hands its totals to pkg${String((n + i + 5) % PACKAGES)}: ` +
        'every step adds what the one before it returned, and the last step reports the sum to its caller. '.repeat(4),
    );
    files.set(`docs/notes/note${String(n)}.md`, `# Note ${String(n)}\n\n${sections.join('\n\n')}\n`);
  }
  return files;
}

const sha = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

/** The project as an index source: in memory, so a read never gives the event loop a turn of its own. */
function memorySource(files: ReadonlyMap<string, string>): IndexSource {
  return {
    kind: 'folder',
    enumerate: (): Promise<Enumeration> =>
      Promise.resolve({
        root: 'folder',
        head: null,
        dirtyHash: '',
        files: [...files].map(([path, text]) => ({
          path,
          sha: sha(text),
          mode: null,
          size: Buffer.byteLength(text),
          linguistVendored: false,
          linguistGenerated: false,
        })),
      }),
    read: (relative, max) => Promise.resolve(new TextEncoder().encode(files.get(relative) ?? '').subarray(0, max)),
  };
}

/** The tag job's reads: the same files, and a history of commits touching a few files each. */
function memorySources(files: ReadonlyMap<string, string>): TagSources {
  const paths = [...files.keys()].filter((path) => path.endsWith('.ts'));
  const commits = Array.from({ length: 300 }, (_, i) =>
    Array.from({ length: 5 }, (__, j) => paths[(i * 17 + j * 101) % paths.length] ?? ''),
  );
  return {
    readFile: (relPath) => Promise.resolve(files.get(relPath) ?? null),
    commits: () => Promise.resolve(commits),
  };
}

/** The longest gap between a 20 ms timer's ticks while `work` runs. */
async function longestStall<T>(work: () => Promise<T>): Promise<{ readonly value: T; readonly stallMs: number }> {
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - 20);
    last = now;
  }, 20);
  try {
    const value = await work();
    // the tick that ends a stall at the work's very end
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { value, stallMs: Math.round(worst) };
  } finally {
    clearInterval(timer);
  }
}

describe('the project index gives the event loop a turn (local mode)', () => {
  let t: TestServer;
  const files = project();
  const baseId = randomUUID();

  beforeAll(async () => {
    t = await testServer();
    const db = knowledgeDb(t.handle.db);
    const now = new Date();
    await db
      .insertInto('knowledge_bases')
      .values({
        id: baseId,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'Generated (code)',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    await db
      .insertInto('knowledge_index_state')
      .values({
        knowledge_base_id: baseId,
        org_id: LOCAL_ORG_ID,
        project_id: null,
        root_kind: 'folder',
        status: 'queued',
        index_version: 0,
        head_commit: null,
        dirty_hash: null,
        files_total: 0,
        files_indexed: 0,
        files_pending: 0,
        files_skipped: 0,
        chunks_total: 0,
        chunks_embeddable: 0,
        chunks_embedded: 0,
        symbols_total: 0,
        edges_total: 0,
        embed_model: null,
        embed_dims: null,
        vectors_off_reason: null,
        embed_estimate_usd: null,
        embed_approved_usd: null,
        embed_estimate_tokens: null,
        embed_approved_tokens: null,
        skipped_json: '{}',
        last_error: null,
        started_at: null,
        finished_at: null,
        updated_at: now,
      })
      .execute();
  });
  afterAll(async () => {
    await t.close();
  });

  it('index: every file written, no stall over a second', async () => {
    const source = memorySource(files);
    const { value: runs, stallMs } = await longestStall(async () => {
      let passStartedAt: string | undefined;
      for (let run = 1; ; run += 1) {
        const result = await runIndexJob(
          t.built.services,
          { baseId, mode: 'changed', ...(passStartedAt === undefined ? {} : { passStartedAt }) },
          { source },
        );
        passStartedAt ??= new Date().toISOString();
        if (result.finished) return run;
      }
    });
    const state = await knowledgeDb(t.handle.db)
      .selectFrom('knowledge_index_state')
      .select(['files_indexed', 'status'])
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
    expect(state).toEqual({ files_indexed: files.size, status: 'idle' });
    expect(runs).toBeGreaterThan(1);
    expect(stallMs, `the longest stall while indexing ${String(files.size)} files`).toBeLessThan(MAX_STALL_MS);
  }, 300_000);

  it('tag: edges, systems, assignments and every FTS row, no stall over a second', async () => {
    const sources = memorySources(files);
    const { value: outcome, stallMs } = await longestStall(() => runTagSystems(t.built.services, baseId, { sources }));
    expect(outcome.ran).toBe(true);
    if (!outcome.ran) return;
    const { report } = outcome;
    expect(report.edges.calls).toBeGreaterThan(10_000);
    expect(report.detected).toBeGreaterThan(0);
    expect(report.assignments.written).toBeGreaterThan(files.size);
    expect(report.ftsRows).toBeGreaterThan(files.size);
    expect(stallMs, `the longest stall while tagging (${JSON.stringify(report.ms)})`).toBeLessThan(MAX_STALL_MS);
  }, 300_000);

  it('again: one file changed, re-indexed and re-tagged, no stall over a second', async () => {
    const path = 'packages/pkg3/src/f4.ts';
    const changed = new Map(files);
    changed.set(path, `${files.get(path) ?? ''}\nexport const edited = 1;\n`);
    forgetTagged(baseId);
    const { value: outcome, stallMs } = await longestStall(async () => {
      const run = await runIndexJob(t.built.services, { baseId, mode: 'changed' }, { source: memorySource(changed) });
      expect(run).toMatchObject({ finished: true, written: 1 });
      return runTagSystems(t.built.services, baseId, { sources: memorySources(changed) });
    });
    expect(outcome.ran).toBe(true);
    expect(stallMs).toBeLessThan(MAX_STALL_MS);
  }, 300_000);
});
