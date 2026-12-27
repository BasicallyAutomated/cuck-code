/**
 * The transfer form's pick step (src/features/code/views/claude-transfer/bundle-pick.ts, D11): a bundle the export
 * wrote is read in the browser, its items listed by part with their short ids, and the unchecked ones taken out so
 * that the engine's own checks (server/features/claude-transfer/bundle.ts › parseBundleFiles) accept what is sent: the
 * manifest lists exactly the files left, the counts follow, and each dropped item is in `excluded` as `picked`.
 * Negative control: a zip that drops a file but keeps the old manifest is refused by the same checks.
 */
import { describe, expect, it } from 'vitest';
import { CLAUDE_TRANSFER_PATHS as P, claudeSourceMemoryDir } from '../../../../src/api/contract/index.ts';
import { claudeTransferManifestSchema } from '../../../../src/api/worker/http/claude-transfer.ts';
import {
  readBundle,
  readZip,
  withoutItems,
  writeZip,
} from '../../../../src/features/code/views/claude-transfer/bundle-pick.ts';
import { parseBundleFiles } from '../../../../server/features/claude-transfer/bundle.ts';
import {
  buildFakeNestedBundle,
  bundleZip,
  FAKE_PARENT_RUN,
  FAKE_PARENT_SESSION_IN,
  FAKE_PARENT_SESSION_TOOLS,
  FAKE_PARENT_SLUG,
} from '../../claude-transfer/fixture.ts';

describe('claude transfer pick step', () => {
  it('lists every item by part, with short ids and the folder it came from', async () => {
    const bundle = await readBundle(new Uint8Array(bundleZip(buildFakeNestedBundle())));
    expect(bundle.items.map((item) => `${item.kind}:${item.short}:${item.sourceSlug ?? '-'}`).sort()).toEqual(
      [
        `memory:nested_game_notes:${FAKE_PARENT_SLUG}`,
        `transcript:${FAKE_PARENT_SESSION_IN.slice(0, 8)}:-`,
        `transcript:${FAKE_PARENT_SESSION_TOOLS.slice(0, 8)}:-`,
        `workflow_run:${FAKE_PARENT_RUN.slice(0, 8)}:-`,
        'ledger:ledger:-',
        'inherited_instructions:inherited-4:-',
      ].sort(),
    );
  });

  it('takes the unchecked items out so the engine accepts exactly what is left', async () => {
    const bundle = await readBundle(new Uint8Array(bundleZip(buildFakeNestedBundle())));
    const dropped = bundle.items.filter(
      (item) => item.short === FAKE_PARENT_SESSION_TOOLS.slice(0, 8) || item.kind === 'memory',
    );
    const zip = await withoutItems(bundle, dropped);
    const checked = parseBundleFiles(await readZip(zip));
    const manifest = checked.manifest;
    expect([...checked.files.keys()]).not.toContain(`${P.transcriptsDir}/${FAKE_PARENT_SESSION_TOOLS}.json`);
    expect([...checked.files.keys()]).not.toContain(`${claudeSourceMemoryDir(FAKE_PARENT_SLUG)}/nested_game_notes.md`);
    expect(checked.transcripts.map((one) => one.sessionId)).toEqual([FAKE_PARENT_SESSION_IN]);
    expect(manifest.counts).toMatchObject({ memoryFiles: 0, transcripts: 1, turns: 2 });
    expect(manifest.parts).toMatchObject({ memory: false, transcripts: true });
    expect(manifest.excluded).toEqual(
      expect.arrayContaining([
        { kind: 'transcript', id: FAKE_PARENT_SESSION_TOOLS, reason: 'picked', pattern: null, sourceSlug: null },
        { kind: 'memory', id: 'nested_game_notes.md', reason: 'picked', pattern: null, sourceSlug: FAKE_PARENT_SLUG },
      ]),
    );
    expect(claudeTransferManifestSchema.parse(manifest)).toEqual(manifest);
  });

  it('negative control: a file dropped with the old manifest kept is refused by the same checks', async () => {
    const bundle = await readBundle(new Uint8Array(bundleZip(buildFakeNestedBundle())));
    const tampered = writeZip(
      [...bundle.files].filter(([name]) => name !== `${P.transcriptsDir}/${FAKE_PARENT_SESSION_TOOLS}.json`),
    );
    await expect(readZip(tampered).then((files) => parseBundleFiles(files))).rejects.toMatchObject({
      code: 'checksum_mismatch',
    });
  });
});
