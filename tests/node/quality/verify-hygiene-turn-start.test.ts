/**
 * Lane HYGIENE's proof that the diff cap and the duplication check measure the TURN's change (A5.49;
 * packages/agent-runtime/src/checks/diff-lines.ts), on real turns over a REAL Node tool host, a real git repository
 * and the git checkpoint store (the turn's start snapshot, `refs/cuck/checkpoints/<session>/<n>`):
 *
 *  1. a 600-line file written by a SHELL command (no edit tool, so no `changedPaths`) is over the cap;
 *  2. a helper copied with `sed` from the shell is reported as a copy, with the helper named;
 *  3. work the person left uncommitted before the turn (a dirty tracked file, an untracked file) is not the agent's: a
 *     one-line change on top of it passes;
 *  4. committing during the turn does not take lines out of the count (`git commit -am wip` is no way out).
 *
 * The built-in control: the same turns with no checkpoint port measure as before round two's fix (the files the edit
 * tools named, against HEAD): 1 and 2 pass unseen, 3 fails on the person's work.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  inProcessToolHost,
  type CheckpointPort,
  type ModeCeiling,
  type SurfaceProfile,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import { QUALITY_ALL_OFF, qualityHooks, type QualitySwitches } from '@cuckcode/agent-runtime/quality';
import { done, fakePorts, manualClock, scriptedModel, type ScriptedReply } from '@cuckcode/agent-runtime/testing';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { jsonSchemaOf, person, strings } from '../../unit/agent-runtime/support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['fixture'], maxStepsPerTurn: 12 };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };
const signal = new AbortController().signal;

const RANGE_HELPER = `/** Parses "a-b" into a range. */
export function parseRange(text: string): { start: number; end: number } | null {
  const match = /^(\\d+)-(\\d+)$/.exec(text.trim());
  if (match === null) return null;
  const start = Number.parseInt(match[1] ?? '', 10);
  const end = Number.parseInt(match[2] ?? '', 10);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  if (end < start) return { start: end, end: start };
  return { start, end };
}
`;

const REPO: Readonly<Record<string, string>> = {
  'README.md': '# Fixture\n',
  'packages/core/src/range.ts': RANGE_HELPER,
};

const lines = (count: number, make: (n: number) => string): string =>
  `${Array.from({ length: count }, (_, n) => make(n)).join('\n')}\n`;

/** The tools a turn's model calls: a whole-file write (an edit), a shell command, a commit. */
const fixtureTools = defineToolSet('fixture', ({ ports }) => [
  defineTool({
    name: 'fixture_write',
    description: 'Writes a whole file.',
    input: strings('path', 'content'),
    inputJsonSchema: { type: 'object' },
    readOnly: false,
    effect: 'edit',
    tier: 1,
    target: (input) => input.path,
    async execute(context, input) {
      const result = await ports.toolHost?.call(
        { tool: 'fs.write', input: { path: input.path, content: input.content } },
        { signal: context.signal },
      );
      return result?.ok === true ? { ok: true, value: 'written' } : { ok: false, reason: 'failed', message: 'no' };
    },
  }),
  defineTool({
    name: 'fixture_shell',
    description: 'Runs a shell command.',
    input: strings('command'),
    inputJsonSchema: { type: 'object' },
    readOnly: false,
    effect: 'execute',
    tier: 1,
    target: (input) => input.command,
    async execute(context, input) {
      const result = await ports.toolHost?.call(
        { tool: 'cmd.run', input: { command: input.command } },
        { signal: context.signal },
      );
      return result?.ok === true && result.output.exitCode === 0
        ? { ok: true, value: 'ran' }
        : { ok: false, reason: 'failed', message: JSON.stringify(result) };
    },
  }),
  defineTool({
    name: 'fixture_commit',
    description: 'Commits everything.',
    input: strings('message'),
    inputJsonSchema: { type: 'object' },
    readOnly: false,
    effect: 'vcs',
    tier: 1,
    target: (input) => input.message,
    async execute(context, input) {
      const result = await ports.toolHost?.call(
        { tool: 'git.commit', input: { message: input.message } },
        { signal: context.signal },
      );
      return result?.ok === true ? { ok: true, value: 'committed' } : { ok: false, reason: 'failed', message: 'no' };
    },
  }),
]);

/** The runtime's checkpoint port over the host's git store (what server/features/git/checkpoint-port.ts does). */
function checkpointsOf(host: ToolHostPort): CheckpointPort {
  return {
    async create(request) {
      const made = await host.call({ tool: 'checkpoint.create', input: { label: request.label } }, { signal });
      if (!made.ok) throw new Error(made.error.message);
      return { ...made.output, sessionId: request.sessionId, files: made.output.files.map((file) => file.path) };
    },
    async restore() {
      return Promise.resolve({ restored: [], deleted: [] });
    },
    async list(sessionId) {
      const listed = await host.call({ tool: 'checkpoint.list', input: {} }, { signal });
      if (!listed.ok) throw new Error(listed.error.message);
      return listed.output.checkpoints.map((cp) => ({ ...cp, sessionId, files: cp.files.map((file) => file.path) }));
    },
  };
}

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const git = (root: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });

type Call =
  | { readonly tool: 'fixture_write'; readonly path: string; readonly content: string }
  | { readonly tool: 'fixture_shell'; readonly command: string }
  | { readonly tool: 'fixture_commit'; readonly message: string };

interface Turned {
  readonly status: string;
  readonly error: string | null;
  readonly told: readonly string[];
}

/** One turn on a fresh repository with `before` left uncommitted by the person; `starts` false: no checkpoints. */
async function turn(
  calls: readonly Call[],
  switches: QualitySwitches,
  options: { readonly before?: Readonly<Record<string, string>>; readonly starts?: boolean } = {},
): Promise<Turned> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-hyg-start-'));
  roots.push(root);
  for (const [name, content] of Object.entries(REPO)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), content);
  }
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'Person');
  git(root, 'config', 'user.email', 'person@example.invalid');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  for (const [name, content] of Object.entries(options.before ?? {})) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), content);
  }
  const host = await createNodeToolHost({
    root,
    permissions: { mode: 'bypass', allowBypass: true, ask: () => Promise.resolve('allow_once') },
    checkpoints: { sessionId: 'hyg' },
    lsp: false,
    enforce: false,
  });
  const toolHost = inProcessToolHost(host);
  const first: ScriptedReply = [
    { type: 'text.delta', text: 'Working.' },
    ...calls.map((call, at) => {
      const { tool, ...input } = call;
      return { type: 'tool_use', id: `c${String(at)}`, name: tool, input } as const;
    }),
    done('tool_use'),
  ];
  const end: ScriptedReply = [{ type: 'text.delta', text: 'Done.' }, done('end_turn')];
  const model = scriptedModel([first, end, end, end, end, end]);
  const ports = fakePorts({
    model,
    toolHost,
    clock: manualClock(1_000),
    ...(options.starts === false ? {} : { checkpoints: checkpointsOf(toolHost) }),
  });
  const runtime = createRuntime(ports, PROFILE, {
    jsonSchemaOf,
    extraToolSets: [fixtureTools],
    system: () => 'You are the agent.',
    quality: qualityHooks({ switches: () => Promise.resolve(switches) }),
  });
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
  const result = await runtime.runTurn(session.id, 'make the change', person(), signal);
  const told = model.requests.slice(1).flatMap((request) => {
    const last = request.messages.at(-1);
    return last?.role === 'user' ? last.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])) : [];
  });
  await host.dispose();
  return { status: result.status, error: result.error, told };
}

const only = (key: keyof QualitySwitches): QualitySwitches => ({ ...QUALITY_ALL_OFF, [key]: true });

const SHELL_600 = 'for i in $(seq 1 600); do echo "export const shell$i = $i * 2;"; done > packages/core/src/shell.ts';

describe('the diff cap and duplication measure the turn from its start', () => {
  it('1. a 600-line file a shell command wrote is over the cap (and unseen with no start snapshot)', async () => {
    const shelled = await turn([{ tool: 'fixture_shell', command: SHELL_600 }], only('diffCap'));
    expect(shelled.status).toBe('interrupted');
    expect(shelled.error).toBe('not done: diff-size: 600 changed lines, over the cap of 400');
    expect(shelled.told[0]).toContain('git checkout refs/cuck/checkpoints/hyg/1 -- <files>');
    expect(shelled.told[0]).toContain('committing does not shrink it');
    const unseen = await turn([{ tool: 'fixture_shell', command: SHELL_600 }], only('diffCap'), { starts: false });
    expect(unseen.status).toBe('done');
  });

  it('2. a helper copied from the shell is reported with the helper named', async () => {
    const copy = "mkdir -p server && sed 's/parseRange/readSpan/' packages/core/src/range.ts > server/span.ts";
    const copied = await turn([{ tool: 'fixture_shell', command: copy }], only('duplication'));
    expect(copied.error).toBe('not done: duplication: 1 copied block');
    expect(copied.told[0]).toContain('repeats parseRange (packages/core/src/range.ts:3-9)');
    const unseen = await turn([{ tool: 'fixture_shell', command: copy }], only('duplication'), { starts: false });
    expect(unseen.status).toBe('done');
  });

  it("3. the person's uncommitted work is not the agent's: one line on top of it passes", async () => {
    const wip = lines(450, (n) => `export const wip${String(n)} = ${String(n)};`);
    const before = {
      'packages/core/src/wip.ts': wip,
      'README.md': `# Fixture\n${lines(300, (n) => `- ${String(n)}`)}`,
    };
    const oneLine = [
      { tool: 'fixture_write', path: 'packages/core/src/wip.ts', content: `${wip}export const x = 1;\n` },
    ] as const;
    const mine = await turn(oneLine, only('diffCap'), { before });
    expect(mine.status).toBe('done');
    // The control: measured against HEAD (no start snapshot), the person's 450 lines are counted as the agent's.
    const blamed = await turn(oneLine, only('diffCap'), { before, starts: false });
    expect(blamed.error).toMatch(/^not done: diff-size: 451 changed lines/);
    expect(blamed.told[0]).toContain('never revert or commit work that is not yours');
  });

  it('4. committing during the turn does not take its lines out of the count', async () => {
    const committed = await turn(
      [
        {
          tool: 'fixture_write',
          path: 'packages/core/src/big.ts',
          content: lines(600, (n) => `export const b${String(n)} = 1;`),
        },
        { tool: 'fixture_commit', message: 'wip' },
      ],
      only('diffCap'),
    );
    expect(committed.error).toBe('not done: diff-size: 600 changed lines, over the cap of 400');
  });
});
