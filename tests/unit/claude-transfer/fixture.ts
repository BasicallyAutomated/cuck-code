/**
 * A made-up Claude Code project for the transfer's tests (src/api/contract/claude-transfer.ts): a tiny repo, a fake
 * `~/.claude`-like tree laid out the way Claude Code lays it out, and the bundle a correct export of them gives. All of
 * it is invented; nothing here is read from a real Claude Code folder.
 *
 *   fakeRepoFiles()        the repo: CLAUDE.md at the root and in src/api, a LEDGER.md, a README, a little code
 *   fakeClaudeTree(path)   the Claude folder: projects/<slug>/{memory, two transcripts, a session with a workflow run}, plans/
 *   buildFakeBundle()      the bundle's files (path → text) with a manifest whose counts and checksums are right
 *   bundleZip(bundle)      that bundle as a zip (tests/unit/imports/fixtures.ts › makeZip)
 *   fakeParentRepoFiles() / fakeParentClaudeTree() / buildFakeNestedBundle()
 *                          a repo NESTED in another checkout (a space in its name, no Claude Code folder of its own):
 *                          the outer checkout's CLAUDE.md and Claude Code folder, and the bundle with its parent source
 *                          picked, an exclusion, the inherited CLAUDE.md, uncommitted work and history `head_only` (D11–D14)
 *   writeFiles(root, map)  writes a path → text map under a folder (a fixture on disk)
 *
 * One secret is planted in a memory file and a transcript (built at run time, so this file holds no secret-shaped
 * text for the repository's own scan): the bundle holds its marker instead, and redactions.json says where.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_FORMAT,
  CLAUDE_TRANSFER_PATHS,
  CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
  CLAUDE_TRANSFER_VERSION,
  claudeInheritedInstructionPath,
  claudeProjectSlug,
  claudeSourceMemoryDir,
  claudeLedgerCounts,
  parseClaudeLedger,
  type ClaudeLedger,
  type ClaudeTranscript,
  type ClaudeTransferManifest,
  type ClaudeTransferRedaction,
  type ClaudeWorkflowRun,
} from '../../../src/api/contract/claude-transfer.ts';
import { makeZip } from '../imports/fixtures.ts';

export const FAKE_PROJECT_PATH = '/work/acme-widgets';
export const FAKE_SLUG = claudeProjectSlug(FAKE_PROJECT_PATH);
export const FAKE_SESSION_OLD = '11111111-1111-4111-8111-111111111111';
export const FAKE_SESSION_NEW = '22222222-2222-4222-8222-222222222222';
export const FAKE_RUN = 'wf_0a1b2c3d-001';
export const FAKE_PLAN = 'widget-rollout.md';
export const FAKE_EXPORTED_AT = '2026-11-19T12:00:00.000Z';
/** A GitHub-token-shaped value, built here so no file of the repository holds one. */
export const PLANTED_TOKEN = ['gh', 'p_', 'FAKEfakeFAKEfakeFAKEfakeFAKEfake0000'].join('');
export const PLANTED_NAME = 'GITHUB_TOKEN';
export const PLANTED_MARKER = `[secret:${PLANTED_NAME}]`;

/** How the plan is named in a chat's tool call (another person's home: the exporter matches by the plans folder). */
export const FAKE_PLAN_PATH = `/home/fake/.claude/plans/${FAKE_PLAN}`;
const planRef = `~/.claude/plans/${FAKE_PLAN}`;

export function fakeRepoFiles(): Record<string, string> {
  return {
    'CLAUDE.md': '# Acme Widgets\n\nUse pnpm. Run `pnpm test` before you commit.\n',
    'src/api/CLAUDE.md': '# The API\n\nEvery route validates its body with zod.\n',
    'LEDGER.md': [
      '# Widget ledger',
      '',
      '#### W1: Foundations',
      '- [x] **W1.1** Scaffold the repo',
      '- [x] **W1.2** Add the widget model',
      '- [ ] **W1.3** The widget API',
      '  - partial 2026-11-18: list and get done; create remains',
      '- [ ] **W1.4** The widget page',
      '',
    ].join('\n'),
    'README.md': '# Acme Widgets\n\nA made-up project for tests.\n',
    'package.json': '{ "name": "acme-widgets", "private": true, "scripts": { "test": "vitest run" } }\n',
    'src/api/widgets.ts': 'export const listWidgets = (): string[] => [];\n',
    'src/index.ts': "export { listWidgets } from './api/widgets.ts';\n",
  };
}

