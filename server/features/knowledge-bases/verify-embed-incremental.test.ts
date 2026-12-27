/**
 * Embedding is incremental (the Sample site review 2026-11-25, plan items 15–16 saw 35 embedding calls, about 1.04M
 * tokens, in one 51 s burst between two turns). In local mode on SQLite through the real index jobs, with a counting
 * embedder: after a project is indexed and embedded once,
 *
 *  - a full re-index of the unchanged tree (the Re-index button) sends nothing to the embedder;
 *  - the start's re-index of every project (`runReindexAll`, queued at every start) and the queue drained, tagging
 *    included: nothing;
 *  - control: one edited file sends exactly its new chunks (more than none, fewer than the first pass).
 *
 * What this found: a chunk's header named the file's systems, which the systems lane tags AFTER the first write, so a
 * full re-index re-embedded every tagged file (12 of 14 chunks here) though nothing had changed. The header no longer
 * names them (./index/header.ts). Mutant: put the `systems:` line back in `chunkHeader` and the second test fails.
 * A burst of the review's size is otherwise a first embedding (a new project, or one upgraded from the capped
 * transfer, A5.65, which landed the same day) or a change of embedder model.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile as writeText } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestEmbedder, type EmbedderPort } from '@cuckcode/memory';
import type { KnowledgeIndexStatus } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { embedRun } from './index/embed.ts';
import { runIndexJob, runReindexAll } from './index/jobs.ts';

const git = promisify(execFile);
const GIT_ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false'];

describe('embedding sends only what changed', () => {
  let t: TestServer;
  let root: string;
  let dir = '';
  let baseId = '';
  const sent: string[] = [];
  const inner = new TestEmbedder({ dimensions: 64 });
  const counted: EmbedderPort = {
    model: inner.model,
    dimensions: inner.dimensions,
    embed: async (texts) => {
      sent.push(...texts);
      return inner.embed(texts);
    },
  };

  const put = async (rel: string, text: string) => {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeText(path.join(dir, rel), text);
  };
  const commit = async (message: string) => {
    await git('git', ['-C', dir, ...GIT_ID, 'add', '-A']);
    await git('git', ['-C', dir, ...GIT_ID, 'commit', '--quiet', '--no-verify', '-m', message]);
  };
  const drainAll = async () => {
    for (let round = 0; round < 50; round += 1) if ((await t.runJobs()) === 0) return;
  };
  /** One embedding pass to its end; how many texts it sent. */
  const embedAll = async (): Promise<number> => {
    sent.length = 0;
    for (let run = 0; run < 20; run += 1) {
      const result = await embedRun(t.built.services, {
        baseId,
        embedder: counted,
        embedderNote: null,
        usdPerMillionTokens: 0,
        maxMs: 60_000,
      });
      expect(result.state).toBe('ran');
      if (result.state !== 'ran' || result.remaining === 0) break;
    }
    return sent.length;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'embed-incremental-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const created = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Fixture', source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBe(200);
    const projectId = created.json<{ id: string }>().id;
    dir = (await folderOfProject(t.built.services, projectId)) ?? '';
    await put('README.md', '# Fixture\n\nA small project whose files do not change.\n');
    for (let i = 0; i < 12; i += 1) {
      await put(
        `src/module${String(i)}.ts`,
        `export function step${String(i)}(value: number): number {\n  // module ${String(i)} of the fixture\n  return value + ${String(i)};\n}\n`,
      );
    }
    await put('docs/guide.md', '# Guide\n\n## One\n\nThe first section.\n\n## Two\n\nThe second section.\n');
    await commit('fixture');
    const status = await t.request('GET', `/v1/code/projects/${projectId}/knowledge-index`);
    expect(status.statusCode, status.body).toBe(200);
    baseId = status.json<KnowledgeIndexStatus>().knowledgeBaseId;
    await drainAll();
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  let first = 0;
  it('the first pass embeds every chunk', async () => {
    first = await embedAll();
    expect(first).toBeGreaterThan(10);
  });

  it('a full re-index of the unchanged tree sends nothing', async () => {
    const run = await runIndexJob(t.built.services, { baseId, mode: 'full' });
    expect(run.finished).toBe(true);
    expect(run.written).toBeGreaterThan(0); // every file really was analyzed and written again
    await drainAll();
    // Before the fix: 12 of the 14 chunks, every file the systems lane had tagged `src` since its first write.
    const resent = await embedAll();
    expect(sent.map((text) => text.split('\n\n')[0])).toEqual([]);
    expect(resent).toBe(0);
  });

  it('the start’s re-index of every project, the queue drained, sends nothing', async () => {
    await runReindexAll(t.built.services);
    await drainAll();
    expect(await embedAll()).toBe(0);
  });

  it('control: one edited file sends exactly its new chunks', async () => {
    await put('src/module3.ts', 'export function step3(value: number): number {\n  return value * 3; // edited\n}\n');
    await commit('edit one file');
    const run = await runIndexJob(t.built.services, { baseId, mode: 'changed' });
    expect(run).toMatchObject({ finished: true, written: 1 });
    await drainAll();
    const again = await embedAll();
    expect(again).toBeGreaterThan(0);
    expect(again).toBeLessThan(first);
    expect(sent.every((text) => text.includes('src/module3.ts'))).toBe(true);
  });
});
