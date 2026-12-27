/**
 * OpenCode as an import source, with no server (./import.ts, ./store.ts, ./bundle.ts): it finds the projects OpenCode
 * keeps (its global, folderless one and a gone folder handled), reads a project's top-level chats only, and builds a
 * transfer bundle the transfer's own checks accept: the chats as transcripts, the AGENTS.md files and the file its
 * `instructions` setting names as instructions, its config and agent as reference notes, a secret removed everywhere.
 *
 * Negative controls: a bundle with one byte changed is refused (`checksum_mismatch`), so the acceptance is the check's
 * own; and the secret is in the fixture's files, so its absence from the bundle is the scan's doing.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppServices } from '../../../core/module.ts';
import { parseBundleFiles, TransferRefusal } from '../../claude-transfer/bundle.ts';
import { OPENCODE_IMPORT, parseOpenCodeConfig } from './import.ts';
import { OpenCodeStore } from './store.ts';
import {
  FIXTURE_GONE_ID,
  FIXTURE_PROJECT_ID,
  FIXTURE_SECRET,
  makeOpenCodeFixture,
  type OpenCodeFixture,
} from './testing/fixture.ts';

let root = '';
let fixture: OpenCodeFixture;
let services: AppServices;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'opencode-import-'));
  fixture = await makeOpenCodeFixture(root);
  services = {
    config: { OPENCODE_DATA_DIR: fixture.dataDir },
    now: () => new Date('2026-11-29T12:00:00Z'),
  } as unknown as AppServices;
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('OpenCode as an import source', () => {
  it('finds its projects: the folderless one left out, a gone folder listed but not importable', async () => {
    const found = await OPENCODE_IMPORT.discover(services);
    expect(found.availability).toEqual({ state: 'available' });
    expect(found.projects.map((project) => project.key)).toEqual([FIXTURE_PROJECT_ID, FIXTURE_GONE_ID]);
    const [project, gone] = found.projects;
    expect(project).toMatchObject({
      name: 'tiny-math',
      path: fixture.worktree,
      chats: 2,
      importable: true,
      instructionFiles: ['AGENTS.md', 'packages/core/AGENTS.md'],
      configFiles: ['.opencode/agent/reviewer.md', 'opencode.json'],
    });
    expect(gone).toMatchObject({ importable: false });
    await expect(OPENCODE_IMPORT.folderOf(services, FIXTURE_PROJECT_ID)).resolves.toBe(fixture.worktree);
    await expect(OPENCODE_IMPORT.folderOf(services, 'prj_nobody')).rejects.toThrow(/no such project/);
  });

  it('reads only the top-level chats, newest first, each answer’s model calls joined', () => {
    const store = OpenCodeStore.open(fixture.dataDir);
    if (store === null) throw new Error('the fixture has a database');
    try {
      const chats = store.chats(FIXTURE_PROJECT_ID, 10);
      expect(chats.map((chat) => chat.id)).toEqual(fixture.chats);
      const newer = chats[0];
      expect(newer?.turns.map((turn) => turn.role)).toEqual(['user', 'assistant']);
      expect(newer?.turns[1]).toMatchObject({ text: 'Added subtract in src.ts.', tools: ['read', 'edit'] });
    } finally {
      store.close();
    }
  });

  it('reads OpenCode’s JSONC config', () => {
    expect(parseOpenCodeConfig('{ // a note\n "instructions": ["a.md"], /* x */ }')).toEqual({
      instructions: ['a.md'],
    });
    expect(parseOpenCodeConfig('not json')).toBeNull();
  });

  it('builds a bundle the transfer accepts, the secret removed everywhere', async () => {
    expect(await readFile(path.join(fixture.worktree, 'opencode.json'), 'utf8')).toContain(FIXTURE_SECRET);
    const bundle = await OPENCODE_IMPORT.bundleOf(services, FIXTURE_PROJECT_ID, fixture.worktree);
    expect(bundle).toMatchObject({ chats: 2, messages: 4, instructionFiles: 3, configFiles: 2 });
    const checked = parseBundleFiles(bundle.files);
    expect(checked.manifest.source).toMatchObject({ projectPath: fixture.worktree, slug: FIXTURE_PROJECT_ID });
    expect(checked.transcripts.map((transcript) => transcript.sessionId).sort()).toEqual(['ses_newer', 'ses_older']);
    expect([...checked.files.keys()].sort()).toEqual(
      expect.arrayContaining([
        'instructions/project/AGENTS.md',
        'instructions/project/packages/core/AGENTS.md',
        'instructions/project/.claude/rules/opencode/docs-style.md',
        'memory/opencode-opencode.json.md',
        'memory/opencode-.opencode-agent-reviewer.md',
      ]),
    );
    const everything = [...bundle.files.values()].map((bytes) => Buffer.from(bytes).toString('utf8')).join('\n');
    expect(everything).not.toContain(FIXTURE_SECRET);
    expect(everything).toContain('[secret:');
    expect(checked.manifest.secretScan.redactions).toBeGreaterThanOrEqual(2);
    expect(checked.redactions.map((redaction) => redaction.path)).toEqual(
      expect.arrayContaining(['memory/opencode-opencode.json.md', 'transcripts/ses_newer.json']),
    );
  });

  it('a changed byte is refused by the transfer’s own check (negative control)', async () => {
    const bundle = await OPENCODE_IMPORT.bundleOf(services, FIXTURE_PROJECT_ID, fixture.worktree);
    const files = new Map(bundle.files);
    const name = 'instructions/project/AGENTS.md';
    const bytes = files.get(name);
    if (bytes === undefined) throw new Error('the bundle holds the root AGENTS.md');
    files.set(name, Buffer.concat([Buffer.from(bytes), Buffer.from(' ')]));
    let refused: unknown = null;
    try {
      parseBundleFiles(files);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(TransferRefusal);
    expect((refused as TransferRefusal).code).toBe('checksum_mismatch');
  });

  it('says OpenCode keeps nothing here when there is no database', async () => {
    const empty = { ...services, config: { OPENCODE_DATA_DIR: path.join(root, 'nothing') } } as unknown as AppServices;
    const found = await OPENCODE_IMPORT.discover(empty);
    expect(found.availability).toMatchObject({ state: 'unavailable', reason: 'not-installed' });
    expect(found.projects).toEqual([]);
  });
});
