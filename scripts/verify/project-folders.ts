/**
 * verify-project-folders (ledger A1.21–A1.23): every project has one folder with a standard layout, writes outside it
 * need a permission and a reason (shown and logged), temporary files go to the session's scratch, and stray files
 * left outside every project folder are listed, moved and deleted.
 *
 *   node scripts/verify/project-folders.ts             (through `heavy --mem 8`, or rq; needs Node 24 on PATH)
 *   node scripts/verify/project-folders.ts --server    the server half too (its tests on SQLite)
 *   node scripts/verify/project-folders.ts --mutants   then each mutant below; every one must be caught
 *
 * | Suite | Claim |
 * | --- | --- |
 * | tests/node/project-folders/layout.test.ts | a session asked for the plan and the export puts both in the right subfolders of its own project |
 * | tests/node/project-folders/gate.test.ts | an outside write is refused without the permission, refused without a reason, written with both and logged with it; real paths decide; both ends of a move; a second project's session never writes into the first's; TMPDIR is the session's scratch |
 * | tests/node/project-folders/strays.test.ts | a file left in home and one in /tmp are reported with their session; ending a session removes only its scratch; the sweep keeps live and newer scratch |
 * | server/features/project-folders/verify-project-folders.test.ts | the same through the real server and its tables, on SQLite: the board, move to the right subfolder, delete, who may write outside |
 * | src/features/code/views/project-folders/ProjectFolders.test.tsx | the Folder panel's four states, move, delete, the permission toggle |
 *
 * It edits source files for the mutants (and always restores them): never run it beside another run in the same tree.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

const G = 'packages/agent-runtime/src/tools/project-layout/gate.ts';
const F = 'packages/cli/src/local/project-folder-node.ts';
type Mutant = readonly [name: string, file: string, edits: readonly (readonly [from: string, to: string])[]];
const MUTANTS: readonly Mutant[] = [
  [
    'gate bypass on rename (the destination of a move is not checked)',
    G,
    [["...(typeof value.to === 'string' ? [{ path: value.to, creates: true }] : []),", '']],
  ],
  [
    'gate bypass on a symlink (real paths not compared)',
    G,
    [['return isWithin(await realProject, await options.realPath(absolute), windows);', 'return true;']],
  ],
  [
    'gate bypass on a symlink (the fs.stat walk ignores links)',
    G,
    [["if (result.output.kind === 'symlink') return false;", '']],
  ],
  [
    'the reason is not logged',
    G,
    [
      [
        "await report({ tool: call.tool, path: each.path, reason, outcome: result.ok ? 'written' : 'failed' });",
        "await report({ tool: call.tool, path: each.path, reason: null, outcome: result.ok ? 'written' : 'failed' });",
      ],
    ],
  ],
  [
    'no permission needed',
    G,
    [["const refusal = !permitted ? 'refused_no_permission' :", "const refusal = false ? 'refused_no_permission' :"]],
  ],
  [
    "a second project's session writes into the first one's (confined to the host root, not the project)",
    G,
    [
      [
        'if (!isWithin(project, absolute, windows)) return false;',
        'if (!isWithin(root, absolute, windows)) return false;',
      ],
      ['realProject ??= options.realPath(project);', 'realProject ??= options.realPath(root);'],
    ],
  ],
  [
    'TMPDIR not set to the scratch',
    G,
    [['env: { ...value.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch },', 'env: { ...value.env },']],
  ],
  [
    "the sweeper deletes another session's scratch (ending one removes them all)",
    F,
    [['const own = path.join(projectDir, sessionScratch(layout, sessionId));', 'const own = base;']],
  ],
  ['the sweep ignores live sessions', F, [['if (options.isLive(entry.name)) continue;', '']]],
];

const args = new Set(process.argv.slice(2));
const withServer = args.has('--server');

const SUITES: readonly (readonly [project: string, path: string])[] = [
  ['node', 'tests/node/project-folders'],
  ['server', 'server/features/project-folders'],
  ['unit', 'src/features/code/views/project-folders'],
];

function run(project: string, target: string, quiet: boolean): number | null {
  return spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', project, target, '--maxWorkers', '2'], {
    cwd: REPO_ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
  }).status;
}

let failed = 0;
for (const [project, target] of SUITES) {
  const status = run(project, target, false);
  process.stdout.write(`${status === 0 ? 'PASS' : 'FAIL'}  ${project} ${target}\n`);
  if (status !== 0) failed += 1;
}

if (args.has('--mutants')) {
  let caught = 0;
  for (const [name, file, edits] of MUTANTS) {
    const path = join(REPO_ROOT, file);
    const source = readFileSync(path, 'utf8');
    const missing = edits.find(([from]) => !source.includes(from));
    if (missing !== undefined) {
      process.stdout.write(`MISSING  ${name} (${file} changed: update the mutant)\n`);
      failed += 1;
      continue;
    }
    writeFileSync(
      path,
      edits.reduce((text, [from, to]) => text.replace(from, to), source),
    );
    let killed: boolean;
    try {
      killed =
        run('node', 'tests/node/project-folders', true) !== 0 ||
        (withServer && run('server', 'server/features/project-folders', true) !== 0);
    } finally {
      writeFileSync(path, source);
    }
    if (killed) caught += 1;
    process.stdout.write(`${killed ? 'CAUGHT  ' : 'SURVIVED'} ${name}\n`);
  }
  process.stdout.write(`project-folders mutants: ${String(caught)}/${String(MUTANTS.length)} caught\n`);
  if (caught !== MUTANTS.length) failed += 1;
}

process.stdout.write(
  failed === 0 ? 'verify-project-folders: all green\n' : `verify-project-folders: ${String(failed)} failed\n`,
);
process.exitCode = failed === 0 ? 0 : 1;
