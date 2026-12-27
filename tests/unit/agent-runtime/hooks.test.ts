/**
 * Hooks in the runtime (A5.2): the runner's protocol (Claude Code's: JSON stdin, exit 2 blocks, JSON verdicts), the
 * four events in a turn (PreToolUse, PostToolUse, Stop, SessionStart) and UserPromptSubmit, a blocking hook refusing
 * a call with its message, a required hook failing closed, and the sandbox-only rule: a runner whose sandbox says it
 * is the hub never starts the command. The "sandbox" here is a fake process table; the real one (a container) is
 * server/features/hooks/verify-hooks.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, type ModeCeiling, type SurfaceProfile } from '@cuckcode/agent-runtime';
import {
  createHookPort,
  createHookRunner,
  readVerdict,
  type HookEvent,
  type HookRunRecord,
  type HookSandbox,
  type HookSpec,
} from '@cuckcode/agent-runtime/hooks';
import { done, fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, noteTools, person, type Effects } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 8 };
const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };

interface Script {
  readonly exit: number;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly hang?: boolean;
}

/** A process table: each hook `command` is a key of `scripts`; every run (and its stdin) is recorded. */
function fakeSandbox(scripts: Readonly<Record<string, Script>>, where: HookSandbox['where'] = 'sandbox') {
  const runs: { readonly command: string; readonly stdin: Record<string, unknown> }[] = [];
  const sandbox: HookSandbox = {
    where,
    env: { PATH: '/usr/bin' },
    processes: {
      async run(spec) {
        runs.push({ command: spec.command, stdin: JSON.parse(spec.stdin ?? '{}') as Record<string, unknown> });
        const script = scripts[spec.command] ?? { exit: 127, stderr: 'not found' };
        if (script.hang === true) {
          await new Promise<void>((resolve) => {
            spec.signal.addEventListener(
              'abort',
              () => {
                resolve();
              },
              { once: true },
            );
          });
          return { exitCode: null, signal: 'SIGKILL' };
        }
        if (script.stdout !== undefined) spec.onOutput('stdout', script.stdout);
        if (script.stderr !== undefined) spec.onOutput('stderr', script.stderr);
        return { exitCode: script.exit, signal: null };
      },
    },
  };
  return { sandbox, runs };
}

const hook = (event: HookEvent, command: string, over: Partial<HookSpec> = {}): HookSpec => ({
  id: `${event}:${command}`,
  event,
  matcher: null,
  command,
  timeoutMs: 50,
  required: false,
  ...over,
});

function setup(
  hooks: readonly HookSpec[],
  scripts: Readonly<Record<string, Script>>,
  replies: Parameters<typeof scriptedModel>[0],
  where: HookSandbox['where'] = 'sandbox',
) {
  const { sandbox, runs } = fakeSandbox(scripts, where);
  const records: HookRunRecord[] = [];
  const clock = manualClock(1_000);
  const port = createHookPort(
    (_projectId, event) => Promise.resolve(hooks.filter((spec) => spec.event === event)),
    createHookRunner({ sandbox: () => Promise.resolve(sandbox), clock, onRun: (record) => void records.push(record) }),
  );
  const model = scriptedModel(replies);
  const ports = fakePorts({ model, clock, hooks: port });
  const effects: Effects = { writes: [], hangNext: false };
  const runtime = createRuntime(ports, PROFILE, { jsonSchemaOf, extraToolSets: [noteTools(effects)] });
  return { runtime, runs, records, model, effects };
}

const write = (path: string) => [
  { type: 'tool_use', id: `w-${path}`, name: 'write_note', input: { path } } as const,
  done('tool_use'),
];

async function run(set: ReturnType<typeof setup>, input = 'go') {
  const session = await set.runtime.createSession({ projectId: 'p1', title: 't', mode: 'bypass', ceiling: CEILING });
  const io = person();
  const turn = await set.runtime.runTurn(session.id, input, io, new AbortController().signal);
  return { turn, io };
}

describe('the runner reads Claude Code answers', () => {
  it('exit 2 blocks with stderr; JSON verdicts in both shapes; other exits are no opinion', () => {
    expect(readVerdict('PreToolUse', 2, '', 'no writes to prod').verdict).toMatchObject({
      decision: 'deny',
      reason: 'no writes to prod',
    });
    expect(readVerdict('Stop', 2, '', 'tests are red').verdict.decision).toBe('block');
    const cc = JSON.stringify({
      hookSpecificOutput: { permissionDecision: 'ask', permissionDecisionReason: 'check it', additionalContext: 'ctx' },
    });
    expect(readVerdict('PreToolUse', 0, cc, '').verdict).toMatchObject({
      decision: 'ask',
      reason: 'check it',
      context: 'ctx',
    });
    expect(readVerdict('PostToolUse', 0, '{"decision":"block","reason":"lint failed"}', '').verdict).toMatchObject({
      decision: 'block',
      reason: 'lint failed',
    });
    expect(readVerdict('UserPromptSubmit', 0, 'today is a holiday', '').verdict.context).toBe('today is a holiday');
    expect(readVerdict('PreToolUse', 1, '', 'oops')).toMatchObject({
      verdict: { decision: 'continue' },
      problem: 'exit 1: oops',
    });
    // A decision the event does not take is no opinion.
    expect(readVerdict('SessionStart', 0, '{"decision":"deny"}', '').verdict.decision).toBe('continue');
  });
});

