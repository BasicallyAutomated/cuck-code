/**
 * The session-end gate's pure rules (./session-end.ts): which commands check a change (their head word, never a word
 * anywhere in them), what reads as scratch (never a prefix of a name), and Claude Code's `mcp__<server>__` names.
 */
import { describe, expect, it } from 'vitest';
import type { Step } from '@cuckcode/agent-runtime';
import {
  checkedAfterLastEdit,
  commandChecks,
  isCheckStep,
  planKeptFrom,
  redirectTargets,
  SCRATCH_FILE,
  sessionEndVerdict,
  wroteProgress,
  type SessionEndFacts,
} from './session-end.ts';
import { planDocumentEnded, withPlanStatus } from '../memory/documents/exec-plan.ts';

type Outcome = Extract<Step, { kind: 'tool' }>['outcome'];

const tool = (index: number, name: string, input: unknown, outcome: Outcome = { ok: true, value: {} }): Step => ({
  kind: 'tool',
  index,
  call: { id: `c${String(index)}`, name, input },
  outcome,
  decision: 'mode',
  durationMs: 1,
});

describe('the session-end gate’s rules', () => {
  it('a command checks by its head word, never by a word anywhere in it', () => {
    for (const command of [
      'pnpm test',
      'pnpm -C server vitest run a',
      'pnpm --filter @cuckcode/ui typecheck',
      'npm run test:unit',
      'HEAVY_LEAD=1 heavy --mem 4 --name x -- pnpm exec tsc -b',
      'cd server && npx vitest run board',
      'go test ./...',
      'cargo clippy',
      'python -m pytest -q',
      'node --test tests/a.test.mjs',
      'tsx server/features/acceptance/verify-acceptance.test.ts',
      './verify-lanes.sh',
      'make',
    ])
      expect([command, commandChecks(command)]).toEqual([command, true]);
    for (const command of ['echo test', 'ls tests', 'cat build.log', 'grep check src', 'git status', 'touch smoke-ok'])
      expect([command, commandChecks(command)]).toEqual([command, false]);
  });

  it('a project with no tests is checked by parsing or running what changed (2026-11-29: a local Qwen sent back three times)', () => {
    // Parse-only checks and framework checks count by themselves.
    for (const command of [
      'node --check scripts/preview-build.mjs',
      'bash -n deploy.sh',
      'python -m py_compile app.py',
      'npx astro check',
      'astro check',
      'php -l index.php',
    ])
      expect([command, commandChecks(command)]).toEqual([command, true]);
    // Inline programs and readers never do.
    for (const command of [
      "bash -c 'cat notes.txt'",
      'node -e "console.log(\'x\')"',
      'cat scripts/preview-build.mjs',
      'git check-ignore a.ts',
      'pnpm add test',
    ])
      expect([command, commandChecks(command)]).toEqual([command, false]);
    // Running a file the turn changed is its check; the same command with nothing changed is not.
    const changed = new Set(['scripts/preview-build.mjs']);
    expect(commandChecks('node scripts/preview-build.mjs dist', changed)).toBe(true);
    expect(commandChecks('node ./scripts/preview-build.mjs dist', changed)).toBe(true);
    expect(commandChecks('node scripts/preview-build.mjs dist')).toBe(false);
    // The Puzzle Site turn: an edit, then `node --check … && npm run preview:build` — checked.
    expect(
      checkedAfterLastEdit([
        tool(0, 'write_file', { path: 'scripts/preview-build.mjs', content: '…' }),
        tool(1, 'edit_file', { path: 'package.json', old_string: 'a', new_string: 'b' }),
        tool(2, 'run_command', {
          command:
            'cd "/data/projects/Puzzle Site" && node --check scripts/preview-build.mjs && npm run preview:build',
        }),
      ]),
    ).toBe(true);
    expect(
      checkedAfterLastEdit([
        tool(0, 'write_file', { path: 'scripts/preview-build.mjs', content: '…' }),
        tool(1, 'run_command', { command: 'node scripts/preview-build.mjs dist' }),
      ]),
    ).toBe(true);
  });

  it('a failing mark_passing ran (a check); a refused one did not; Claude Code’s mcp names count', () => {
    const failed: Outcome = { ok: false, reason: 'failed', message: 'exit 1' };
    const refused: Outcome = { ok: false, reason: 'refused', message: 'unapproved' };
    expect(isCheckStep(tool(0, 'mark_passing', { id: 'A1' }, failed))).toBe(true);
    expect(isCheckStep(tool(0, 'mark_passing', { id: 'A1' }, refused))).toBe(false);
    expect(isCheckStep(tool(0, 'mcp__cuckcode__run_tests', {}))).toBe(true);
    expect(
      checkedAfterLastEdit([tool(0, 'mcp__cuckcode__edit_file', { path: 'a.ts' }), tool(1, 'Bash', { command: 'ls' })]),
    ).toBe(false);
    expect(
      wroteProgress([
        tool(0, 'mcp__cuckcode__update_project_document', { kind: 'plan', body: '## Progress\n- [x] done' }),
      ]),
    ).toBe(true);
  });

  it('scratch is told by its ending or folder, never by a prefix of a name', () => {
    for (const file of ['out.log', 'a.ts.orig', 'x.rej', 'notes.bak', 'tmp/a.json', 'scratch/try.ts', 'a.ts~'])
      expect([file, SCRATCH_FILE.test(file)]).toEqual([file, true]);
    for (const file of ['src/template.ts', 'src/temperature.ts', 'debug-panel.tsx', 'scratchpad.ts', 'src/tmpl.ts'])
      expect([file, SCRATCH_FILE.test(file)]).toEqual([file, false]);
    expect(redirectTargets('pnpm test > out.log 2>&1')).toEqual(['out.log']);
    expect(redirectTargets('echo hi >> notes/debug.txt; ls 2> /dev/null')).toEqual(['notes/debug.txt']);
  });
});

