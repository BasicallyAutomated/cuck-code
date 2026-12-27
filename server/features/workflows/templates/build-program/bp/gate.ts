/**
 * The wave gate and the close. The gate is every check, one shard each, run once per wave on the integration head on
 * whichever machine has room, each shard cached by the hash of its declared inputs (a re-run after a fix runs only
 * the shards whose inputs that fix changed). The close ticks every merged line with its merge commit, folds the
 * lanes' intake notes under `## Intake`, and moves the base branch only when the config says the owner wants it.
 */
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { runCheck } from './checks.ts';
import type { BuildProgramConfig } from './config.ts';
import { commitAll, git, gitTry, head, isAncestor, lanesDir, readState, stateDir, updateState } from './git.ts';
import { addIntake, tickLine } from './ledger.ts';

/** Where a glob's files live, for the shard's input hash (`src/**` → `src/`; `**` → the whole tree). */
const inputRoot = (glob: string): string => {
  const root = glob.split('*')[0] ?? '';
  return root === '' ? '.' : root;
};

export const gatePlan = (root: string, config: BuildProgramConfig) => ({
  head: head(root, config.integration),
  shards: config.gate.shards,
});

export function runShard(root: string, config: BuildProgramConfig, id: string) {
  const check = config.checks.find((item) => item.id === id);
  if (check === undefined) throw new Error(`the gate names a shard with no check: ${id}`);
  const sha = head(root, config.integration);
  const tree = git(root, ['ls-tree', '-r', sha, '--', ...check.inputs.map(inputRoot)]);
  const key = createHash('sha256')
    .update(`${tree}\n${check.argv.join(' ')}`)
    .digest('hex');
  const cacheFile = path.join(stateDir(root), 'gate-cache.json');
  const cache = existsSync(cacheFile) ? (JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, boolean>) : {};
  if (cache[key] === true) return { shard: id, green: true, cached: true, key, output: '' };
  const dir = path.join(lanesDir(root), `gate-${id}-${sha.slice(0, 8)}`);
  if (!existsSync(dir)) git(root, ['worktree', 'add', '-q', '--detach', dir, sha]);
  mkdirSync(path.join(dir, '.lane'), { recursive: true });
  const db = path.join(dir, '.lane', `gate-${id}.db`);
  if (config.database !== null && !existsSync(db))
    copyFileSync(path.join(dir, config.database.template), db, constants.COPYFILE_FICLONE);
  const run = runCheck(check, dir, { ...process.env, BP_DB: config.database === null ? '' : db });
  gitTry(root, ['worktree', 'remove', '--force', dir]);
  if (run.ok) writeFileSync(cacheFile, `${JSON.stringify({ ...cache, [key]: true }, null, 2)}\n`);
  return { shard: id, green: run.ok, cached: false, key, output: run.ok ? '' : run.output };
}

export function close(root: string, config: BuildProgramConfig, shards: readonly string[]) {
  if (git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) !== config.integration)
    git(root, ['checkout', '-q', config.integration]);
  const state = readState(root);
  const ledgerPath = path.join(root, config.ledger);
  let text = readFileSync(ledgerPath, 'utf8');
  const ticked: string[] = [];
  for (const record of state.merged) {
    const date = git(root, ['log', '-1', '--format=%cs', record.commit]);
    for (const line of record.lines) {
      const note = `done ${date} (lane ${record.lane}, merge ${record.commit.slice(0, 10)}; wave gate green: ${shards.join(', ')})`;
      const result = tickLine(text, line, note);
      text = result.text;
      if (result.ticked) ticked.push(line);
    }
  }
  const intakeDir = path.join(root, '.build-program', 'intake');
  const notes = existsSync(intakeDir)
    ? readdirSync(intakeDir)
        .filter((name) => name.endsWith('.md'))
        .flatMap((name) =>
          readFileSync(path.join(intakeDir, name), 'utf8')
            .split('\n')
            .map((line) => line.replace(/^\s*-\s*/, '').trim())
            .filter((line) => line !== '')
            .map((line) => `${line} (from lane ${name.replace(/\.md$/, '')})`),
        )
    : [];
  const intake = addIntake(text, notes);
  writeFileSync(ledgerPath, intake.text);
  rmSync(intakeDir, { recursive: true, force: true });
  commitAll(root, `close: ${config.wave} — ticked ${ticked.length > 0 ? ticked.join(', ') : 'nothing new'}`);
  const integration = head(root);
  if (config.moveBase && isAncestor(root, config.base, integration))
    git(root, ['branch', '-f', config.base, integration]);
  if (!state.closed.includes(config.wave)) updateState(root, (now) => ({ closed: [...now.closed, config.wave] }));
  return {
    wave: config.wave,
    ticked,
    intake: intake.added,
    head: integration,
    sentBack: state.sentBack.map((s) => s.lane),
  };
}
