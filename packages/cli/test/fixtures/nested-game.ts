/**
 * A Nested-game-shaped FIXTURE for the transfer's D11–D16 proofs (the first real transfer, measured 2026-11-21; never the
 * real folders): under a temp folder standing in for the person's home,
 *
 *   home/dev/autohub/                                   a git repo, `.gitignore` excludes Plugin_Projects/, a root
 *                                                       CLAUDE.md over 160k characters (its Don'ts past the cut)
 *   home/dev/autohub/Plugin_Projects/Games/NestedGame/Nested Game/
 *                                                       its OWN git repo (a space in the name), a few commits, 3
 *                                                       files modified and not committed, a gitignored RawAssets/
 *   claude-home/projects/<autohub's slug>/              Claude Code's folder for the PARENT only: a chat whose cwd is
 *                                                       the nested repo, one in the parent whose tool calls edit the
 *                                                       nested repo, one about something else; notes naming the nested
 *                                                       repo (by path, by folder name) and one about the hub; a
 *                                                       workflow run whose agent worked in the nested repo
 *
 * `secret: true` adds a commit that holds a fake token and one that removes it again (the history then holds it, HEAD
 * does not). The token is assembled at run time so this file holds no secret-shaped text.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { claudeProjectSlug } from '../../../../src/api/contract/index.ts';

export const NESTED_NAME = 'Nested Game';
export const SESSION_IN = '33333333-3333-4333-8333-333333333333';
export const SESSION_TOOLS = '44444444-4444-4444-8444-444444444444';
export const SESSION_OTHER = '55555555-5555-4555-8555-555555555555';
export const RUN_ID = 'wf_9f8e7d6c-001';
/** A token-shaped value (GitHub's shape) the history scan must find; built here, never written in a source file. */
export const FAKE_TOKEN = ['gh', 'p_', 'EXAMPLEfakeEXAMPLEfakeEXAMPLEfake012'].join('');
/** Marks the parent CLAUDE.md's last section, past the 160k cut. */
export const PAST_THE_CUT = 'DONTS-PAST-THE-CUT: never unpin DB_USER.';

export interface NestedGameFixture {
  readonly base: string;
  readonly home: string;
  readonly parent: string;
  readonly nested: string;
  readonly claudeHome: string;
  readonly parentSlug: string;
  /** The nested repo's commits, oldest first. */
  readonly commits: readonly string[];
  /** The commit that added the fake token (`secret: true`), else null. */
  readonly secretCommit: string | null;
  readonly parentClaude: string;
}

export const gitIn = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], {
    cwd,
    stdio: 'pipe',
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' },
  }).toString();

