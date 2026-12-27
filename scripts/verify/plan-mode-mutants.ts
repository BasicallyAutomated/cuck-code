/**
 * The loop's harness mutants (A2.24, A2.27–A2.29): each one breaks a single wire of the plan / invariant / tripwire /
 * known-unknowns harness in the runtime's source, runs tests/unit/agent-runtime/planning/plan-loop.test.ts against
 * it, and restores the file. A mutant that survives means a claim has no test. Run from `scripts/verify/plan-mode.ts
 * --mutants` (through `heavy --mem 6`); never alongside another run in the same tree, since it edits source.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

const R = 'packages/agent-runtime/src/';
const MUTANTS: readonly (readonly [name: string, file: string, from: string, to: string])[] = [
  [
    'plan mode offered every tool',
    `${R}loop.ts`,
    'const tools = offeredInMode((await effectiveMode(ports, live)).mode, offered());',
    'const tools = offered();',
  ],
  [
    'starting context lists every tool',
    `${R}runtime.ts`,
    'tools: offeredInMode((await effectiveMode(ports, current)).mode, tools()),',
    'tools: tools(),',
  ],
  [
    'no plan verdict before the gate',
    `${R}loop/tool-step.ts`,
    'if (!planVerdict.allow) return stop(planVerdict.reason);',
    '',
  ],
  [
    'the plan itself refused in plan mode',
    `${R}loop/tool-step.ts`,
    "const planWrite = mode === 'plan' && isPlanWrite(tool);",
    'const planWrite = false;',
  ],
  [
    'no invariant check before an edit',
    `${R}loop/tool-step.ts`,
    'if (before.length > 0) return stop(violationMessage(before));',
    '',
  ],
  [
    'no invariant check after a partial edit',
    `${R}loop/tool-step.ts`,
    'if (after.length > 0) {',
    'if (after.length < 0) {',
  ],
  [
    'a command outside the plan does not stop it',
    `${R}loop/tool-step.ts`,
    'if (held.stopped) {',
    'if (held.stopped && false) {',
  ],
  [
    'the tests a task ran are not its verifier',
    `${R}done/turn-end.ts`,
    'tests !== null && input.steps !== undefined',
    'false',
  ],
  [
    'a lane tree counts as a change',
    `${R}planning/scope-watch.ts`,
    'if (path.startsWith(worktreesPrefix)) continue;',
    '',
  ],
  [
    'a plan file is not watched by its tag',
    `${R}planning/scope-watch.ts`,
    'for (const path of await files.list(`${projectFolders(dataFolder).plansDir}/*.md`, signal)) {',
    'for (const path of [] as string[]) {',
  ],
  [
    'the agent may edit a plan file',
    `${R}planning/policy.ts`,
    "if (context.effect === 'edit' && touchesPlanFiles(context.paths, context.dataFolder)) {",
    'if (false) {',
  ],
  ["the host's edits not held to the plan", `${R}gate/host.ts`, "if (!verdict.allow) return 'deny';", ''],
  ['no step boundary', `${R}loop.ts`, "for (const text of notices) results.push({ type: 'text', text });", ''],
  [
    'a tripwire fires every step',
    `${R}tripwires/boundary.ts`,
    'harness.fired.set(session.id, new Set(result.fired));',
    '',
  ],
  ['no known_unknowns at the end', `${R}loop.ts`, '!finishCalled(steps) &&', 'false &&'],
  ['finish_task repeated by the runtime', `${R}loop.ts`, '!finishCalled(steps) &&', ''],
  [
    'a part on read-only turns',
    `${R}done/turn-end.ts`,
    "step.kind === 'tool' && step.outcome.ok && !readOnlyOf(step.call.name)",
    "step.kind === 'tool'",
  ],
  [
    'invariants left out of the verifier',
    `${R}done/turn-end.ts`,
    'if (invariants.length === 0 || input.changedPaths.length === 0) return host;',
    'return host;',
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
      [
        'exec',
        'vitest',
        'run',
        '--project',
        'unit',
        'tests/unit/agent-runtime/planning/plan-loop.test.ts',
        'tests/unit/agent-runtime/planning/tests-verifier.test.ts',
        '--maxWorkers',
        '2',
      ],
      { cwd: REPO_ROOT, stdio: 'ignore' },
    ).status;
  } finally {
    writeFileSync(path, source);
  }
  const killed = status !== 0;
  if (killed) caught += 1;
  process.stdout.write(`${killed ? 'CAUGHT  ' : 'SURVIVED'} ${name}\n`);
}
process.stdout.write(`plan-mode mutants: ${String(caught)}/${String(MUTANTS.length)} caught\n`);
process.exitCode = caught === MUTANTS.length ? 0 : 1;
