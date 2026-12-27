/**
 * The Claude Code transfer's export (packages/cli/src/transfer), over the SYNTHETIC project of
 * tests/unit/claude-transfer/fixture.ts only (made-up repo, made-up Claude folder): the bundle equals the contract's
 * golden one file for file, the slug rule finds the folder Claude Code names, each part and each bound, the secret
 * scan (the planted token is in no bundle file and is listed by place), a missing part, and the Claude folder is
 * only read. Negative controls: the old separators-only slug misses a dotted path, a bundle built without the scan
 * still holds the token, and a doctored file fails its checksum.
 */
import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_PATHS as P,
  claudeProjectSlug,
  claudeProjectSlugLegacy,
  type ClaudeTransferBounds,
  type ClaudeTransferRedaction,
  type ClaudeTranscript,
  type ClaudeWorkflowRun,
} from '../../../src/api/contract/index.ts';
import {
  claudeLedgerSchema,
  claudeTranscriptSchema,
  claudeTransferManifestSchema,
  claudeTransferRedactionsSchema,
  claudeWorkflowRunSchema,
} from '../../../src/api/worker/http/claude-transfer.ts';
import { DEFAULT_ZIP_LIMITS, extractZip } from '../../../server/features/imports/zip.ts';
import {
  buildFakeBundle,
  fakeClaudeTree,
  fakeRepoFiles,
  FAKE_PLAN,
  FAKE_PLAN_PATH,
  FAKE_RUN,
  FAKE_SESSION_NEW,
  FAKE_SESSION_OLD,
  PLANTED_MARKER,
  PLANTED_TOKEN,
  writeFiles,
} from '../../../tests/unit/claude-transfer/fixture.ts';
import { findClaudeProject } from '../src/transfer/discover.ts';
import { exportClaudeTransfer, TransferExportError, type ExportOptions } from '../src/transfer/export.ts';
import { linesBackward } from '../src/transfer/read.ts';

const temps: string[] = [];
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function temp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-transfer-'));
  temps.push(dir);
  return dir;
}

/** The synthetic repo and Claude folder on disk; `repoName` lets a test give the repo a dotted name. */
async function fixture(repoName = 'repo'): Promise<{ readonly repo: string; readonly home: string }> {
  const root = await temp();
  const repo = path.join(root, repoName);
  const home = path.join(root, 'claude-home');
  await writeFiles(repo, fakeRepoFiles());
  await writeFiles(home, fakeClaudeTree(repo));
  return { repo, home };
}

const options = (repo: string, home: string, bounds: Partial<ClaudeTransferBounds> = {}): ExportOptions => ({
  projectPath: repo,
  claudeHome: home,
  claudeDirShown: '~/.claude',
  bounds: { ...CLAUDE_TRANSFER_DEFAULT_BOUNDS, ...bounds },
  userInstructions: false,
  exporter: 'cuck 0.0.0-test',
  now: () => new Date('2026-11-19T12:00:00.000Z'),
});

const json = (files: ReadonlyMap<string, string>, name: string): unknown => JSON.parse(files.get(name) ?? 'null');

/** Every file under a folder with its bytes and time: the export must leave them all as they were. */
async function snapshot(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const absolute = path.join(entry.parentPath, entry.name);
    const facts = await stat(absolute);
    const hash = createHash('sha256')
      .update(await readFile(absolute))
      .digest('hex');
    out.set(absolute, `${hash}:${String(facts.mtimeMs)}:${String(facts.mode)}`);
  }
  return out;
}

