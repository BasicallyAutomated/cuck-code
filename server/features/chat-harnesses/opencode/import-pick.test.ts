/**
 * Picking single chats from OpenCode (Import › Import from other harness): the project lists its chats one by one
 * (`chatList`, newest first, a subagent's and an archived one never), and a bundle asked for some of them holds only
 * those. Negative control: with no pick the bundle holds both chats.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppServices } from '../../../core/module.ts';
import { parseBundleFiles } from '../../claude-transfer/bundle.ts';
import { OPENCODE_IMPORT } from './import.ts';
import { FIXTURE_PROJECT_ID, makeOpenCodeFixture, type OpenCodeFixture } from './testing/fixture.ts';

let root = '';
let fixture: OpenCodeFixture;
let services: AppServices;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'opencode-pick-'));
  fixture = await makeOpenCodeFixture(root);
  services = {
    config: { OPENCODE_DATA_DIR: fixture.dataDir },
    now: () => new Date('2026-12-09T12:00:00Z'),
  } as unknown as AppServices;
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const sessionsOf = async (chats?: readonly string[]) => {
  const bundle = await OPENCODE_IMPORT.bundleOf(services, FIXTURE_PROJECT_ID, fixture.worktree, chats);
  return parseBundleFiles(bundle.files)
    .transcripts.map((transcript) => transcript.sessionId)
    .sort();
};

describe('picking single OpenCode chats', () => {
  it('lists a project’s chats one by one, newest first', async () => {
    const found = await OPENCODE_IMPORT.discover(services);
    const project = found.projects.find((one) => one.key === FIXTURE_PROJECT_ID);
    expect(project?.chatList?.map((chat) => [chat.id, chat.title])).toEqual([
      ['ses_newer', 'Add subtraction'],
      ['ses_older', 'Set up the repo'],
    ]);
    expect(project?.chatList?.[0]?.updatedAt).toMatch(/^\d{4}-/);
  });

  it('bundles only the picked chats', async () => {
    expect(await sessionsOf(['ses_older'])).toEqual(['ses_older']);
    expect(await sessionsOf(['ses_older', 'ses_sub', 'ses_archived', 'ses_nobody'])).toEqual(['ses_older']);
  });

  it('negative control: with no pick it bundles both', async () => {
    expect(await sessionsOf()).toEqual(['ses_newer', 'ses_older']);
  });
});