export async function put(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [relative, text] of Object.entries(files)) {
    const target = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

/** The parent's root CLAUDE.md: an always section, ~170k characters of sections, then the Don'ts. */
export function bigClaudeMd(): string {
  const parts = ['# AutoHUB', '', '## Identity pins <!-- always -->', 'Never unpin CONTAINER_PREFIX.', ''];
  for (let index = 0; parts.join('\n').length < 170_000; index += 1)
    parts.push(`## Section ${String(index)}`, 'Rules of the platform, written long. '.repeat(40), '');
  parts.push("## Don'ts", PAST_THE_CUT, '');
  return parts.join('\n');
}

const json = (value: unknown): string => JSON.stringify(value);

/** One Claude Code transcript line, with tool calls that edit `paths`. */
function line(sessionId: string, cwd: string, role: 'user' | 'assistant', text: string, paths: readonly string[]) {
  return json({
    type: role,
    sessionId,
    cwd,
    timestamp: '2026-11-20T10:00:00.000Z',
    message: {
      role,
      ...(role === 'assistant' ? { id: `m-${sessionId.slice(0, 4)}-${String(text.length)}` } : {}),
      content: [
        { type: 'text', text },
        ...paths.map((file, index) => ({
          type: 'tool_use',
          id: `t${String(index)}`,
          name: 'Edit',
          input: { file_path: file },
        })),
      ],
    },
  });
}

const memory = (name: string, type: string, body: string) =>
  `---\nname: ${name}\ndescription: ${name}\nmetadata:\n  type: ${type}\n---\n${body}\n`;

export async function makeNestedGame(options: { readonly secret?: boolean } = {}): Promise<NestedGameFixture> {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-nested-game-')));
  const home = path.join(base, 'home');
  const parent = path.join(home, 'dev', 'autohub');
  const nested = path.join(parent, 'Plugin_Projects', 'Games', 'NestedGame', NESTED_NAME);
  const claudeHome = path.join(base, 'claude-home');

  await put(parent, { 'CLAUDE.md': bigClaudeMd(), '.gitignore': 'Plugin_Projects/\n', 'apps/server/index.ts': 'x\n' });
  gitIn(parent, 'init', '-q', '-b', 'main');
  gitIn(parent, 'add', '-A');
  gitIn(parent, 'commit', '-q', '-m', 'hub');

  await put(nested, {
    '.gitignore': 'RawAssets/\n',
    'docs/HANDOFF.md': '# Handoff\n\nThe arena release is next.\n',
    'autohub/STATE.md': '# State\n\nRelease 0.5 shipped.\n',
    'src/arena.ts': 'export const arena = 1;\n',
    'src/cars.ts': 'export const cars = 1;\n',
    'src/lights.ts': 'export const lights = 1;\n',
    'games/dir with space/level 1.txt': 'level one\n',
  });
  gitIn(nested, 'init', '-q', '-b', 'main');
  gitIn(nested, 'add', '-A');
  gitIn(nested, 'commit', '-q', '-m', 'feat: first');
  const commits = [gitIn(nested, 'rev-parse', 'HEAD').trim()];
  let secretCommit: string | null = null;
  if (options.secret === true) {
    await put(nested, { 'config/keys.txt': `GITHUB_TOKEN=${FAKE_TOKEN}\n` });
    gitIn(nested, 'add', '-A');
    gitIn(nested, 'commit', '-q', '-m', 'chore: keys');
    secretCommit = gitIn(nested, 'rev-parse', 'HEAD').trim();
    commits.push(secretCommit);
    gitIn(nested, 'rm', '-q', 'config/keys.txt');
    gitIn(nested, 'commit', '-q', '-m', 'chore: drop keys');
    commits.push(gitIn(nested, 'rev-parse', 'HEAD').trim());
  }
  await put(nested, { 'src/arena.ts': 'export const arena = 2;\n' });
  gitIn(nested, 'commit', '-q', '-am', 'feat: arena two');
  commits.push(gitIn(nested, 'rev-parse', 'HEAD').trim());
  await put(nested, { 'src/cars.ts': 'export const cars = 2;\n' });
  gitIn(nested, 'commit', '-q', '-am', 'feat: cars two');
  commits.push(gitIn(nested, 'rev-parse', 'HEAD').trim());
  gitIn(nested, 'tag', 'v0.5');
  // The newest release work, not committed; and the gitignored local data the build needs.
  await put(nested, {
    'src/arena.ts': 'export const arena = 3;\nexport const fog = true;\n',
    'docs/HANDOFF.md': '# Handoff\n\nThe arena release: fog is in.\n',
    'games/dir with space/level 1.txt': 'level one, remade\n',
    'RawAssets/disc1.bin': 'ORIGINAL-DISC-BYTES\n',
  });

  const parentSlug = claudeProjectSlug(parent);
  const parentClaude = path.join(claudeHome, 'projects', parentSlug);
  const inNested = (file: string) => path.join(nested, ...file.split('/'));
  const run = `${SESSION_IN}/subagents/workflows/${RUN_ID}`;
  await put(parentClaude, {
    [`${SESSION_IN}.jsonl`]: `${[
      line(SESSION_IN, nested, 'user', 'Finish the arena release.', []),
      line(SESSION_IN, nested, 'assistant', 'Release notes updated.', [inNested('docs/HANDOFF.md')]),
    ].join('\n')}\n`,
    [`${SESSION_TOOLS}.jsonl`]: `${[
      line(SESSION_TOOLS, parent, 'user', 'Fix the plugin build.', []),
      line(SESSION_TOOLS, parent, 'assistant', 'Fixed.', [
        inNested('src/arena.ts'),
        inNested('src/cars.ts'),
        inNested('autohub/STATE.md'),
      ]),
    ].join('\n')}\n`,
    [`${SESSION_OTHER}.jsonl`]: `${[
      line(SESSION_OTHER, parent, 'user', 'Deploy the hub.', []),
      line(SESSION_OTHER, parent, 'assistant', 'Deployed.', [path.join(parent, 'apps', 'server', 'index.ts')]),
    ].join('\n')}\n`,
    [`${run}/journal.jsonl`]: `${json({ type: 'started', agentId: 'a-arena', label: 'arena:lights', at: '2026-11-20T10:05:00.000Z' })}\n`,
    [`${run}/agent-a-arena.jsonl`]: `${line('a-arena', nested, 'assistant', 'Lights done.', [inNested('src/lights.ts')])}\n`,
    'memory/MEMORY.md': '- [NestedGame](nested_game_notes.md)\n',
    'memory/nested_game_notes.md': memory(
      'Nested game notes',
      'project',
      `The release work is in ${nested}/docs; the hub side is ${parent}/apps/server.`,
    ),
    'memory/scratch_nested_game.md': memory('Scratch', 'project', `${NESTED_NAME}: try fog in the arena.`),
    'memory/hub_deploy.md': memory('Hub deploy', 'reference', 'Run deploy.sh from the hub.'),
  });
  return { base, home, parent, nested, claudeHome, parentSlug, commits, secretCommit, parentClaude };
}