describe('the export over the synthetic Claude Code project', () => {
  it('writes the golden bundle file for file, and a manifest that matches it', async () => {
    const { repo, home } = await fixture();
    const before = await snapshot(home);
    const bundle = await exportClaudeTransfer(options(repo, home));
    const golden = buildFakeBundle({ projectPath: repo });
    const names = [...bundle.files.keys()].filter((name) => name !== P.manifest).sort();
    expect(names).toEqual(
      Object.keys(golden.files)
        .filter((name) => name !== P.manifest)
        .sort(),
    );
    for (const name of names) expect(bundle.files.get(name), name).toBe(golden.files[name]);
    const {
      exporter: _e,
      exportedAt: _t,
      choices,
      excluded,
      foreign,
      inheritedInstructions,
      ...mine
    } = bundle.manifest;
    const { exporter: _ge, exportedAt: _gt, ...theirs } = golden.manifest;
    expect(mine).toEqual(theirs);
    // What the person chose (D11–D14): the defaults, nothing left out, nothing inherited, no other repo named.
    expect(choices).toEqual({
      parentInstructions: true,
      uncommitted: true,
      keepHistory: false,
      parent: 'none',
      exclude: [],
    });
    expect([excluded, foreign, inheritedInstructions]).toEqual([[], [], []]);
    expect(claudeTransferManifestSchema.parse(bundle.manifest)).toEqual(bundle.manifest);
    claudeLedgerSchema.parse(json(bundle.files, P.ledger));
    claudeWorkflowRunSchema.parse(json(bundle.files, `${P.workflowsDir}/${FAKE_RUN}/run.json`));
    for (const session of [FAKE_SESSION_NEW, FAKE_SESSION_OLD])
      claudeTranscriptSchema.parse(json(bundle.files, `${P.transcriptsDir}/${session}.json`));
    claudeTransferRedactionsSchema.parse(json(bundle.files, P.redactions));
    // Read only: not a byte, a time or a mode changed in the Claude folder.
    expect(await snapshot(home)).toEqual(before);
  });

  it('carries the user-level CLAUDE.md only when asked', async () => {
    const { repo, home } = await fixture();
    const without = await exportClaudeTransfer(options(repo, home));
    expect(without.files.has(P.userInstructions)).toBe(false);
    const withUser = await exportClaudeTransfer({ ...options(repo, home), userInstructions: true });
    const golden = buildFakeBundle({ projectPath: repo, userInstructions: true });
    expect(withUser.files.get(P.userInstructions)).toBe(golden.files[P.userInstructions]);
    expect(withUser.manifest.parts.userInstructions).toBe(true);
  });

  it('zips what the importer unzips, every file matching its manifest checksum', async () => {
    const { repo, home } = await fixture();
    const bundle = await exportClaudeTransfer(options(repo, home));
    const dir = await temp();
    await writeFile(path.join(dir, 'b.zip'), bundle.zip);
    await mkdir(path.join(dir, 'out'));
    await extractZip(path.join(dir, 'b.zip'), path.join(dir, 'out'), DEFAULT_ZIP_LIMITS);
    for (const file of bundle.manifest.files) {
      const bytes = await readFile(path.join(dir, 'out', ...file.path.split('/')));
      expect(createHash('sha256').update(bytes).digest('hex'), file.path).toBe(file.sha256);
    }
    // Negative control: a doctored file no longer matches.
    const doctored = Buffer.from(`${bundle.files.get(P.ledger) ?? ''} `);
    const listed = bundle.manifest.files.find((file) => file.path === P.ledger);
    expect(createHash('sha256').update(doctored).digest('hex')).not.toBe(listed?.sha256);
  });
});

describe('finding the Claude Code folder (the slug rule)', () => {
  it('finds the folder Claude Code names for a dotted path, which the separators-only slug misses', async () => {
    const { repo, home } = await fixture('my.repo_v2');
    const found = await findClaudeProject(home, repo);
    expect(found?.slug).toBe(claudeProjectSlug(repo));
    expect(found?.slug).toMatch(/-my-repo-v2$/);
    // Negative control: the old rule spells it differently, so it alone would not find the folder.
    expect(claudeProjectSlugLegacy(repo)).not.toBe(found?.slug);
    const bundle = await exportClaudeTransfer(options(repo, home));
    expect(bundle.manifest.counts.memoryFiles).toBe(4);
  });

  it('still finds a folder written under the older separators-only name', async () => {
    const root = await temp();
    const repo = path.join(root, 'old.style');
    const home = path.join(root, 'claude-home');
    await writeFiles(repo, fakeRepoFiles());
    const tree = fakeClaudeTree(repo);
    const legacy: Record<string, string> = {};
    for (const [name, text] of Object.entries(tree))
      legacy[name.replace(claudeProjectSlug(repo), claudeProjectSlugLegacy(repo))] = text;
    await writeFiles(home, legacy);
    expect((await findClaudeProject(home, repo))?.slug).toBe(claudeProjectSlugLegacy(repo));
  });

  it('says where it looked when Claude Code has no project for the folder', async () => {
    const { home } = await fixture();
    const other = await temp();
    const error = await exportClaudeTransfer(options(other, home)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TransferExportError);
    expect((error as TransferExportError).code).toBe('no_claude_project');
    expect(String((error as TransferExportError).detail['looked'])).toContain(claudeProjectSlug(other));
    const none = await exportClaudeTransfer(options(other, path.join(other, 'nope'))).catch(
      (caught: unknown) => caught,
    );
    expect((none as TransferExportError).code).toBe('no_claude_home');
  });
});

