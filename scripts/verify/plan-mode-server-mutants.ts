/**
 * The server half of verify-plan-mode's mutants (A2.24, A2.26–A2.28): each breaks one wire of the plan and knowledge
 * endpoints or of the harness a server turn runs under, runs server/features/knowledge against it, and restores the
 * file (its tests on SQLite). Run from
 * `scripts/verify/plan-mode.ts --server --mutants` (through `heavy --mem 8`); never alongside another run in the tree.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

const S = 'server/features/';
const MUTANTS: readonly (readonly [name: string, file: string, from: string, to: string])[] = [
  [
    'a server turn runs without the harness',
    `${S}sessions/service.ts`,
    '{ lanes, crew: wiring, extras, harness });',
    '{ lanes, crew: wiring, extras, harness: null });',
  ],
  [
    "the project's accepted tripwires are not listed",
    `${S}sessions/service.ts`,
    'listTripwires: (projectId) =>',
    'listTripwires: () => Promise.resolve([]), unused: (projectId: string) =>',
  ],
  [
    'an approval does not record who approved',
    `${S}knowledge/service.ts`,
    'action.steps, now, principal.userId)',
    'action.steps, now, null)',
  ],
  [
    'an /init proposal can be applied twice',
    `${S}knowledge/service.ts`,
    '  keptOf(services).delete(request.proposalId);',
    '',
  ],
  [
    "the harness's own files make a brief stale",
    `${S}knowledge/service.ts`,
    'if (entry.path.startsWith(`${dataFolder}/`) || written.has(entry.path)) continue;',
    '',
  ],
  [
    'dropped and edited /init items are written as proposed',
    `${S}knowledge/service.ts`,
    'decisions: request.decisions,',
    "decisions: request.decisions.map((d) => ({ itemId: d.itemId, decision: 'accept' as const })),",
  ],
];

let caught = 0;
for (const [name, file, from, to] of MUTANTS) {
  const path = join(REPO_ROOT, file);
  const source = readFileSync(path, 'utf8');
  if (!source.includes(from)) {
    process.stdout.write(`MISSING  ${name} (${file} changed: update the mutant)\n`);
    continue;
  }
  writeFileSync(path, source.replace(from, to));
  let status: number | null;
  try {
    status = spawnSync(
      'pnpm',
      ['exec', 'vitest', 'run', '--project', 'server', 'server/features/knowledge', '--maxWorkers', '2'],
      { cwd: REPO_ROOT, stdio: 'ignore' },
    ).status;
  } finally {
    writeFileSync(path, source);
  }
  const killed = status !== 0;
  if (killed) caught += 1;
  process.stdout.write(`${killed ? 'CAUGHT  ' : 'SURVIVED'} ${name}\n`);
}
process.stdout.write(`plan-mode server mutants: ${String(caught)}/${String(MUTANTS.length)} caught\n`);
process.exitCode = caught === MUTANTS.length ? 0 : 1;