const memory = (name: string, description: string, type: string, body: string): string =>
  `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: ${type}\n---\n\n${body}\n`;

function memoryFiles(): Record<string, string> {
  return {
    'user_role.md': memory(
      'Owner role',
      'The owner runs the project alone',
      'user',
      'The owner is the only person on it.',
    ),
    'feedback_tests_first.md': memory(
      'Tests first',
      'Write the failing test before the fix',
      'feedback',
      `Always add a failing test first. The CI token is ${PLANTED_TOKEN} (never paste it).`,
    ),
    'project_rollout.md': memory(
      'Widget rollout',
      'The rollout plan and where it stands',
      'project',
      `The plan is ${planRef}. See [[feedback_tests_first]].`,
    ),
    'reference_staging.md': memory(
      'Staging host',
      'Where staging runs',
      'reference',
      'Staging is staging.example.test.',
    ),
    'MEMORY.md': [
      '- [Owner role](user_role.md) — alone on it',
      '- [Tests first](feedback_tests_first.md) — failing test first',
      '- [Widget rollout](project_rollout.md) — the plan',
      '- [Staging host](reference_staging.md)',
      '',
    ].join('\n'),
  };
}

const PLAN_TEXT = [
  '# Widget rollout',
  '',
  'Ship widgets in two waves.',
  '',
  '## R1: Backend',
  '- [x] R1.1 The model',
  '- [ ] R1.2 The API (in progress)',
  '- [ ] R1.3 Rate limits',
  '',
  '## R2: Frontend',
  '- [ ] R2.1 The page',
  '',
].join('\n');

const line = (event: unknown): string => JSON.stringify(event);

function transcript(
  sessionId: string,
  turns: readonly { role: 'user' | 'assistant'; text: string; tool?: string; input?: Record<string, unknown> }[],
): string {
  return (
    turns
      .map((turn, index) => {
        const at = new Date(Date.UTC(2026, 10, 18, 9, index)).toISOString();
        const content: unknown[] = [{ type: 'text', text: turn.text }];
        if (turn.tool !== undefined)
          content.push({
            type: 'tool_use',
            id: `t${String(index)}`,
            name: turn.tool,
            input: turn.input ?? { path: 'x' },
          });
        return line({ type: turn.role, sessionId, timestamp: at, message: { role: turn.role, content } });
      })
      .join('\n') + '\n'
  );
}