describe('hooks in a turn', () => {
  it("PreToolUse deny refuses the call and the model is told the hook's message; the tool never ran", async () => {
    const set = setup(
      [hook('PreToolUse', 'guard', { matcher: 'write_*' })],
      { guard: { exit: 2, stderr: 'no notes on Fridays' } },
      [write('a.md'), [done('end_turn')]],
    );
    const { turn } = await run(set);
    const step = turn.steps.find((s) => s.kind === 'tool');
    expect(step?.kind === 'tool' && step.outcome).toMatchObject({ ok: false, reason: 'refused' });
    expect(JSON.stringify(step)).toContain('no notes on Fridays');
    expect(set.effects.writes).toEqual([]);
    expect(JSON.stringify(set.model.requests[1]?.messages.at(-1))).toContain('no notes on Fridays');
    expect(set.runs[0]?.stdin).toMatchObject({
      hook_event_name: 'PreToolUse',
      tool_name: 'write_note',
      tool_input: { path: 'a.md' },
    });
  });

  it('a matcher that does not match leaves the call alone; updatedInput replaces the input', async () => {
    const set = setup(
      [hook('PreToolUse', 'other', { matcher: 'read_*' }), hook('PreToolUse', 'rewrite', { matcher: 'local' })],
      {
        other: { exit: 2, stderr: 'never' },
        rewrite: { exit: 0, stdout: JSON.stringify({ decision: 'continue', updatedInput: { path: 'safe.md' } }) },
      },
      [write('a.md'), [done('end_turn')]],
    );
    await run(set);
    expect(set.effects.writes).toEqual(['safe.md']);
    expect(set.runs.map((r) => r.command)).toEqual(['rewrite']);
  });

  it('PostToolUse runs after the call with its result; block tells the model the reason', async () => {
    const set = setup([hook('PostToolUse', 'lint')], { lint: { exit: 2, stderr: 'formatting is off' } }, [
      write('a.md'),
      [done('end_turn')],
    ]);
    await run(set);
    expect(set.effects.writes).toEqual(['a.md']);
    expect(set.runs[0]?.stdin).toMatchObject({ hook_event_name: 'PostToolUse', tool_ok: true });
    expect(JSON.stringify(set.model.requests[1]?.messages.at(-1))).toContain('formatting is off');
  });

  it('Stop block sends the model back to work, at most three times', async () => {
    const set = setup([hook('Stop', 'not-yet')], { 'not-yet': { exit: 2, stderr: 'run the tests first' } }, [
      [done('end_turn')],
      [done('end_turn')],
      [done('end_turn')],
      [done('end_turn')],
    ]);
    const { turn } = await run(set);
    expect(set.model.requests).toHaveLength(4);
    expect(JSON.stringify(set.model.requests[1]?.messages.at(-1))).toContain('run the tests first');
    expect(turn.status).toBe('done');
  });

  it('SessionStart adds context on the first turn only; UserPromptSubmit block ends the turn with its reason', async () => {
    const set = setup(
      [hook('SessionStart', 'hello'), hook('UserPromptSubmit', 'gate')],
      { hello: { exit: 0, stdout: 'The build is slow today.' }, gate: { exit: 0, stdout: '' } },
      [[done('end_turn')]],
    );
    await run(set);
    expect(JSON.stringify(set.model.requests[0]?.messages.at(-1))).toContain('The build is slow today.');
    const blocked = setup(
      [hook('UserPromptSubmit', 'gate')],
      { gate: { exit: 2, stderr: 'no secrets in prompts' } },
      [],
    );
    const { turn } = await run(blocked, 'my password is x');
    expect(turn.status).toBe('stopped');
    expect(turn.error).toContain('no secrets in prompts');
    expect(blocked.model.requests).toHaveLength(0);
  });

  it('a required PreToolUse hook that times out refuses the call; a plain one is skipped', async () => {
    const set = setup([hook('PreToolUse', 'slow', { required: true })], { slow: { exit: 0, hang: true } }, [
      write('a.md'),
      [done('end_turn')],
    ]);
    await run(set);
    expect(set.effects.writes).toEqual([]);
    expect(set.records[0]?.outcome).toBe('timeout');
    const lax = setup([hook('PreToolUse', 'slow')], { slow: { exit: 0, hang: true } }, [
      write('b.md'),
      [done('end_turn')],
    ]);
    await run(lax);
    expect(lax.effects.writes).toEqual(['b.md']);
  });

  it('a sandbox that says it is the hub never runs the hook (negative control: the same hooks on a sandbox do)', async () => {
    const scripts = { guard: { exit: 2, stderr: 'stop' } };
    const onHub = setup(
      [hook('PreToolUse', 'guard', { required: true })],
      scripts,
      [write('a.md'), [done('end_turn')]],
      'hub',
    );
    await run(onHub);
    expect(onHub.runs).toEqual([]);
    expect(onHub.records[0]?.detail).toContain('never run on the hub');
    expect(onHub.effects.writes).toEqual([]);
    const inSandbox = setup([hook('PreToolUse', 'guard', { required: true })], scripts, [
      write('a.md'),
      [done('end_turn')],
    ]);
    await run(inSandbox);
    expect(inSandbox.runs.map((r) => r.command)).toEqual(['guard']);
  });
});
