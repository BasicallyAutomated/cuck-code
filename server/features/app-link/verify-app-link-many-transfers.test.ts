/**
 * Publishes and hub imports per link (accounts phase 4b; ./transfers/). The real engine with two stand-in hubs paired
 * at once (./testing/two-hubs.ts), each with the plugin's two moves bolted on (./testing/transfers-hub.ts), and every
 * capability offered to both (`appLinkSeams.primaryOnly`: none):
 *
 *   §1 hub B is offered `transfers` like hub A
 *   §2 both hubs ask `builds.publish` with ONE publish id: each gets its own build, delivered to it; two rows, each
 *      under its link (before: B's ask answered A's row and nothing went to B)
 *   §3 B's failed build is reported to B only
 *   §4 both hubs stage an import with ONE import id, different files: B's lands B's files and only B hears it ended,
 *      then A's lands A's (before: the fetch went to the primary hub, and A's ask answered B's import)
 *   §5 unlinking A leaves B's rows as they were and marks A's told; the person's own publish then goes to B (the
 *      primary now) and its row is B's (before: every row the app wrote was labelled 'link')
 *
 * Mutants by hand, each caught: the publish rows read by publish id alone (§2), the move client ignoring the link
 * (§3, §4), the hub source ignoring its link (§4).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkPublished, CodeProject } from '../../../src/api/contract/index.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { TransfersHub } from './testing/transfers-hub.ts';
import { pairTwoHubs, until, type TwoHubs } from './testing/two-hubs.ts';
import { publishStatus } from './transfers/publish.ts';
import { resetTransferSeams, transferSeams } from './transfers/seams.ts';

const OFFER: readonly AppLinkCapability[] = ['projects', 'rows', 'transfers', 'sessions', 'api', 'events'];

describe('publishes and hub imports per link (accounts phase 4b)', () => {
  let t: TwoHubs;
  let txA: TransfersHub;
  let txB: TransfersHub;
  let site: CodeProject;
  const installOf = (tx: TransfersHub) => tx.installIds[0] ?? '';
  const rows = async (table: 'app_link_publishes' | 'app_link_hub_imports') =>
    (
      await sql<{
        link_id: string;
        id: string;
        reported: number;
      }>`select link_id, ${sql.ref(table === 'app_link_publishes' ? 'publish_id' : 'import_id')} as id, ${sql.ref(
        table === 'app_link_publishes' ? 'reported_failure' : 'reported',
      )} as reported from ${sql.table(table)} order by link_id, id`.execute(t.built.services.db)
    ).rows;

  beforeAll(async () => {
    appLinkSeams.primaryOnly = () => new Set();
    t = await pairTwoHubs({
      prefix: 'verify-app-link-many-transfers-',
      offer: OFFER,
      jobs: true,
      beforePair: ({ hubA, hubB, dir }) => {
        txA = new TransfersHub(hubA, join(dir, 'hub-a'));
        txB = new TransfersHub(hubB, join(dir, 'hub-b'));
      },
    });
    site = (await t.call<CodeProject>('POST', '/v1/code/projects', { name: 'Site', source: { kind: 'empty' } })).json;
    // A scripted build (no sandbox): what it writes names nothing of either hub.
    Object.assign(transferSeams, {
      build: async ({ dir }: { dir: string }) => {
        const out = join(dir, 'dist');
        await mkdir(out, { recursive: true });
        await writeFile(join(out, 'index.html'), '<!doctype html><p>site</p>');
        return { outDir: out };
      },
    });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    resetTransferSeams();
    await t.close();
  });

  const publish = (hub: TwoHubs['hubA'], publishId: string) =>
    t.ask(hub, {
      op: 'builds.publish',
      publishId,
      projectId: site.id,
      title: 'Site',
      maxBytes: 10_000_000,
      pieceBytes: 4_096,
    });

  it('§1 hub B is offered the moves like hub A', async () => {
    expect((await t.linkOf(t.idA))?.capabilities).toContain('transfers');
    expect((await t.linkOf(t.idB))?.capabilities).toContain('transfers');
  });

  it('§2 one publish id on both hubs: two publishes, each built and delivered to its own hub', async () => {
    const publishId = randomUUID();
    txA.publishRequests.set(publishId, { installId: installOf(txA), projectId: site.id, title: 'Site' });
    txB.publishRequests.set(publishId, { installId: installOf(txB), projectId: site.id, title: 'Site' });
    expect(await publish(t.hubA, publishId)).toMatchObject({ ok: true, result: { publishId, accepted: true } });
    await until('A’s delivered', () => txA.builds.length === 1, 60_000);
    expect(await publish(t.hubB, publishId)).toMatchObject({ ok: true, result: { publishId, accepted: true } });
    await until('B’s delivered', () => txB.builds.length === 1, 60_000);
    expect(txA.builds.map((build) => build.publishId)).toEqual([publishId]);
    expect(txB.builds.map((build) => build.publishId)).toEqual([publishId]);
    await until(
      'both rows delivered',
      async () =>
        (await publishStatus(t.built.services, publishId, t.idA))?.state === 'delivered' &&
        (await publishStatus(t.built.services, publishId, t.idB))?.state === 'delivered',
    );
    expect((await rows('app_link_publishes')).map((row) => [row.link_id, row.id])).toEqual(
      [
        [t.idA, publishId],
        [t.idB, publishId],
      ].sort((x, y) => (x[0] ?? '').localeCompare(y[0] ?? '')),
    );
  }, 120_000);

  it('§3 hub B’s failed build is reported to B only', async () => {
    const publishId = randomUUID();
    txB.publishRequests.set(publishId, { installId: installOf(txB), projectId: site.id, title: 'Site' });
    const build = transferSeams.build;
    Object.assign(transferSeams, {
      build: () => Promise.reject(new Error('the build broke')),
    });
    try {
      expect(await publish(t.hubB, publishId)).toMatchObject({ ok: true });
      await until('B told', () => txB.failedBuilds.has(publishId), 60_000);
    } finally {
      Object.assign(transferSeams, { build });
    }
    expect(txA.failedBuilds.size).toBe(0);
    expect(await publishStatus(t.built.services, publishId, t.idB)).toMatchObject({ state: 'failed' });
    expect(await publishStatus(t.built.services, publishId, t.idA)).toBeUndefined();
  }, 120_000);

  it('§4 one import id on both hubs: each lands its own hub’s files, and only that hub hears it', async () => {
    const importId = randomUUID();
    const stage = (tx: TransfersHub, text: string) => {
      tx.imports.set(importId, {
        importId,
        installId: installOf(tx),
        name: 'Drive',
        pieceBytes: 1_024,
        files: [{ path: 'notes.txt', bytes: Buffer.from(text) }],
        state: 'ready',
      });
    };
    stage(txA, 'from hub A\n');
    stage(txB, 'from hub B\n');
    const fromHub = (hub: TwoHubs['hubA']) =>
      t.ask(hub, { op: 'imports.fromHub', importId, name: 'Drive', files: 1, bytes: 11 });
    const landed = async (tx: TransfersHub) => {
      await until('the hub hears it ended', () => tx.importDone.has(importId), 60_000);
      const done = tx.importDone.get(importId);
      expect(done?.ok, done?.reason).toBe(true);
      const read = await t.call<{ content: string }>(
        'GET',
        `/v1/code/projects/${done?.appProjectId ?? ''}/file?path=notes.txt`,
      );
      return read.json.content;
    };
    const askedB = await fromHub(t.hubB);
    expect(askedB).toMatchObject({ ok: true, result: { importId, accepted: true } });
    expect(await landed(txB)).toBe('from hub B\n');
    expect(txA.importDone.has(importId)).toBe(false);
    expect(txA.pieceLog.some((piece) => piece.importId === importId)).toBe(false);
    const askedA = await fromHub(t.hubA);
    expect(askedA).toMatchObject({ ok: true, result: { importId, accepted: true } });
    if (!askedA.ok || !askedB.ok) throw new Error('an import was refused');
    // Its own import, not B's answered again.
    expect((askedA.result as { localImportId?: string }).localImportId).not.toBe(
      (askedB.result as { localImportId?: string }).localImportId,
    );
    expect(await landed(txA)).toBe('from hub A\n');
    expect((await rows('app_link_hub_imports')).map((row) => [row.link_id, row.id])).toEqual(
      [
        [t.idA, importId],
        [t.idB, importId],
      ].sort((x, y) => (x[0] ?? '').localeCompare(y[0] ?? '')),
    );
  }, 120_000);

  it('§5 unlinking A keeps B’s rows and marks A’s told; the person’s publish then goes to B, under B', async () => {
    const before = await rows('app_link_publishes');
    const bRows = before.filter((row) => row.link_id === t.idB);
    expect((await t.call('DELETE', `/v1/app-links/${t.idA}`)).status).toBe(200);
    const after = await rows('app_link_publishes');
    expect(after.filter((row) => row.link_id === t.idB)).toEqual(bRows);
    expect(after.filter((row) => row.link_id === t.idA).every((row) => row.reported === 1)).toBe(true);
    expect((await rows('app_link_hub_imports')).every((row) => row.link_id !== t.idA || row.reported === 1)).toBe(true);
    const asked = txB.publishRequests.size;
    const published = await t.call<AppLinkPublished>('POST', `/v1/app-link/projects/${site.id}/publish`, {
      title: 'Site',
    });
    expect(published.status, JSON.stringify(published.json)).toBe(200);
    expect(txB.publishRequests.size).toBe(asked + 1);
    expect(txB.builds.map((build) => build.publishId)).toContain(published.json.publishId);
    const mine = (await rows('app_link_publishes')).find((row) => row.id === published.json.publishId);
    expect(mine?.link_id).toBe(t.idB);
  }, 120_000);
});
