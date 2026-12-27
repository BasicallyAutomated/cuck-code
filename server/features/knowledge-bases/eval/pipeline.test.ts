/**
 * The eval's project index (./pipeline.ts) on a small git checkout: built through the real index runs, tagging and
 * embedding, answered through the real search; a checkout that is not clean at the commit is refused (the negative
 * control: a measurement of the wrong tree is never made).
 */
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestEmbedder, TestReranker } from '@cuckcode/memory';
import { ConfigUnavailable } from './harness.ts';
import { buildEvalIndex, checkoutProblem, type EvalIndex } from './pipeline.ts';

let repo = '';
let commit = '';
let index: EvalIndex | null = null;
const git = (...args: string[]) => {
  const out = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  if (out.status !== 0) throw new Error(out.stderr);
  return out.stdout.trim();
};
const put = async (rel: string, text: string) => {
  await mkdir(path.dirname(path.join(repo, rel)), { recursive: true });
  await writeFile(path.join(repo, rel), text);
};

beforeAll(async () => {
  repo = await mkdtemp(path.join(tmpdir(), 'cc-knowledge-eval-pipeline-'));
  git('init', '-q');
  git('config', 'user.email', 'eval@localhost');
  git('config', 'user.name', 'eval');
  await put('package.json', JSON.stringify({ name: 'fixture', workspaces: ['packages/*'] }));
  await put('packages/billing/package.json', JSON.stringify({ name: '@fixture/billing' }));
  await put(
    'packages/billing/src/invoice.ts',
    'export function stampInvoiceTotals(lines: number[]): number {\n  return lines.reduce((a, b) => a + b, 0);\n}\n',
  );
  await put('packages/maps/package.json', JSON.stringify({ name: '@fixture/maps' }));
  await put(
    'packages/maps/src/tiles.ts',
    'export function stampTileCache(zoom: number): string {\n  return `tile-${String(zoom)}`;\n}\n',
  );
  // Detection makes a system of a package folder holding a few code files (systems/detect.ts › MIN_SOURCE_FILES).
  for (const pkg of ['billing', 'maps'])
    for (const n of [1, 2, 3])
      await put(`packages/${pkg}/src/helper${String(n)}.ts`, `export const ${pkg}Helper${String(n)} = ${String(n)};\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  commit = git('rev-parse', 'HEAD');
  index = await buildEvalIndex({
    dir: repo,
    commit,
    name: 'fixture',
    embedder: new TestEmbedder({ dimensions: 64 }),
    reranker: new TestReranker({ mode: 'oracle', score: (_q, d) => (d.includes('stampTileCache') ? 1 : 0.1) }),
    rerankerNote: 'none',
  });
}, 120_000);

afterAll(async () => {
  await index?.close();
  await rm(repo, { recursive: true, force: true });
});

describe('the eval index', () => {
  it('indexes, tags and embeds the whole checkout', () => {
    const build = index?.build;
    expect(build?.files).toBeGreaterThanOrEqual(5);
    expect(build?.symbols).toBeGreaterThanOrEqual(2);
    expect(build?.systems).toBeGreaterThanOrEqual(2);
    expect(build?.vectors).toBeGreaterThan(0);
  });

  it('answers each mode through the real search, scoped and reranked', async () => {
    const search = index?.search;
    if (search === undefined) throw new Error('no index');
    const words = await search({ query: 'stampInvoiceTotals', limit: 10, mode: 'lexical' });
    expect(words.hits[0]?.path).toBe('packages/billing/src/invoice.ts');
    const fused = await search({ query: 'stamp', limit: 10, mode: 'fused' });
    expect(fused.hits.map((hit) => hit.path)).toEqual(
      expect.arrayContaining(['packages/billing/src/invoice.ts', 'packages/maps/src/tiles.ts']),
    );
    // The billing system's scope leaves the maps file out.
    const scoped = await search({ query: 'stamp', limit: 10, mode: 'fused', systems: ['billing'] });
    expect(scoped.hits.map((hit) => hit.path)).not.toContain('packages/maps/src/tiles.ts');
    expect(scoped.hits.map((hit) => hit.path)).toContain('packages/billing/src/invoice.ts');
    const reranked = await search({ query: 'stamp', limit: 10, mode: 'fused+rerank' });
    expect(reranked.hits[0]?.path).toBe('packages/maps/src/tiles.ts');
    await expect(search({ query: 'stamp', limit: 10, mode: 'fused+rerank+lines' })).rejects.toBeInstanceOf(
      ConfigUnavailable,
    );
  });

  it('refuses a checkout that is not clean at the commit (negative control)', async () => {
    expect(checkoutProblem(repo, commit)).toBeNull();
    await put('packages/maps/src/tiles.ts', 'changed\n');
    expect(checkoutProblem(repo, commit)).toMatch(/tracked changes/);
    git('commit', '-q', '-am', 'moved on');
    expect(checkoutProblem(repo, commit)).toMatch(/not the gold set/);
  });
});