describe('the plan-progress rule holds only an open plan (2026-11-29: a finished plan sent every turn back)', () => {
  const OPEN = '# Price cache\n\n## Progress\n\n- [x] the cache\n- [ ] read through it\n';
  const facts = (planKept: boolean): SessionEndFacts => ({
    changedPaths: ['src/tax.ts'],
    smokeNow: null,
    checked: true,
    notChecked: null,
    scratch: [],
    scratchKept: null,
    restored: [],
    planKept,
    progressWritten: false,
  });

  it('a plan document whose status line says closed or done is not kept; an open one, or one with none, is', () => {
    const closed = withPlanStatus(OPEN, 'Status: closed on 2026-11-29 by the person: set aside, not finished.');
    expect(closed.split('\n').slice(0, 4)).toEqual([
      '# Price cache',
      '',
      'Status: closed on 2026-11-29 by the person: set aside, not finished.',
      '',
    ]);
    expect(planDocumentEnded(closed)).toBe(true);
    expect(planKeptFrom([{ body: closed }])).toBe(false);
    for (const body of ['**Status:** done', 'Status: Finished on Monday', '  status: set aside'])
      expect([body, planKeptFrom([{ body: `# P\n\n${body}\n` }])]).toEqual([body, false]);
    // Negative controls: no status line, an open one, a step's status in a list, and no plan at all.
    for (const body of [OPEN, '# P\n\nStatus: in progress\n', '# P\n\n- Status: done\n'])
      expect([body, planKeptFrom([{ body }])]).toEqual([body, true]);
    expect(planKeptFrom([])).toBe(false);
  });

  it('replaces the status line it finds, and never touches the rest', () => {
    const once = withPlanStatus('# P\n\nStatus: in progress\n\n## Progress\n- a\n', 'Status: closed on 2026-11-29.');
    expect(once).toBe('# P\n\nStatus: closed on 2026-11-29.\n\n## Progress\n- a\n');
    expect(withPlanStatus('No heading here.', 'Status: done.')).toBe('Status: done.\n\nNo heading here.');
  });

  it('the verdict asks for progress while the plan is kept, and never once it is closed', () => {
    expect(sessionEndVerdict(facts(true))).toMatchObject({ verdict: 'return', check: 'plan progress not updated' });
    const closed = withPlanStatus(OPEN, 'Status: closed on 2026-11-29.');
    expect(sessionEndVerdict(facts(planKeptFrom([{ body: closed }])))).toMatchObject({ verdict: 'pass' });
  });
});
