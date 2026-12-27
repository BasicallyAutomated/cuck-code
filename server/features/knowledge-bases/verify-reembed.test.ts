/**
 * A change of embedder re-embeds a base safely (2026-11-25: moving the index to buildbox's local
 * Qwen3-Embedding-8B). In local mode on SQLite, through the real index and embedding runs:
 *
 *  - a first embedding (no vectors before) is no re-embed, and search compares by meaning (control);
 *  - with another embedder configured and only part of the base re-embedded, the state names the old embedder,
 *    the status says `Re-embedding: N of M chunks`, and search compares that base by words and symbols only: no
 *    vector candidate, and a note that says why;
 *  - control: the same search over the same rows with the flag off finds vector candidates (so it is the flag that
 *    keeps the half-made set out, and the half-made set exists);
 *  - the embedding batches hold at most `batchSize` texts;
 *  - once every chunk has a new vector the re-embed is over and meaning is compared again.
 *
 * Mutant: drop `.filter((base) => base.reembedding !== true)` in search/pipeline.ts and the second test fails.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile as writeText } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestEmbedder, type EmbedderPort } from '@cuckcode/memory';
import type { KnowledgeIndexStatus } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { embedRun } from './index/embed.ts';
import { statusOf } from './index/status.ts';
import { knowledgeDb } from './repo.ts';
import { describeBases } from './search/bases.ts';
import { searchIndex } from './search/pipeline.ts';

const git = promisify(execFile);
const GIT_ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false'];
const QUERY = 'the step function adds the module number to the value';

describe('a change of embedder re-embeds safely', () => {
  let t: TestServer;
  let root: string;
  let dir = '';
  let baseId = '';
  let projectId = '';
  const inner = new TestEmbedder({ dimensions: 64 });
  /** An embedder named `model`; `failAfter`: calls after that many reject (a run that stops partway). */
  const embedder = (model: string, sizes: number[] = [], failAfter = Infinity): EmbedderPort => {
    let calls = 0;
    return {
      model,
      dimensions: 64,
      embed: async (texts) => {
        calls += 1;
        sizes.push(texts.length);
        if (calls > failAfter) throw new Error('the stand-in embedder stopped');
        return inner.embed(texts);
      },
    };
  };
  const drainAll = async () => {
    for (let round = 0; round < 50; round += 1) if ((await t.runJobs()) === 0) return;
  };
  const embedAll = async (port: EmbedderPort) => {
    for (let run = 0; run < 30; run += 1) {
      const result = await embedRun(t.built.services, {
        baseId,
        embedder: port,
        embedderNote: null,
        usdPerMillionTokens: 0,
        batchSize: 4,
        maxMs: 60_000,
      });
      if (result.state !== 'ran' || result.remaining === 0) return result;
    }
    throw new Error('the embedding did not finish');
  };
  const db = () => knowledgeDb(t.built.services.db);
  const state = () =>
    db()
      .selectFrom('knowledge_index_state')
      .selectAll()
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
  const search = async (model: string, override?: { reembedding: boolean }) => {
    const bases = (await describeBases(db(), LOCAL_ORG_ID, [baseId])).map((base) =>
      override === undefined ? base : { ...base, reembedding: override.reembedding },
    );
    return searchIndex(db(), bases, {
      query: QUERY,
      vector: { values: inner.vector(QUERY), model },
      rerankStage: null,
    });
  };
  const status = async (port: EmbedderPort) =>
    statusOf(db(), baseId, projectId, {
      ai: { embedder: port, embedderNote: null, rerankerId: null, rerankerNote: null },
      stale: false,
      enabled: true,
    });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'reembed-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const created = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Fixture', source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBe(200);
    projectId = created.json<{ id: string }>().id;
    dir = (await folderOfProject(t.built.services, projectId)) ?? '';
    for (let i = 0; i < 12; i += 1) {
      const file = path.join(dir, `src/module${String(i)}.ts`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeText(
        file,
        `/** The step function adds the module number to the value. */\nexport function step${String(i)}(value: number): number {\n  return value + ${String(i)};\n}\n`,
      );
    }
    await git('git', ['-C', dir, ...GIT_ID, 'add', '-A']);
    await git('git', ['-C', dir, ...GIT_ID, 'commit', '--quiet', '--no-verify', '-m', 'fixture']);
    const response = await t.request('GET', `/v1/code/projects/${projectId}/knowledge-index`);
    expect(response.statusCode, response.body).toBe(200);
    baseId = response.json<KnowledgeIndexStatus>().knowledgeBaseId;
    await drainAll();
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('control: a first embedding is no re-embed, and meaning is compared', async () => {
    const result = await embedAll(embedder('fireworks-8b'));
    expect(result).toMatchObject({ state: 'ran', remaining: 0 });
    expect((await state()).reembed_from_model).toBeNull();
    const found = await search('fireworks-8b');
    expect(found.report.candidates.vector).toBeGreaterThan(0);
    expect(found.report.vectors).toBe('on');
  });

  it('a new embedder, partway: words and symbols only, and the status counts it', async () => {
    const sizes: number[] = [];
    // two batches go out together; the second fails, so the run stops after the first
    await embedRun(t.built.services, {
      baseId,
      embedder: embedder('10.20.12.141/qwen3-embedding-8b', sizes, 1),
      embedderNote: null,
      usdPerMillionTokens: 0,
      batchSize: 4,
      maxMs: 60_000,
    });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(4);
    const row = await state();
    expect(row.embed_model).toBe('10.20.12.141/qwen3-embedding-8b');
    expect(row.reembed_from_model).toBe('fireworks-8b');
    expect(row.chunks_embedded).toBeGreaterThan(0);
    expect(row.chunks_embedded).toBeLessThan(row.chunks_embeddable);

    const found = await search('10.20.12.141/qwen3-embedding-8b');
    expect(found.report.candidates.vector).toBe(0);
    expect(found.report.vectors).toBe('off');
    expect(found.report.vectorsNote).toMatch(/being re-embedded with 10\.20\.12\.141\/qwen3-embedding-8b/);
    expect(found.report.candidates.lexical).toBeGreaterThan(0); // words still answer

    // control: the same rows with the flag off do have new vectors to compare (a half-made set)
    const half = await search('10.20.12.141/qwen3-embedding-8b', { reembedding: false });
    expect(half.report.candidates.vector).toBeGreaterThan(0);

    const shown = await status(embedder('10.20.12.141/qwen3-embedding-8b'));
    expect(shown.vectors.note).toMatch(
      new RegExp(
        `^Re-embedding: ${String(row.chunks_embedded)} of ${String(row.chunks_embeddable)} chunks with 10\\.20\\.12\\.141/qwen3-embedding-8b \\(replacing fireworks-8b\\)`,
      ),
    );
    expect(shown.chunks.embedded).toBe(row.chunks_embedded);
  });

  it('once every chunk has a new vector, meaning is compared again', async () => {
    const sizes: number[] = [];
    const result = await embedAll(embedder('10.20.12.141/qwen3-embedding-8b', sizes));
    expect(result).toMatchObject({ state: 'ran', remaining: 0 });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(4);
    expect((await state()).reembed_from_model).toBeNull();
    const found = await search('10.20.12.141/qwen3-embedding-8b');
    expect(found.report.candidates.vector).toBeGreaterThan(0);
    expect(found.report.vectors).toBe('on');
    expect(found.report.vectorsNote ?? '').not.toMatch(/re-embedded/);
    expect((await status(embedder('10.20.12.141/qwen3-embedding-8b'))).vectors.note ?? '').not.toMatch(
      /Re-embedding/,
    );
  });
});