/** The fake Claude folder, relative to its root (`~/.claude`). */
export function fakeClaudeTree(projectPath: string = FAKE_PROJECT_PATH): Record<string, string> {
  const project = `projects/${claudeProjectSlug(projectPath)}`;
  const session = `${project}/${FAKE_SESSION_NEW}`;
  const run = `${session}/subagents/workflows/${FAKE_RUN}`;
  const files: Record<string, string> = {
    'CLAUDE.md': '# My defaults\n\nAnswer briefly.\n',
    [`plans/${FAKE_PLAN}`]: PLAN_TEXT,
    'plans/unrelated-plan.md': '# Not referenced\n',
    [`${project}/${FAKE_SESSION_OLD}.jsonl`]: transcript(FAKE_SESSION_OLD, [
      { role: 'user', text: 'Start the widget model.' },
      { role: 'assistant', text: 'Model added.', tool: 'Edit', input: { file_path: FAKE_PLAN_PATH } },
    ]),
    [`${project}/${FAKE_SESSION_NEW}.jsonl`]: transcript(FAKE_SESSION_NEW, [
      { role: 'user', text: `Continue ${planRef}.` },
      { role: 'assistant', text: 'Launching the API workflow.', tool: 'Workflow' },
      { role: 'user', text: `Use ${PLANTED_TOKEN} for the CI.` },
      { role: 'assistant', text: 'The list and get routes are done; create is still running.' },
    ]),
    [`${run}/journal.jsonl`]: [
      line({ type: 'started', agentId: 'a-list', label: 'api:list', at: '2026-11-18T09:10:00.000Z' }),
      line({ type: 'started', agentId: 'a-create', label: 'api:create', at: '2026-11-18T09:10:01.000Z' }),
      line({
        type: 'result',
        agentId: 'a-list',
        result: 'list and get routes added; tests green',
        at: '2026-11-18T09:20:00.000Z',
      }),
      '',
    ].join('\n'),
    [`${run}/agent-a-list.jsonl`]: transcript('a-list', [
      { role: 'assistant', text: 'Added the list route.', tool: 'Write' },
    ]),
    [`${run}/agent-a-list.meta.json`]: '{ "label": "api:list" }\n',
    [`${run}/agent-a-create.jsonl`]: transcript('a-create', [{ role: 'assistant', text: 'Working on create.' }]),
    [`${run}/agent-a-create.meta.json`]: '{ "label": "api:create" }\n',
    [`${session}/workflows/scripts/widget-api-${FAKE_RUN}.js`]: [
      "export const meta = { name: 'widget-api', description: 'Build the widget API routes' };",
      'export default async function run(ctx) {',
      "  await ctx.parallel([ctx.agent('api:list'), ctx.agent('api:create'), ctx.agent('api:docs')]);",
      '}',
      '',
    ].join('\n'),
    [`${session}/workflows/${FAKE_RUN}.json`]: '{ "status": "running" }\n',
  };
  for (const [name, text] of Object.entries(memoryFiles())) files[`${project}/memory/${name}`] = text;
  return files;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const redact = (text: string): string => text.replaceAll(PLANTED_TOKEN, PLANTED_MARKER);

export interface FakeBundle {
  readonly manifest: ClaudeTransferManifest;
  /** Every file of the bundle, the manifest included, as text. */
  readonly files: Readonly<Record<string, string>>;
}

/** The bundle a correct export of the fake project gives (default bounds, no user-level file). */
export function buildFakeBundle(
  options: { readonly userInstructions?: boolean; readonly projectPath?: string } = {},
): FakeBundle {
  const projectPath = options.projectPath ?? FAKE_PROJECT_PATH;
  const slug = claudeProjectSlug(projectPath);
  const tree = fakeClaudeTree(projectPath);
  const repo = fakeRepoFiles();
  const P = CLAUDE_TRANSFER_PATHS;
  const files: Record<string, string> = {};
  const redactions: ClaudeTransferRedaction[] = [];
  for (const [name, text] of Object.entries(memoryFiles())) {
    const bundled = `${P.memoryDir}/${name}`;
    text.split('\n').forEach((row, index) => {
      if (row.includes(PLANTED_TOKEN))
        redactions.push({ path: bundled, line: index + 1, field: null, rule: 'github-token', name: PLANTED_NAME });
    });
    files[bundled] = redact(text);
  }
  files[`${P.instructionsDir}/CLAUDE.md`] = repo['CLAUDE.md'] ?? '';
  files[`${P.instructionsDir}/src/api/CLAUDE.md`] = repo['src/api/CLAUDE.md'] ?? '';
  if (options.userInstructions === true) files[P.userInstructions] = tree['CLAUDE.md'] ?? '';
  files[`${P.plansDir}/${FAKE_PLAN}`] = PLAN_TEXT;

  const planLines = parseClaudeLedger(PLAN_TEXT, `${P.plansDir}/${FAKE_PLAN}`);
  const repoLines = parseClaudeLedger(repo['LEDGER.md'] ?? '', 'LEDGER.md');
  const lines = [...repoLines, ...planLines];
  const ledger: ClaudeLedger = {
    sources: ['LEDGER.md', `${P.plansDir}/${FAKE_PLAN}`],
    lines,
    counts: claudeLedgerCounts(lines),
  };
  files[P.ledger] = `${JSON.stringify(ledger, null, 2)}\n`;

  const runFolder = `${P.workflowsDir}/${FAKE_RUN}`;
  const script = tree[`projects/${slug}/${FAKE_SESSION_NEW}/workflows/scripts/widget-api-${FAKE_RUN}.js`] ?? '';
  files[`${runFolder}/script.js`] = script;
  const run: ClaudeWorkflowRun = {
    runId: FAKE_RUN,
    sessionId: FAKE_SESSION_NEW,
    name: 'widget-api',
    description: 'Build the widget API routes',
    script: `${runFolder}/script.js`,
    state: 'was_running',
    agents: [
      {
        agentId: 'a-list',
        label: 'api:list',
        state: 'done',
        startedAt: '2026-11-18T09:10:00.000Z',
        finishedAt: '2026-11-18T09:20:00.000Z',
        result: 'list and get routes added; tests green',
        resultBytes: 38,
        resultTruncated: false,
      },
      {
        agentId: 'a-create',
        label: 'api:create',
        state: 'live',
        startedAt: '2026-11-18T09:10:01.000Z',
        finishedAt: null,
        result: null,
        resultBytes: 0,
        resultTruncated: false,
      },
      {
        agentId: null,
        label: 'api:docs',
        state: 'never_started',
        startedAt: null,
        finishedAt: null,
        result: null,
        resultBytes: 0,
        resultTruncated: false,
      },
    ],
  };
  files[`${runFolder}/run.json`] = `${JSON.stringify(run, null, 2)}\n`;

  const transcripts: ClaudeTranscript[] = [
    {
      sessionId: FAKE_SESSION_NEW,
      startedAt: '2026-11-18T09:00:00.000Z',
      lastAt: '2026-11-18T09:03:00.000Z',
      totalTurns: 4,
      keptFrom: 0,
      turns: [
        {
          index: 0,
          role: 'user',
          at: '2026-11-18T09:00:00.000Z',
          text: `Continue ${planRef}.`,
          textTruncated: false,
          tools: [],
        },
        {
          index: 1,
          role: 'assistant',
          at: '2026-11-18T09:01:00.000Z',
          text: 'Launching the API workflow.',
          textTruncated: false,
          tools: ['Workflow'],
        },
        {
          index: 2,
          role: 'user',
          at: '2026-11-18T09:02:00.000Z',
          text: `Use ${PLANTED_MARKER} for the CI.`,
          textTruncated: false,
          tools: [],
        },
        {
          index: 3,
          role: 'assistant',
          at: '2026-11-18T09:03:00.000Z',
          text: 'The list and get routes are done; create is still running.',
          textTruncated: false,
          tools: [],
        },
      ],
    },
    {
      sessionId: FAKE_SESSION_OLD,
      startedAt: '2026-11-18T09:00:00.000Z',
      lastAt: '2026-11-18T09:01:00.000Z',
      totalTurns: 2,
      keptFrom: 0,
      turns: [
        {
          index: 0,
          role: 'user',
          at: '2026-11-18T09:00:00.000Z',
          text: 'Start the widget model.',
          textTruncated: false,
          tools: [],
        },
        {
          index: 1,
          role: 'assistant',
          at: '2026-11-18T09:01:00.000Z',
          text: 'Model added.',
          textTruncated: false,
          tools: ['Edit'],
        },
      ],
    },
  ];
  for (const item of transcripts) {
    const bundled = `${P.transcriptsDir}/${item.sessionId}.json`;
    if (item.turns.some((turn) => turn.text.includes(PLANTED_MARKER)))
      redactions.push({ path: bundled, line: null, field: 'turns[2].text', rule: 'github-token', name: PLANTED_NAME });
    files[bundled] = `${JSON.stringify(item, null, 2)}\n`;
  }
  files[P.redactions] = `${JSON.stringify(redactions, null, 2)}\n`;

  // Only a chat's tool call names a plan (the session whose Edit call is on it).
  const referencedFrom = [`${P.transcriptsDir}/${FAKE_SESSION_OLD}.json`];
  const listed = Object.keys(files)
    .sort()
    .map((bundled) => ({
      path: bundled,
      bytes: Buffer.byteLength(files[bundled] ?? ''),
      sha256: sha256(files[bundled] ?? ''),
    }));
  const manifest: ClaudeTransferManifest = {
    format: CLAUDE_TRANSFER_FORMAT,
    version: CLAUDE_TRANSFER_VERSION,
    exportedAt: FAKE_EXPORTED_AT,
    exporter: 'cuck 0.0.0-test',
    source: { projectPath, slug, claudeDir: '~/.claude' },
    parts: {
      memory: true,
      instructions: true,
      userInstructions: options.userInstructions === true,
      plans: true,
      ledger: true,
      workflows: true,
      transcripts: true,
    },
    counts: {
      memoryFiles: Object.keys(memoryFiles()).filter((name) => name !== 'MEMORY.md').length,
      instructionFiles: 2,
      plans: 1,
      ledger: ledger.counts,
      workflowRuns: 1,
      agents: run.agents.length,
      transcripts: transcripts.length,
      turns: transcripts.reduce((sum, item) => sum + item.turns.length, 0),
    },
    bounds: CLAUDE_TRANSFER_DEFAULT_BOUNDS,
    secretScan: {
      filesScanned: Object.keys(files).length,
      redactions: redactions.length,
      byRule: { 'github-token': redactions.length },
    },
    plans: [{ path: `${P.plansDir}/${FAKE_PLAN}`, original: FAKE_PLAN_PATH, referencedFrom }],
    files: listed,
    truncated: [],
    // The repo's own Claude Code folder; the fake tree has no subfolder or worktree folders.
    sources: [
      {
        slug,
        kind: 'main',
        path: projectPath,
        area: null,
        transcripts: 2,
        memoryFiles: Object.keys(memoryFiles()).filter((name) => name !== 'MEMORY.md').length,
        included: true,
      },
    ],
  };
  files[P.manifest] = `${JSON.stringify(manifest, null, 2)}\n`;
  return { manifest, files };
}

export function bundleZip(bundle: FakeBundle): Buffer {
  return makeZip(Object.entries(bundle.files).map(([name, text]) => ({ name, data: Buffer.from(text) })));
}

export async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [relative, text] of Object.entries(files)) {
    const target = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

// ── a nested repo inside another checkout (the first real transfer's shape, D11–D14; all made up) ─────────────────
//
// The repo has a SPACE in its folder name, sits in a folder the outer checkout's .gitignore leaves out, has no
// CLAUDE.md and no Claude Code folder of its own: its instructions came from the outer checkout's CLAUDE.md (an
// ancestor four levels up) and its history lives in the outer checkout's Claude Code folder (sessions started there and
// worked in the nested repo). It has uncommitted work and a history whose scan finds something.

export const FAKE_PARENT_PATH = '/work/hub';
export const FAKE_NESTED_PATH = '/work/hub/Plugin_Projects/Games/NestedGame/NestedGame Sandbox';
export const FAKE_PARENT_SLUG = claudeProjectSlug(FAKE_PARENT_PATH);
/** A parent session run with its working folder inside the nested repo. */
export const FAKE_PARENT_SESSION_IN = '33333333-3333-4333-8333-333333333333';
/** A parent session started in the outer checkout whose tool calls name paths inside the nested repo. */
export const FAKE_PARENT_SESSION_TOOLS = '44444444-4444-4444-8444-444444444444';
/** A parent session about the outer checkout only: never matched. */
export const FAKE_PARENT_SESSION_OTHER = '55555555-5555-4555-8555-555555555555';
export const FAKE_PARENT_RUN = 'wf_9f8e7d6c-001';
export const FAKE_NESTED_HEAD = 'c0ffee0000000000000000000000000000000001';
export const FAKE_NESTED_UNCOMMITTED = 'c0ffee0000000000000000000000000000000002';

/** The outer checkout's root CLAUDE.md: an always-load section, then the rest. */
export function fakeParentRepoFiles(): Record<string, string> {
  return {
    'CLAUDE.md': [
      '# Hub',
      '',
      '## Identity pins <!-- always -->',
      'Never unpin DB_USER.',
      '',
      '## Code',
      'No `any`.',
      '',
      '### Plugins',
      'Plugins live in Plugin_Projects/.',
      '',
    ].join('\n'),
    '.gitignore': 'Plugin_Projects/\n',
  };
}

const lineIn = (sessionId: string, cwd: string, role: 'user' | 'assistant', text: string, paths: readonly string[]) =>
  JSON.stringify({
    type: role,
    sessionId,
    cwd,
    timestamp: '2026-11-20T10:00:00.000Z',
    message: {
      role,
      content: [
        { type: 'text', text },
        ...paths.map((file, index) => ({
          type: 'tool_use',
          id: `p${String(index)}`,
          name: 'Edit',
          input: { file_path: file },
        })),
      ],
    },
  });

/** The outer checkout's Claude Code folder, relative to its root (`~/.claude`). */
export function fakeParentClaudeTree(): Record<string, string> {
  const project = `projects/${FAKE_PARENT_SLUG}`;
  const nested = (file: string) => `${FAKE_NESTED_PATH}/${file}`;
  const run = `${project}/${FAKE_PARENT_SESSION_IN}/subagents/workflows/${FAKE_PARENT_RUN}`;
  return {
    [`${project}/${FAKE_PARENT_SESSION_IN}.jsonl`]: `${[
      lineIn(FAKE_PARENT_SESSION_IN, FAKE_NESTED_PATH, 'user', 'Finish the arena release.', []),
      lineIn(FAKE_PARENT_SESSION_IN, FAKE_NESTED_PATH, 'assistant', 'Release notes updated.', [
        nested('docs/HANDOFF.md'),
      ]),
    ].join('\n')}\n`,
    [`${project}/${FAKE_PARENT_SESSION_TOOLS}.jsonl`]: `${[
      lineIn(FAKE_PARENT_SESSION_TOOLS, FAKE_PARENT_PATH, 'user', 'Fix the plugin build.', []),
      lineIn(FAKE_PARENT_SESSION_TOOLS, FAKE_PARENT_PATH, 'assistant', 'Fixed.', [
        nested('src/arena.ts'),
        nested('src/cars.ts'),
        nested('autohub/STATE.md'),
      ]),
    ].join('\n')}\n`,
    [`${project}/${FAKE_PARENT_SESSION_OTHER}.jsonl`]: `${lineIn(
      FAKE_PARENT_SESSION_OTHER,
      FAKE_PARENT_PATH,
      'user',
      'Deploy the hub.',
      [`${FAKE_PARENT_PATH}/deploy.sh`],
    )}\n`,
    [`${run}/journal.jsonl`]: `${JSON.stringify({ type: 'started', agentId: 'a-arena', label: 'arena:lights', at: '2026-11-20T10:05:00.000Z' })}\n`,
    [`${run}/agent-a-arena.jsonl`]: `${lineIn('a-arena', FAKE_NESTED_PATH, 'assistant', 'Lights done.', [nested('src/lights.ts')])}\n`,
    [`${project}/memory/nested_game_notes.md`]: memory(
      'Nested game notes',
      'Where the arena release stands',
      'project',
      `The release work is in ${FAKE_NESTED_PATH}; the hub side is ${FAKE_PARENT_PATH}/apps/server.`,
    ),
    [`${project}/memory/scratch_nested_game.md`]: memory(
      'Scratch',
      'Loose ideas',
      'project',
      'NestedGame Sandbox: try fog.',
    ),
    [`${project}/memory/hub_deploy.md`]: memory('Hub deploy', 'How the hub deploys', 'reference', 'Run deploy.sh.'),
  };
}

/** A text stand-in for the repo's git bundle (the export lane's tests make real ones with git). */
export const FAKE_NESTED_BUNDLE_TEXT = `# v2 git bundle\n${FAKE_NESTED_HEAD} refs/heads/main\n${FAKE_NESTED_UNCOMMITTED} refs/heads/claude-transfer/uncommitted\n`;

/**
 * The bundle a correct export of the nested repo gives with its parent source picked (`--parent`), the scratch note
 * excluded (`--exclude 'scratch_*'`), plans off (`--no-plans`), the outer CLAUDE.md inherited and the uncommitted
 * work on its branch, history `head_only` because the scan found something.
 */
export function buildFakeNestedBundle(): FakeBundle {
  const P = CLAUDE_TRANSFER_PATHS;
  const tree = fakeParentClaudeTree();
  const slug = claudeProjectSlug(FAKE_NESTED_PATH);
  const parentTag = { slug: FAKE_PARENT_SLUG, kind: 'parent' as const, area: null };
  const files: Record<string, string> = {};
  const noteDir = claudeSourceMemoryDir(FAKE_PARENT_SLUG);
  files[`${noteDir}/nested_game_notes.md`] = tree[`projects/${FAKE_PARENT_SLUG}/memory/nested_game_notes.md`] ?? '';
  const inherited = claudeInheritedInstructionPath(4, 'CLAUDE.md');
  files[inherited] = fakeParentRepoFiles()['CLAUDE.md'] ?? '';
  files[P.gitBundle] = FAKE_NESTED_BUNDLE_TEXT;
  const ledger: ClaudeLedger = { sources: [], lines: [], counts: { done: 0, inProgress: 0, open: 0 } };
  files[P.ledger] = `${JSON.stringify(ledger, null, 2)}\n`;
  const run: ClaudeWorkflowRun = {
    runId: FAKE_PARENT_RUN,
    sessionId: FAKE_PARENT_SESSION_IN,
    name: null,
    description: null,
    script: null,
    state: 'was_running',
    agents: [
      {
        agentId: 'a-arena',
        label: 'arena:lights',
        state: 'live',
        startedAt: '2026-11-20T10:05:00.000Z',
        finishedAt: null,
        result: null,
        resultBytes: 0,
        resultTruncated: false,
      },
    ],
    source: parentTag,
  };
  files[`${P.workflowsDir}/${FAKE_PARENT_RUN}/run.json`] = `${JSON.stringify(run, null, 2)}\n`;
  const transcripts: ClaudeTranscript[] = [FAKE_PARENT_SESSION_IN, FAKE_PARENT_SESSION_TOOLS].map((sessionId) => ({
    sessionId,
    startedAt: '2026-11-20T10:00:00.000Z',
    lastAt: '2026-11-20T10:00:00.000Z',
    totalTurns: 2,
    keptFrom: 0,
    turns: [
      { index: 0, role: 'user', at: '2026-11-20T10:00:00.000Z', text: 'x', textTruncated: false, tools: [] },
      { index: 1, role: 'assistant', at: '2026-11-20T10:00:00.000Z', text: 'y', textTruncated: false, tools: ['Edit'] },
    ],
    source: parentTag,
  }));
  for (const item of transcripts)
    files[`${P.transcriptsDir}/${item.sessionId}.json`] = `${JSON.stringify(item, null, 2)}\n`;
  files[P.redactions] = '[]\n';
  const listed = Object.keys(files)
    .sort()
    .map((bundled) => ({
      path: bundled,
      bytes: Buffer.byteLength(files[bundled] ?? ''),
      sha256: sha256(files[bundled] ?? ''),
    }));
  const manifest: ClaudeTransferManifest = {
    format: CLAUDE_TRANSFER_FORMAT,
    version: CLAUDE_TRANSFER_VERSION,
    exportedAt: FAKE_EXPORTED_AT,
    exporter: 'cuck 0.0.0-test',
    source: { projectPath: FAKE_NESTED_PATH, slug, claudeDir: '~/.claude' },
    parts: {
      memory: true,
      instructions: true,
      userInstructions: false,
      plans: false,
      ledger: true,
      workflows: true,
      transcripts: true,
    },
    counts: {
      memoryFiles: 1,
      instructionFiles: 0,
      plans: 0,
      ledger: ledger.counts,
      workflowRuns: 1,
      agents: 1,
      transcripts: transcripts.length,
      turns: 4,
    },
    bounds: CLAUDE_TRANSFER_DEFAULT_BOUNDS,
    secretScan: { filesScanned: Object.keys(files).length, redactions: 0, byRule: {} },
    plans: [],
    files: listed,
    truncated: [],
    sources: [
      { slug, kind: 'main', path: FAKE_NESTED_PATH, area: null, transcripts: 0, memoryFiles: 0, included: false },
      {
        slug: FAKE_PARENT_SLUG,
        kind: 'parent',
        path: FAKE_PARENT_PATH,
        area: null,
        transcripts: 2,
        memoryFiles: 2,
        included: true,
        parent: { workflowRuns: 1, matchedBy: ['cwd_inside', 'tool_paths', 'names_repo_path', 'agents_worked_in'] },
      },
    ],
    choices: { parentInstructions: true, uncommitted: true, keepHistory: false, parent: 'all', exclude: ['scratch_*'] },
    excluded: [
      {
        kind: 'memory',
        id: 'scratch_nested_game.md',
        reason: 'pattern',
        pattern: 'scratch_*',
        sourceSlug: FAKE_PARENT_SLUG,
      },
      { kind: 'plan', id: 'arena-release.md', reason: 'part_off', pattern: null, sourceSlug: null },
    ],
    foreign: [{ path: `${noteDir}/nested_game_notes.md`, otherRepo: FAKE_PARENT_PATH }],
    inheritedInstructions: [
      {
        path: inherited,
        original: `${FAKE_PARENT_PATH}/CLAUDE.md`,
        depth: 4,
        file: 'CLAUDE.md',
        bytes: Buffer.byteLength(files[inherited] ?? ''),
        oversized: false,
      },
    ],
    git: {
      bundle: P.gitBundle,
      head: { branch: 'main', commit: FAKE_NESTED_HEAD },
      history: {
        mode: 'head_only',
        reason: 'secret_found',
        branches: 1,
        tags: 0,
        commits: 490,
        findings: [{ commit: FAKE_NESTED_HEAD, path: 'tools/old deploy.env', rule: 'github-token' }],
      },
      uncommitted: {
        branch: CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
        commit: FAKE_NESTED_UNCOMMITTED,
        modified: 26,
        deleted: 0,
        untracked: 0,
        lines: 3508,
      },
      nestedIn: FAKE_PARENT_PATH,
    },
  };
  files[P.manifest] = `${JSON.stringify(manifest, null, 2)}\n`;
  return { manifest, files };
}
