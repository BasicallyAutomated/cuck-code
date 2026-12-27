/**
 * An OpenCode machine for the import's tests: a data folder with an `opencode.db` in the newer layout (`project`,
 * `session_v2`, `session_message`; only the columns the reader asks for) and a project folder with AGENTS.md files,
 * an `opencode.json` that names an instructions file, an agent of its own and a secret in its config. Made from
 * scratch; nothing of a real OpenCode is read.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const FIXTURE_PROJECT_ID = 'prj_fixture0001';
export const FIXTURE_GONE_ID = 'prj_gone0002';
/** A secret-shaped value in the fixture's config and one chat: the import must never carry it. */
export const FIXTURE_SECRET = 'ghp_0123456789abcdefghijABCDEFGHIJ012345';

export interface OpenCodeFixture {
  readonly dataDir: string;
  readonly worktree: string;
  /** Its chats' ids, newest first. */
  readonly chats: readonly string[];
}

export async function makeOpenCodeFixture(root: string): Promise<OpenCodeFixture> {
  const dataDir = path.join(root, 'opencode-data');
  const worktree = path.join(root, 'tiny-math');
  await mkdir(dataDir, { recursive: true });
  await mkdir(path.join(worktree, 'packages', 'core'), { recursive: true });
  await mkdir(path.join(worktree, 'docs'), { recursive: true });
  await mkdir(path.join(worktree, '.opencode', 'agent'), { recursive: true });
  await writeFile(path.join(worktree, 'AGENTS.md'), '# tiny-math\n\nUse pnpm. Keep functions pure.\n');
  await writeFile(path.join(worktree, 'packages', 'core', 'AGENTS.md'), '# core\n\nNo I/O in this package.\n');
  await writeFile(path.join(worktree, 'docs', 'style.md'), '# Style\n\nTwo-space indents, single quotes.\n');
  await writeFile(
    path.join(worktree, 'opencode.json'),
    `{
  // OpenCode's own config, JSONC
  "$schema": "https://opencode.ai/config.json",
  "instructions": ["docs/style.md"],
  "provider": { "local": { "options": { "apiKey": "${FIXTURE_SECRET}" } } },
}
`,
  );
  await writeFile(
    path.join(worktree, '.opencode', 'agent', 'reviewer.md'),
    '---\ndescription: reviews diffs\n---\nBe terse.\n',
  );
  await writeFile(path.join(worktree, 'src.ts'), 'export const add = (a: number, b: number) => a + b;\n');

  const db = new DatabaseSync(path.join(dataDir, 'opencode.db'));
  db.exec(`
    create table project (id text primary key, worktree text not null, name text, time_created integer not null,
      time_updated integer not null, time_archived integer);
    create table session_v2 (id text primary key, project_id text not null, parent_id text, title text,
      time_created integer not null, time_updated integer not null, time_archived integer);
    create table session_message (id text primary key, session_id text not null, type text not null,
      seq integer not null, time_created integer not null, time_updated integer not null, data text not null);
  `);
  const at = Date.UTC(2026, 10, 20, 12, 0, 0);
  const project = db.prepare(
    'insert into project (id, worktree, name, time_created, time_updated, time_archived) values (?, ?, ?, ?, ?, null)',
  );
  project.run(FIXTURE_PROJECT_ID, worktree, null, at, at);
  project.run(FIXTURE_GONE_ID, path.join(root, 'no-longer-here'), 'old', at - 1000, at - 1000);
  project.run('global', '/', 'global', at, at);
  const session = db.prepare(
    'insert into session_v2 (id, project_id, parent_id, title, time_created, time_updated, time_archived) values (?, ?, ?, ?, ?, ?, ?)',
  );
  session.run('ses_newer', FIXTURE_PROJECT_ID, null, 'Add subtraction', at + 2000, at + 9000, null);
  session.run('ses_older', FIXTURE_PROJECT_ID, null, 'Set up the repo', at + 1000, at + 3000, null);
  session.run('ses_sub', FIXTURE_PROJECT_ID, 'ses_newer', 'a subagent', at + 2500, at + 2600, null);
  session.run('ses_archived', FIXTURE_PROJECT_ID, null, 'archived', at, at, at + 1);
  const message = db.prepare(
    'insert into session_message (id, session_id, type, seq, time_created, time_updated, data) values (?, ?, ?, ?, ?, ?, ?)',
  );
  let seq = 0;
  const say = (sessionId: string, type: string, data: object): void => {
    seq += 1;
    message.run(`msg_${String(seq)}`, sessionId, type, seq, at + seq * 10, at + seq * 10, JSON.stringify(data));
  };
  say('ses_older', 'user', { time: { created: at }, text: 'Set up a pnpm workspace' });
  say('ses_older', 'assistant', { content: [{ type: 'text', text: 'Done: pnpm-workspace.yaml added.' }] });
  say('ses_newer', 'user', { text: `Add a subtract function. The token is ${FIXTURE_SECRET}` });
  say('ses_newer', 'assistant', {
    content: [
      { type: 'reasoning', text: 'thinking about it' },
      { type: 'tool', name: 'read', id: 't1', state: {} },
    ],
    finish: 'tool-calls',
  });
  say('ses_newer', 'assistant', {
    content: [
      { type: 'tool', name: 'edit', id: 't2', state: {} },
      { type: 'text', text: 'Added subtract in src.ts.' },
    ],
    finish: 'stop',
  });
  say('ses_newer', 'idle', { outcome: 'done' });
  say('ses_sub', 'user', { text: 'subagent work' });
  db.close();
  return { dataDir, worktree, chats: ['ses_newer', 'ses_older'] };
}
