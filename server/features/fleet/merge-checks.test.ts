/**
 * `GET /v1/fleet/merge-checks` (A3.31; ./merge-checks.ts) on both dialects: the board's Merge checks answer what the
 * gate RECORDED. The fixtures under ./testing/merge-checks/ are two real records t2.sh wrote (scripts/t2.sh keeps
 * `affected --explain`'s selection as `<T3_ROOT>/<commit>/t2-plan/full/explain.json`), copied as they were:
 *
 *  - every merge's selection comes back with its reasons, exactly as recorded (selected and skipped checks, the wave-
 *    only list), the range standing in for a title the record does not carry;
 *  - no root, a root holding nothing and a root holding only a broken record answer `not_found` ("not recorded"),
 *    which the panel shows as "this server does not record merge checks"; a broken record beside good ones is left
 *    out, never guessed;
 *  - the old hosted build: only the board's admins read it.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MergeChecksData } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { EXPLAIN_FILE, NOT_RECORDED, readMergeChecks } from './merge-checks.ts';

const RECORDED = path.join(import.meta.dirname, 'testing', 'merge-checks');

interface Recorded {
  readonly base: string;
  readonly rev: string;
  readonly changed: readonly string[];
  readonly checks: readonly {
    readonly name: string;
    readonly selected: boolean;
    readonly reasons: readonly string[];
    readonly scope: string | null;
  }[];
  readonly waveOnly: readonly string[];
  readonly outsideGate: readonly string[];
}

const recorded = async (run: string): Promise<Recorded> =>
  JSON.parse(await readFile(path.join(RECORDED, run, EXPLAIN_FILE), 'utf8')) as Recorded;

describe('merge checks: reading what the gate recorded', () => {
  let scratch: string;
  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), 'cc-merge-checks-'));
  });
  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  it('answers each recorded selection with its reasons, as recorded', async () => {
    const data = await readMergeChecks(RECORDED);
    expect(data?.merges).toHaveLength(2);
    for (const run of ['77c3b485ec4b', 'd7a6cc250ea9']) {
      const file = await recorded(run);
      const merge = data?.merges.find((each) => each.rev === file.rev);
      expect(merge, run).toBeDefined();
      expect(merge).toMatchObject({
        base: file.base,
        title: `${file.base.slice(0, 8)}..${file.rev.slice(0, 8)}`,
        changedFiles: file.changed.length,
        checks: file.checks,
        waveOnly: file.waveOnly,
        outsideGate: file.outsideGate,
      });
      // Both kinds of reason are there: a selected check's changed files, a skipped one's untouched reads.
      expect(merge?.checks.some((check) => check.selected && check.reasons.length > 0)).toBe(true);
      expect(
        merge?.checks.some((check) => !check.selected && check.reasons.every((why) => why.startsWith('not reached'))),
      ).toBe(true);
    }
    const first = data?.merges.find((each) => each.rev.startsWith('77c3b485'));
    expect(first?.checks.find((check) => check.name === 'rust')).toEqual({
      name: 'rust',
      selected: false,
      reasons: ['not reached: it reads the cargo crates and the tool-host conformance'],
      scope: null,
    });
  });

  it('nothing recorded is null; a broken record is left out and reported', async () => {
    expect(await readMergeChecks(path.join(scratch, 'nowhere'))).toBeNull();
    const empty = path.join(scratch, 'empty');
    await mkdir(path.join(empty, 'abc123def456', 't2-plan'), { recursive: true });
    expect(await readMergeChecks(empty)).toBeNull();
    const broken = path.join(scratch, 'broken');
    await mkdir(path.join(broken, 'abc123def456', 't2-plan', 'full'), { recursive: true });
    await writeFile(path.join(broken, 'abc123def456', EXPLAIN_FILE), '{"base":"x"}');
    const bad: string[] = [];
    expect(
      await readMergeChecks(broken, (file, why) => bad.push(`${path.basename(path.dirname(file))} ${why}`)),
    ).toBeNull();
    expect(bad).toEqual(['full not an explanation']);
  });
});

describe(`GET /v1/fleet/merge-checks`, () => {
  const servers: TestServer[] = [];
  afterAll(async () => {
    for (const server of servers) await server.close();
  });
  const serve = async (env: Readonly<Record<string, string>>) => {
    const t = await testServer(env);
    servers.push(t);
    const token = t.local.accessToken;
    return { t, get: () => t.request('GET', '/v1/fleet/merge-checks', { token }) };
  };

  it('answers the recorded merges with their reasons', async () => {
    const { get } = await serve({ MERGE_CHECKS_ROOT: RECORDED });
    const response = await get();
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<MergeChecksData>();
    const file = await recorded('77c3b485ec4b');
    expect(body.merges.find((merge) => merge.rev === file.rev)?.checks).toEqual(file.checks);
    expect(body.merges).toHaveLength(2);
  });

  it('answers `not_found` ("not recorded") with no root, or a root holding nothing', async () => {
    for (const env of [{}, { MERGE_CHECKS_ROOT: path.join(tmpdir(), 'cc-merge-checks-never-there') }]) {
      const { get } = await serve(env);
      const response = await get();
      expect(response.statusCode, response.body).toBe(404);
      expect(response.json<{ error: { code: string; message: string } }>().error).toMatchObject({
        code: 'not_found',
        message: NOT_RECORDED,
      });
    }
  });
});