describe('the secret scan', () => {
  it('removes a fake key from the memory and from a transcript, and lists each by place only', async () => {
    const { repo, home } = await fixture();
    // The fixture really holds the token (so the check below is not vacuous).
    const raw = Object.values(fakeClaudeTree(repo)).filter((text) => text.includes(PLANTED_TOKEN));
    expect(raw.length).toBe(2);
    const bundle = await exportClaudeTransfer(options(repo, home));
    for (const [name, text] of bundle.files) expect(text.includes(PLANTED_TOKEN), name).toBe(false);
    const redactions = json(bundle.files, P.redactions) as ClaudeTransferRedaction[];
    expect(redactions.map((r) => [r.path, r.line, r.field, r.rule])).toEqual([
      ['memory/feedback_tests_first.md', 8, null, 'github-token'],
      [`transcripts/${FAKE_SESSION_NEW}.json`, null, 'turns[2].text', 'github-token'],
    ]);
    expect(JSON.stringify(redactions)).not.toContain(PLANTED_TOKEN);
    expect(bundle.files.get('memory/feedback_tests_first.md')).toContain(PLANTED_MARKER);
    expect(bundle.manifest.secretScan).toMatchObject({ redactions: 2, byRule: { 'github-token': 2 } });
  });

  it('catches a key in a workflow result and in a LEDGER.md line, and records where each landed', async () => {
    const { repo, home } = await fixture();
    const key = ['AK', 'IA', 'FAKEFAKEFAKEFAKE'].join('');
    const ledger = (await readFile(path.join(repo, 'LEDGER.md'), 'utf8')).replace(
      'Scaffold the repo',
      `Scaffold the repo (${key})`,
    );
    await writeFile(path.join(repo, 'LEDGER.md'), ledger);
    const journal = path.join(
      home,
      'projects',
      claudeProjectSlug(repo),
      FAKE_SESSION_NEW,
      'subagents',
      'workflows',
      FAKE_RUN,
      'journal.jsonl',
    );
    await writeFile(journal, (await readFile(journal, 'utf8')).replace('tests green', `tests green, key ${key}`));
    const bundle = await exportClaudeTransfer(options(repo, home));
    for (const [name, text] of bundle.files) expect(text.includes(key), name).toBe(false);
    const places = (json(bundle.files, P.redactions) as ClaudeTransferRedaction[]).filter(
      (r) => r.rule === 'aws-access-key',
    );
    expect(places.map((r) => `${r.path} ${r.field ?? String(r.line)}`).sort()).toEqual([
      `${P.ledger} lines[0].text`,
      `workflows/${FAKE_RUN}/run.json agents[0].result`,
    ]);
  });
});

