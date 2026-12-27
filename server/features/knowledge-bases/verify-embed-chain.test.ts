/**
 * An embedding pass runs to its end through the job queue (A5.65; review of 2026-11-24: "no test drives more than one
 * embed run through the handler"). The queue's dedupe index holds a RUNNING job's key, so a run that queued its next
 * under its own key (`embed:<base>`) queued nothing, and a large project got one run of vectors per start. In local
 * mode on SQLite, through the real routes, jobs and worker: a project of 400 files, the start's re-index, and an
 * embeddings stand-in on this machine (MEMORY_EMBEDDINGS_URL); every embedding run is cut to one round of requests
 * (`embedJobSeam`), so the pass takes several runs, each queued by the one before it. Draining the queue:
 *
 *  - every embeddable chunk has its vector;
 *  - the pass took several runs, each its own job (`embed:<base>:run:<n>`).
 *
 * Mutant: runEmbedJob queueing its next run with `queueEmbed` (the key it holds) fails both (one run's vectors only).
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestEmbedder } from '@cuckcode/memory';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { SELF_HOSTED_EMBED_LIMITS } from '../memory/engine.ts';
import { EMBED_IN_FLIGHT } from './index/embed.ts';
import { EMBED_JOB, embedJobSeam, runReindexAll } from './index/jobs.ts';
import { baseOfProject } from './index/base.ts';

const git = promisify(execFile);
const GIT_ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false'];
const FILES = 400;
const DIMENSIONS = 768;
/** What one cut-down run embeds at most (one round of requests; a server on this machine takes 16 a request). */
const PER_RUN = SELF_HOSTED_EMBED_LIMITS.batchSize * EMBED_IN_FLIGHT;

/** An OpenAI-shaped embeddings server on this machine, answering TestEmbedder's vectors. */
async function standInEmbeddings(): Promise<{
  readonly url: string;
  readonly texts: () => number;
  close(): Promise<void>;
}> {
  const embedder = new TestEmbedder({ dimensions: DIMENSIONS });
  let texts = 0;
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input;
      texts += input.length;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: input.map((text, index) => ({ index, embedding: embedder.vector(text) })) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${String(port)}/v1`,
    texts: () => texts,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

describe('an embedding pass runs to its end through the queue (local mode)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  let embeddings: Awaited<ReturnType<typeof standInEmbeddings>>;
  const saved = {
    url: process.env['MEMORY_EMBEDDINGS_URL'],
    key: process.env['MEMORY_EMBEDDINGS_KEY'],
    model: process.env['MEMORY_EMBEDDINGS_MODEL'],
  };

  beforeAll(async () => {
    embeddings = await standInEmbeddings();
    process.env['MEMORY_EMBEDDINGS_URL'] = embeddings.url;
    process.env['MEMORY_EMBEDDINGS_KEY'] = 'embeddings-stand-in';
    process.env['MEMORY_EMBEDDINGS_MODEL'] = 'stand-in-embedder';
    embedJobSeam.runMs = 1;
    root = await mkdtemp(path.join(tmpdir(), 'embed-chain-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Many', source: { kind: 'empty' } } });
    projectId = created.json<{ id: string }>().id;
    const dir = (await folderOfProject(t.built.services, projectId)) ?? '';
    for (let i = 0; i < FILES; i += 1) {
      const folder = path.join(dir, 'src', `m${String(i % 20)}`);
      await mkdir(folder, { recursive: true });
      await writeFile(
        path.join(folder, `f${String(i)}.ts`),
        `/** Value number ${String(i)}. */\nexport const value${String(i)} = ${String(i)};\n`,
      );
    }
    await git('git', ['-C', dir, ...GIT_ID, 'add', '-A']);
    await git('git', ['-C', dir, ...GIT_ID, 'commit', '--quiet', '--no-verify', '-m', 'fixture']);
  }, 300_000);

  afterAll(async () => {
    delete embedJobSeam.runMs;
    for (const [name, value] of [
      ['MEMORY_EMBEDDINGS_URL', saved.url],
      ['MEMORY_EMBEDDINGS_KEY', saved.key],
      ['MEMORY_EMBEDDINGS_MODEL', saved.model],
    ] as const) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
    await t.close();
    await embeddings.close();
    await rm(root, { recursive: true, force: true });
  });

  it('every vector is made, over several runs each queued by the one before', async () => {
    await runReindexAll(t.built.services);
    for (let round = 0; round < 200; round += 1) if ((await t.runJobs()) === 0) break;
    const baseId = (await baseOfProject(t.handle.db, projectId)) ?? '';
    const counts = (
      await sql<{ embeddable: number; embedded: number }>`
        select count(distinct c.content_hash) as embeddable,
               count(distinct e.content_hash) as embedded
          from knowledge_index_chunks c
          left join knowledge_embeddings e on e.content_hash = c.content_hash and e.model = 'local/stand-in-embedder'
         where c.knowledge_base_id = ${baseId} and c.embeddable = 1`.execute(t.handle.db)
    ).rows[0];
    expect(counts?.embeddable).toBeGreaterThan(PER_RUN * 2);
    expect(counts?.embedded).toBe(counts?.embeddable);
    expect(embeddings.texts()).toBeGreaterThanOrEqual(counts?.embeddable ?? 0);
    const runs = (
      await sql<{ n: number }>`
        select count(*) as n from jobs where type = ${EMBED_JOB} and dedupe_key like ${`embed:${baseId}:run:%`}`.execute(
        t.handle.db,
      )
    ).rows[0]?.n;
    expect(runs).toBeGreaterThanOrEqual(Math.ceil((counts?.embeddable ?? 0) / PER_RUN) - 1);
  }, 300_000);
});