describe('each part and its bounds', () => {
  it('keeps the newest K sessions and their last M turns, numbered among all turns', async () => {
    const { repo, home } = await fixture();
    const bundle = await exportClaudeTransfer(options(repo, home, { transcriptSessions: 1, turnsPerSession: 2 }));
    expect(bundle.files.has(`${P.transcriptsDir}/${FAKE_SESSION_OLD}.json`)).toBe(false);
    const transcript = json(bundle.files, `${P.transcriptsDir}/${FAKE_SESSION_NEW}.json`) as ClaudeTranscript;
    expect(transcript).toMatchObject({ totalTurns: 4, keptFrom: 2 });
    expect(transcript.turns.map((turn) => [turn.index, turn.role])).toEqual([
      [2, 'user'],
      [3, 'assistant'],
    ]);
    expect(bundle.manifest.truncated).toContainEqual({
      path: `${P.transcriptsDir}/${FAKE_SESSION_NEW}.json`,
      reason: 'turns_cut',
      kept: 2,
      total: 4,
    });
  });

  it('cuts long turns, results and files, and keeps at most N memory files, saying each', async () => {
    const { repo, home } = await fixture();
    const bundle = await exportClaudeTransfer(
      options(repo, home, { maxTurnBytes: 10, maxResultBytes: 8, maxMemoryFiles: 2, maxFileBytes: 60 }),
    );
    const transcript = json(bundle.files, `${P.transcriptsDir}/${FAKE_SESSION_NEW}.json`) as ClaudeTranscript;
    expect(transcript.turns[3]).toMatchObject({ text: 'The list a', textTruncated: true });
    const run = json(bundle.files, `${P.workflowsDir}/${FAKE_RUN}/run.json`) as ClaudeWorkflowRun;
    expect(run.agents[0]).toMatchObject({ result: 'list and', resultBytes: 38, resultTruncated: true });
    const memory = [...bundle.files.keys()].filter((name) => name.startsWith('memory/'));
    expect(memory).toEqual(['memory/MEMORY.md', 'memory/feedback_tests_first.md', 'memory/project_rollout.md']);
    expect(Buffer.byteLength(bundle.files.get('memory/MEMORY.md') ?? '')).toBeLessThanOrEqual(60);
    const reasons = new Set(bundle.manifest.truncated.map((cut) => cut.reason));
    expect([...reasons].sort()).toEqual(['file_too_large', 'over_count', 'result_cut', 'turn_cut']);
    expect(bundle.manifest.truncated).toContainEqual({ path: 'memory', reason: 'over_count', kept: 2, total: 4 });
  });

  it('marks the workflow agents done, live and never started, and the run as was running', async () => {
    const { repo, home } = await fixture();
    const run = json(
      (await exportClaudeTransfer(options(repo, home))).files,
      `${P.workflowsDir}/${FAKE_RUN}/run.json`,
    ) as ClaudeWorkflowRun;
    expect(run.agents.map((agent) => [agent.label, agent.state])).toEqual([
      ['api:list', 'done'],
      ['api:create', 'live'],
      ['api:docs', 'never_started'],
    ]);
    expect(run).toMatchObject({ name: 'widget-api', state: 'was_running', script: `workflows/${FAKE_RUN}/script.js` });
  });

  it('leaves out a part Claude Code has none of, and says so in the manifest', async () => {
    const { repo, home } = await fixture();
    const project = path.join(home, 'projects', claudeProjectSlug(repo));
    await rm(path.join(project, 'memory'), { recursive: true });
    await rm(path.join(project, FAKE_SESSION_NEW, 'subagents'), { recursive: true });
    await rm(path.join(home, 'plans', FAKE_PLAN));
    const bundle = await exportClaudeTransfer(options(repo, home));
    expect(bundle.manifest.parts).toMatchObject({ memory: false, workflows: false, plans: false, transcripts: true });
    expect(bundle.manifest.counts).toMatchObject({ memoryFiles: 0, workflowRuns: 0, agents: 0, plans: 0 });
    expect([...bundle.files.keys()].some((name) => /^(memory|workflows|plans)\//.test(name))).toBe(false);
    // The ledger still holds the repo's own LEDGER.md lines.
    expect(bundle.manifest.counts.ledger).toEqual({ done: 2, inProgress: 1, open: 1 });
    claudeTransferManifestSchema.parse(bundle.manifest);
  });
});

describe('the plans the chats name', () => {
  const callLine = (name: string, input: Record<string, unknown>): string =>
    `${JSON.stringify({
      type: 'assistant',
      sessionId: FAKE_SESSION_NEW,
      timestamp: '2026-11-18T12:00:00.000Z',
      message: { id: `m-${name}`, role: 'assistant', content: [{ type: 'tool_use', id: 'x', name, input }] },
    })}\n`;
  const sessionFile = (repo: string, home: string): string =>
    path.join(home, 'projects', claudeProjectSlug(repo), `${FAKE_SESSION_NEW}.jsonl`);

  it('carries the plan a chat edited, scanned, and never opens the one no chat names', async () => {
    const { repo, home } = await fixture();
    // The referenced plan holds a secret; so does the unreferenced one (which must never be read at all).
    await writeFile(path.join(home, 'plans', FAKE_PLAN), `# Rollout\n- [ ] R1 token ${PLANTED_TOKEN}\n`);
    await writeFile(path.join(home, 'plans', 'unrelated-plan.md'), `# Other\n${PLANTED_TOKEN}\n`);
    const bundle = await exportClaudeTransfer(options(repo, home));
    expect([...bundle.files.keys()].filter((name) => name.startsWith(`${P.plansDir}/`))).toEqual([
      `${P.plansDir}/${FAKE_PLAN}`,
    ]);
    const plan = bundle.files.get(`${P.plansDir}/${FAKE_PLAN}`) ?? '';
    expect(plan).toContain(PLANTED_MARKER);
    expect(plan).not.toContain(PLANTED_TOKEN);
    const hits = (json(bundle.files, P.redactions) as ClaudeTransferRedaction[]).map((hit) => hit.path);
    expect(hits).toContain(`${P.plansDir}/${FAKE_PLAN}`);
    expect(hits.some((place) => place.includes('unrelated'))).toBe(false);
    expect(bundle.manifest.plans.map((ref) => ref.original)).toEqual([FAKE_PLAN_PATH]);
  });

  it('carries no plan when no chat names it (a note, or the person writing its path, does not count)', async () => {
    const { repo, home } = await fixture();
    const oldFile = path.join(home, 'projects', claudeProjectSlug(repo), `${FAKE_SESSION_OLD}.jsonl`);
    await writeFile(oldFile, (await readFile(oldFile, 'utf8')).replaceAll('/home/fake/.claude/plans/', '/elsewhere/'));
    const none = await exportClaudeTransfer(options(repo, home));
    expect(none.manifest.counts.plans).toBe(0);
    expect([...none.files.keys()].some((name) => name.startsWith(`${P.plansDir}/`))).toBe(false);
  });

  it('takes a plan named in a Write call or in ExitPlanMode text, and leaves a vanished one out with its reason', async () => {
    const { repo, home } = await fixture();
    await writeFile(path.join(home, 'plans', 'unrelated-plan.md'), '# Now used\n- [ ] U1 step\n');
    const file = sessionFile(repo, home);
    await appendFile(
      file,
      callLine('Write', { file_path: '/home/fake/.claude/plans/unrelated-plan.md', content: 'x' }),
    );
    await appendFile(file, callLine('ExitPlanMode', { plan: 'Plan at /home/fake/.claude/plans/exit-plan.md: step 1' }));
    await appendFile(file, callLine('Read', { file_path: '/home/fake/.claude/plans/gone-plan.md' }));
    const bundle = await exportClaudeTransfer(options(repo, home));
    expect(bundle.manifest.plans.map((ref) => path.posix.basename(ref.path)).sort()).toEqual([
      'exit-plan.md',
      'unrelated-plan.md',
      FAKE_PLAN,
    ]);
    // The ExitPlanMode text is the base of a plan no Write built, and the file is gone: rebuilt, nothing to replay.
    expect(bundle.files.get(`${P.plansDir}/exit-plan.md`)).toBe(
      'Plan at /home/fake/.claude/plans/exit-plan.md: step 1',
    );
    expect(bundle.manifest.plans.find((ref) => ref.path.endsWith('exit-plan.md'))?.rebuilt).toEqual({
      writes: 0,
      editsApplied: 0,
      editsSkipped: 0,
    });
    expect(bundle.manifest.excluded).toContainEqual({
      kind: 'plan',
      id: 'gone-plan.md',
      reason: 'missing',
      pattern: null,
      sourceSlug: null,
    });
    claudeTransferManifestSchema.parse(bundle.manifest);
  });

  it('rebuilds a deleted plan by replaying its Write and Edits, counting the one that no longer matches', async () => {
    const { repo, home } = await fixture();
    const target = '/home/fake/.claude/plans/gone-rebuilt.md';
    const file = sessionFile(repo, home);
    await appendFile(file, callLine('Write', { file_path: target, content: '# Old\nA\nB\nB\n' }));
    await appendFile(
      file,
      callLine('Write', { file_path: target, content: `# Plan\nA\nB\nB\nkey ${PLANTED_TOKEN}\n` }),
    );
    await appendFile(file, callLine('Edit', { file_path: target, old_string: 'A', new_string: 'A2' }));
    await appendFile(
      file,
      callLine('Edit', { file_path: target, old_string: 'B', new_string: 'C', replace_all: true }),
    );
    await appendFile(file, callLine('Edit', { file_path: target, old_string: 'never there', new_string: 'x' }));
    await appendFile(
      file,
      callLine('MultiEdit', {
        file_path: target,
        edits: [
          { old_string: '# Plan', new_string: '# Plan v2' },
          { old_string: 'zzz', new_string: 'y' },
        ],
      }),
    );
    await rm(path.join(home, 'plans', 'gone-rebuilt.md'), { force: true });
    const bundle = await exportClaudeTransfer(options(repo, home));
    const text = bundle.files.get(`${P.plansDir}/gone-rebuilt.md`) ?? '';
    expect(text).toBe(`# Plan v2\nA2\nC\nC\nkey ${PLANTED_MARKER}\n`);
    expect(text).not.toContain(PLANTED_TOKEN);
    expect(bundle.manifest.plans.find((ref) => ref.path.endsWith('gone-rebuilt.md'))?.rebuilt).toEqual({
      writes: 1,
      editsApplied: 3,
      editsSkipped: 2,
    });
    const hits = (json(bundle.files, P.redactions) as ClaudeTransferRedaction[]).map((hit) => hit.path);
    expect(hits).toContain(`${P.plansDir}/gone-rebuilt.md`);
    claudeTransferManifestSchema.parse(bundle.manifest);
  });

  it('--no-plans carries none and says its part is off', async () => {
    const { repo, home } = await fixture();
    const bundle = await exportClaudeTransfer({ ...options(repo, home), plans: false });
    expect(bundle.manifest.counts.plans).toBe(0);
    expect(bundle.manifest.excluded).toContainEqual({
      kind: 'plan',
      id: FAKE_PLAN,
      reason: 'part_off',
      pattern: null,
      sourceSlug: null,
    });
  });

  it('--plans-only holds the plans (and their ledger lines) and nothing else', async () => {
    const { repo, home } = await fixture();
    const bundle = await exportClaudeTransfer({ ...options(repo, home), plansOnly: true });
    const names = [...bundle.files.keys()].filter((name) => name !== P.manifest && name !== P.redactions).sort();
    expect(names).toEqual([P.ledger, `${P.plansDir}/${FAKE_PLAN}`].sort());
    expect(bundle.manifest.parts).toMatchObject({
      memory: false,
      instructions: false,
      workflows: false,
      transcripts: false,
      plans: true,
    });
    expect(bundle.git).toBeNull();
    claudeTransferManifestSchema.parse(bundle.manifest);
  });
});

describe('reading a transcript from its end', () => {
  it('yields every line, last first, across chunk edges and multibyte characters', async () => {
    const dir = await temp();
    const lines = Array.from({ length: 5000 }, (_, i) => `{"n":${String(i)},"t":"ñandú — 你好 ${'x'.repeat(i % 97)}"}`);
    const file = path.join(dir, 's.jsonl');
    await writeFile(file, `${lines.join('\n')}\n`);
    const read: string[] = [];
    for await (const line of linesBackward(file, 4096)) read.push(line);
    expect(read).toEqual([...lines].reverse());
    // Negative control: read forward, the order is not the one returned.
    expect(read[0]).not.toBe(lines[0]);
  });

  it('counts a tool-results-only user line as no turn, and one assistant message over several lines as one', async () => {
    const { repo, home } = await fixture();
    const file = path.join(home, 'projects', claudeProjectSlug(repo), `${FAKE_SESSION_OLD}.jsonl`);
    const at = '2026-11-19T08:00:00.000Z';
    const extra = [
      {
        type: 'user',
        timestamp: at,
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      },
      {
        type: 'assistant',
        timestamp: at,
        message: { id: 'm9', role: 'assistant', content: [{ type: 'text', text: 'Part one.' }] },
      },
      {
        type: 'assistant',
        timestamp: at,
        message: { id: 'm9', role: 'assistant', content: [{ type: 'tool_use', id: 'u', name: 'Bash', input: {} }] },
      },
      { type: 'user', timestamp: at, isMeta: true, message: { role: 'user', content: 'caveat' } },
    ];
    await writeFile(file, `${await readFile(file, 'utf8')}${extra.map((event) => JSON.stringify(event)).join('\n')}\n`);
    const transcript = json(
      (await exportClaudeTransfer(options(repo, home))).files,
      `${P.transcriptsDir}/${FAKE_SESSION_OLD}.json`,
    ) as ClaudeTranscript;
    expect(transcript.totalTurns).toBe(3);
    expect(transcript.turns[2]).toMatchObject({ role: 'assistant', text: 'Part one.', tools: ['Bash'] });
  });
});
