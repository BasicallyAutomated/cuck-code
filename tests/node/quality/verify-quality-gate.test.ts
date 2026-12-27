/**
 * Lane GATE's proof (A5.44, docs/architecture/quality-gate.md), over a REAL Node tool host in a temp project and the
 * real TypeScript parser, with a scripted model:
 *
 *  - the syntax gate refuses an edit whose result does not parse (TypeScript, JSON), before it touches the disk, with
 *    the error and the lines around it; it lets through a good edit, an edit to a file that was already broken, a
 *    JSONC config with comments and a file no parser covers; with `syntaxGate` off the broken edit lands;
 *  - the done gate sends a red change back with what failed, through the host's close gate or the runtime's own
 *    report, and the turn ends `done` once the checks pass; past `MAX_QUALITY_RETURNS` it ends `not done: <check>`;
 *  - `finish_task` with the close gate answers the red checks as its result and reports nothing finished.
 *
 * Mutants, each caught by the same property that passes for the real code: `syntax-allows-broken` (a parser that
 * never finds an error), `gate-reports-only` (a done gate that judges and always passes), `cap-reads-as-done` (a done
 * gate that passes once the cap is reached, so a red change would end "done").
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelEvent, RuntimeOptions, Turn } from '@cuckcode/agent-runtime';
import {
  MAX_QUALITY_RETURNS,
  PASS,
  QUALITY_ALL_OFF,
  qualityHooks,
  type QualitySwitches,
  type StopGatePort,
  type SyntaxGatePort,
} from '@cuckcode/agent-runtime/quality';
import { done, type ScriptedReply } from '@cuckcode/agent-runtime/testing';
import {
  BUILT_IN_PARSERS,
  createSyntaxGate,
  jsonParser,
  syntaxGate,
  typescriptParser,
  type SyntaxParser,
} from '../../../packages/agent-runtime/src/tools/files/syntax-gate.ts';
import {
  closeGateOf,
  doneGate,
  doneStopGate,
  judgeDone,
  withCloseGate,
  type CloseGate,
} from '../../../packages/agent-runtime/src/done/gate.ts';
import type { DoneDefinition, VerifierReportWithDone } from '../../../packages/agent-runtime/src/contract/done.ts';
import {
  closeTask,
  createDoneVerifier,
  harnessVerifier,
  type CloseOutcome,
  type DoneCommandOutcome,
  type DoneCommandPort,
  type DoneTask,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { VerifierReport } from '../../../packages/agent-runtime/src/done/index.ts';
import { rig, type Rig } from '../agent-runtime/tools/harness.ts';

const GOOD_TS = 'export function add(a: number, b: number): number {\n  return a + b;\n}\n';
const on = (switches: Partial<QualitySwitches>): QualitySwitches => ({ ...QUALITY_ALL_OFF, ...switches });

const call = (id: string, name: string, input: unknown): ModelEvent => ({
  type: 'tool_use',
  id,
  name,
  input,
});
const say = (text: string): ScriptedReply => [{ type: 'text.delta', text }, done('end_turn')];

let open: Rig | null = null;
afterEach(async () => {
  await open?.cleanup();
  open = null;
});

interface Ran {
  readonly rig: Rig;
  readonly turn: Turn;
  /** The tool steps' outcomes, in order. */
  readonly tools: readonly { name: string; ok: boolean; message: string | null; rule: string | null }[];
  /** What the model was told last (the last user message's text). */
  readonly lastTold: string;
}

async function runOne(
  replies: readonly ScriptedReply[],
  quality: Parameters<typeof qualityHooks>[0] | null,
  options: { files?: Record<string, string>; runtime?: Partial<RuntimeOptions> } = {},
): Promise<Ran> {
  const r = await rig({
    files: options.files ?? {},
    replies,
    runtime: {
      ...(quality === null ? {} : { quality: qualityHooks(quality) }),
      ...options.runtime,
    },
  });
  open = r;
  const session = await r.session('bypass');
  const turn = await r.runtime.runTurn(session.id, 'change the code', r.io, new AbortController().signal);
  const tools = turn.steps.flatMap((step) =>
    step.kind === 'tool'
      ? [
          {
            name: step.call.name,
            ok: step.outcome.ok,
            message: step.outcome.ok ? null : step.outcome.message,
            rule: step.outcome.ok ? null : (step.outcome.refusal?.ruleId ?? null),
          },
        ]
      : [],
  );
  const last = r.model.requests.at(-1)?.messages.at(-1);
  const lastTold =
    last?.content
      .map((part) => (part.type === 'text' ? part.text : part.type === 'tool_result' ? JSON.stringify(part) : ''))
      .join('\n') ?? '';
  return { rig: r, turn, tools, lastTold };
}

// ── the syntax gate ──────────────────────────────────────────────────────────────────────────────────────────

const breakingEdit = call('c1', 'edit_file', {
  path: 'src/add.ts',
  old_string: '  return a + b;\n}',
  new_string: '  return a + ;\n}',
});

/** The property: a breaking edit is refused under its rule, the file on disk unchanged, the error shown in place. */
async function brokenEditRefused(gate: SyntaxGatePort): Promise<boolean> {
  const ran = await runOne(
    [[breakingEdit, done('tool_use')], say('Done.')],
    { switches: () => Promise.resolve(on({ syntaxGate: true })), syntaxGate: gate },
    { files: { 'src/add.ts': GOOD_TS } },
  );
  const disk = await readFile(path.join(ran.rig.root, 'src/add.ts'), 'utf8').catch(() => null);
  const step = ran.tools[0];
  const refused =
    step?.ok === false &&
    step.rule === 'quality.syntax' &&
    /src\/add\.ts:2:\d+/.test(step.message ?? '') &&
    (step.message ?? '').includes('>') &&
    disk === GOOD_TS;
  await open?.cleanup();
  open = null;
  return refused;
}

describe('the syntax gate', () => {
  it('refuses an edit that breaks a TypeScript file, before it touches the disk', async () => {
    expect(await brokenEditRefused(syntaxGate)).toBe(true);
  });

  it('refusal text: what, where, the lines of the result around it, with a caret', async () => {
    const ran = await runOne(
      [[breakingEdit, done('tool_use')], say('Done.')],
      { switches: () => Promise.resolve(on({ syntaxGate: true })), syntaxGate },
      { files: { 'src/add.ts': GOOD_TS } },
    );
    const message = ran.tools[0]?.message ?? '';
    expect(message).toContain('Not applied: the file would not parse as TypeScript');
    expect(message).toMatch(/> 2 \|\s+return a \+ ;/);
    expect(message).toContain('^');
    expect(message.split('\n').length).toBeLessThanOrEqual(2 + 11 + 1 + 1);
    // The model was told, as the call's result.
    expect(ran.lastTold).toContain('would not parse');
  });

  it('refuses a new JSON file that does not parse, and never creates it', async () => {
    const ran = await runOne(
      [
        [call('c1', 'write_file', { path: 'config/a.json', content: '{\n  "a": 1,\n  "b": \n}\n' }), done('tool_use')],
        say('ok'),
      ],
      { switches: () => Promise.resolve(on({ syntaxGate: true })), syntaxGate },
    );
    expect(ran.tools[0]?.rule).toBe('quality.syntax');
    expect(ran.tools[0]?.message).toContain('as JSON');
    expect(await readFile(path.join(ran.rig.root, 'config/a.json'), 'utf8').catch(() => null)).toBeNull();
  });

  it('lets through a good edit, an already-broken file, JSONC config and an unparsed file type', async () => {
    const files = {
      'src/add.ts': GOOD_TS,
      'src/broken.ts': 'export const x = ;\nexport const y = 1;\n',
      'tsconfig.json': '{\n  // strict\n  "compilerOptions": { "strict": true },\n}\n',
      'README.md': '# hi\n',
    };
    const ran = await runOne(
      [
        [
          call('c1', 'edit_file', { path: 'src/add.ts', old_string: 'a + b', new_string: 'b + a' }),
          call('c2', 'edit_file', { path: 'src/broken.ts', old_string: 'y = 1', new_string: 'y = (' }),
          call('c3', 'edit_file', {
            path: 'tsconfig.json',
            old_string: '"strict": true',
            new_string: '"strict": false',
          }),
          call('c4', 'write_file', { path: 'README.md', content: '# {{{ not json', overwrite: true }),
          done('tool_use'),
        ],
        say('Done.'),
      ],
      { switches: () => Promise.resolve(on({ syntaxGate: true })), syntaxGate },
      { files },
    );
    expect(ran.tools.map((tool) => [tool.name, tool.ok])).toEqual([
      ['edit_file', true],
      ['edit_file', true],
      ['edit_file', true],
      ['write_file', true],
    ]);
    expect(await readFile(path.join(ran.rig.root, 'src/add.ts'), 'utf8')).toContain('b + a');
  });

  it('YAML rc files and comment-tolerant JSON configs pass; a file longer than one read is still gated', async () => {
    const signal = new AbortController().signal;
    // An extensionless rc file may be YAML: not the JSON parser's.
    expect(jsonParser.handles('.prettierrc')).toBe(false);
    expect(jsonParser.handles('.eslintrc')).toBe(false);
    for (const name of ['biome.json', 'cspell.json', 'deno.json', 'typedoc.json', '.devcontainer.json'])
      expect(await jsonParser.parse(name, '{ // c\n "a": 1, }', signal)).toBeNull();
    expect(await jsonParser.parse('package.json', '{ // c\n "a": 1 }', signal)).not.toBeNull();
    // ~1.3 MB of TypeScript: more than one fs.read (1 MiB), read on in pages and gated like any file.
    const big = Array.from({ length: 60_000 }, (_, n) => `export const value${String(n)} = ${String(n)};`).join('\n');
    const ran = await runOne(
      [
        [
          call('c1', 'edit_file', {
            path: 'src/big.ts',
            old_string: 'export const value59999 = 59999;',
            new_string: 'export const value59999 = ;',
          }),
          done('tool_use'),
        ],
        say('ok'),
      ],
      { switches: () => Promise.resolve(on({ syntaxGate: true })), syntaxGate },
      { files: { 'src/big.ts': `${big}\n` } },
    );
    expect(ran.tools[0]?.rule).toBe('quality.syntax');
    expect(ran.tools[0]?.message).toContain('src/big.ts:60000');
    expect(ran.tools[0]?.message).toContain('make both halves in ONE edit');
  });

  it('with syntaxGate off the broken edit lands, exactly as before round two', async () => {
    let asked = 0;
    const counting: SyntaxGatePort = {
      check: (input) => {
        asked += 1;
        return syntaxGate.check(input);
      },
    };
    const ran = await runOne(
      [[breakingEdit, done('tool_use')], say('Done.')],
      {
        switches: () => Promise.resolve(QUALITY_ALL_OFF),
        syntaxGate: counting,
      },
      { files: { 'src/add.ts': GOOD_TS } },
    );
    expect(asked).toBe(0);
    expect(ran.tools[0]?.ok).toBe(true);
    expect(await readFile(path.join(ran.rig.root, 'src/add.ts'), 'utf8')).toContain('return a + ;');
  });

  it('mutant syntax-allows-broken: a parser that never finds an error is caught', async () => {
    const blind: SyntaxParser[] = BUILT_IN_PARSERS.map((parser) => ({ ...parser, parse: () => Promise.resolve(null) }));
    expect(await brokenEditRefused(createSyntaxGate({ parsers: blind }))).toBe(false);
  });

  it('the parsers: TypeScript sees syntax only (never types); JSON needs JSONC only where a file allows it', async () => {
    const signal = new AbortController().signal;
    const ts = typescriptParser();
    expect(await ts.parse('a.ts', 'const x: number = "a type error, not syntax";', signal)).toBeNull();
    expect(await ts.parse('a.tsx', 'export const A = () => <div>;', signal)).not.toBeNull();
    expect(await ts.parse('a.mjs', 'export default function () { return 1 }', signal)).toBeNull();
    expect(await jsonParser.parse('package.json', '{ "a": 1, }', signal)).not.toBeNull();
    expect(await jsonParser.parse('tsconfig.base.json', '{ /* c */ "a": "//not a comment", }', signal)).toBeNull();
    // A TypeScript that cannot be loaded: every TS file passes through, never a refusal on a check that did not run.
    const missing = typescriptParser(() => Promise.reject(new Error('no typescript')));
    expect(await missing.parse('a.ts', 'const = ;', signal)).toBe('unavailable');
  });
});

// ── the done gate ────────────────────────────────────────────────────────────────────────────────────────────

const writeCode = call('w1', 'write_file', { path: 'src/new.ts', content: GOOD_TS });
/** The model's fix: another edit of the same file (the tree changes, so it is verified again). */
const writeFix = (n: number): ModelEvent =>
  call(`fix${String(n)}`, 'write_file', {
    path: 'src/new.ts',
    content: `${GOOD_TS}// fix ${String(n)}\n`,
    overwrite: true,
  });

/** Every text the model was told (user messages), over the whole conversation. */
const toldTexts = (r: Rig): string =>
  (r.model.requests.at(-1)?.messages ?? [])
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.content.map((part) => (part.type === 'text' ? part.text : '')))
    .join('\n');

const redReport = (detail: string): VerifierReportWithDone => ({
  checksRun: [{ name: `done tests "unit": ${detail}`, ok: false }],
  checksSkipped: [],
  changedPaths: ['src/new.ts'],
  coveredPaths: [],
  definitionVersion: 2,
  results: [{ checkId: 'unit', kind: 'tests', outcome: 'failed', detail, durationMs: 1 }],
  mutation: null,
  agrees: false,
});
const greenReport: VerifierReportWithDone = {
  ...redReport(''),
  checksRun: [{ name: 'done tests "unit"', ok: true }],
  results: [{ checkId: 'unit', kind: 'tests', outcome: 'passed', detail: null, durationMs: 1 }],
  agrees: true,
};
const outcomeOf = (report: VerifierReportWithDone): CloseOutcome =>
  report.agrees
    ? { state: 'done', verdict: { report, reasons: [] } }
    : {
        state: 'returned',
        verdict: { report, reasons: [`done tests "unit" failed: ${report.results[0]?.detail ?? ''}`] },
        message: `Not done: the verifier does not agree (definition of done v2).\n- done tests "unit" failed: ${report.results[0]?.detail ?? ''}`,
      };

/** A host verifier with its close gate: red for the first `redTimes` checks, then green. */
function closingVerifier(redTimes: number): {
  verifier: (request: unknown) => Promise<VerifierReport>;
  asked: () => number;
  reported: () => number;
} {
  let asked = 0;
  let reported = 0;
  const reportNow = (): VerifierReportWithDone =>
    asked <= redTimes ? redReport('2 of 9 failed on 4f2a1c0') : greenReport;
  const report = (): Promise<VerifierReport> => {
    reported += 1;
    return Promise.resolve(reportNow());
  };
  const close: CloseGate = () => {
    asked += 1;
    return Promise.resolve(outcomeOf(reportNow()));
  };
  return { verifier: withCloseGate(report, close), asked: () => asked, reported: () => reported };
}

/** The property: a red change is sent back with what failed, and the turn ends `done` only once it is green. */
async function redTurnSentBack(gate: StopGatePort): Promise<boolean> {
  const host = closingVerifier(1);
  const ran = await runOne(
    [[writeCode, done('tool_use')], say('Done: added it.'), [writeFix(1), done('tool_use')], say('Fixed it.')],
    { switches: () => Promise.resolve(on({ stopGate: true })), doneGate: gate },
    { runtime: { harness: { dataFolder: '.cuck', verifier: host.verifier } } },
  );
  const toldText = toldTexts(ran.rig);
  const result =
    ran.turn.status === 'done' &&
    ran.rig.model.requests.length === 4 &&
    toldText.includes('Not done yet') &&
    toldText.includes('2 of 9 failed on 4f2a1c0') &&
    toldText.includes('(definition of done v2)') &&
    toldText.includes(`sent back 1 of ${String(MAX_QUALITY_RETURNS)}`);
  await open?.cleanup();
  open = null;
  return result;
}

/**
 * The property: past the cap a red change ends `interrupted` with "not done: <check>", never `done`. The model edits
 * before each end of turn (`edits`), so each one is verified anew; without edits the tree is judged once.
 */
async function capEndsNotDone(gate: StopGatePort, edits = true): Promise<{ ok: boolean; asked: number }> {
  const host = closingVerifier(Number.POSITIVE_INFINITY);
  const replies: ScriptedReply[] = [[writeCode, done('tool_use')], say('Done.')];
  for (let round = 1; round <= MAX_QUALITY_RETURNS + 1; round += 1) {
    if (edits) replies.push([writeFix(round), done('tool_use')]);
    replies.push(say('Done.'));
  }
  const ran = await runOne(
    replies,
    { switches: () => Promise.resolve(on({ stopGate: true })), doneGate: gate },
    { runtime: { harness: { dataFolder: '.cuck', verifier: host.verifier } } },
  );
  const ok =
    ran.turn.status === 'interrupted' &&
    (ran.turn.error ?? '').startsWith('not done: done tests "unit" failed: 2 of 9 failed');
  await open?.cleanup();
  open = null;
  return { ok, asked: host.asked() };
}

describe('the done gate', () => {
  it('sends a red change back with what failed; the turn ends done once it is green', async () => {
    expect(await redTurnSentBack(doneGate)).toBe(true);
  });

  it('is bounded: past the cap the turn ends not done, asked once per end of turn that changed the tree', async () => {
    const result = await capEndsNotDone(doneGate);
    expect(result.ok).toBe(true);
    expect(result.asked).toBe(MAX_QUALITY_RETURNS + 1);
    // An unchanged tree (no tool step since) is judged once: ending the turn again re-verifies nothing.
    const unchanged = await capEndsNotDone(doneGate, false);
    expect(unchanged.ok).toBe(true);
    expect(unchanged.asked).toBe(1);
  });

  it('mutant stop-loop-unbounded: a gate that keeps sending back past the cap never ends the turn as not done', async () => {
    // The gate's own cap, removed: it keeps answering `return` (the loop's bound still ends it, as `not done`; the
    // property is that the gate HALTS at the cap with the check, which this mutant never does).
    let returnedAtCap = false;
    const unbounded: StopGatePort = {
      id: 'done',
      switch: 'stopGate',
      async atStop(input) {
        const verdict = await doneGate.atStop({ ...input, returns: 0 });
        if (input.returns >= MAX_QUALITY_RETURNS && verdict.verdict === 'return') returnedAtCap = true;
        return verdict;
      },
    };
    await capEndsNotDone(unbounded);
    expect(returnedAtCap).toBe(true);
    // The real gate halts itself at the cap.
    let haltedAtCap = false;
    const real: StopGatePort = {
      id: 'done',
      switch: 'stopGate',
      async atStop(input) {
        const verdict = await doneGate.atStop(input);
        if (input.returns >= MAX_QUALITY_RETURNS && verdict.verdict === 'halt') haltedAtCap = true;
        return verdict;
      },
    };
    expect((await capEndsNotDone(real)).ok).toBe(true);
    expect(haltedAtCap).toBe(true);
  });

  it('a red turn that stops to ask the person ends not done with the question, never sent back', async () => {
    const host = closingVerifier(Number.POSITIVE_INFINITY);
    const ran = await runOne(
      [[writeCode, done('tool_use')], say('I added the module. Should I also migrate the old callers?')],
      { switches: () => Promise.resolve(on({ stopGate: true })) },
      { runtime: { harness: { dataFolder: '.cuck', verifier: host.verifier } } },
    );
    expect(ran.turn.status).toBe('interrupted');
    expect(ran.turn.error ?? '').toContain('stopped to ask the person');
    expect(ran.turn.error ?? '').toMatch(/^not done: done tests "unit" failed/);
    // One model call after the edit: nothing was pushed past the question.
    expect(ran.rig.model.requests).toHaveLength(2);
    expect(host.asked()).toBe(1);
  });

  it('a red turn whose model says "Cannot pass: <why>" ends at once as not done with the reason', async () => {
    const host = closingVerifier(Number.POSITIVE_INFINITY);
    const ran = await runOne(
      [
        [writeCode, done('tool_use')],
        say('Done.'),
        [writeFix(1), done('tool_use')],
        say('The suite needs a database.\nCannot pass: the unit tests need Postgres, which this machine lacks'),
      ],
      { switches: () => Promise.resolve(on({ stopGate: true })) },
      { runtime: { harness: { dataFolder: '.cuck', verifier: host.verifier } } },
    );
    expect(ran.turn.status).toBe('interrupted');
    expect(ran.turn.error ?? '').toContain('cannot pass: the unit tests need Postgres');
    // Sent back once (the first "Done."), then halted on its word: no third round.
    expect(ran.rig.model.requests).toHaveLength(4);
    expect(toldTexts(ran.rig)).toContain('Cannot pass: <why>');
  });

  it('mutant gate-reports-only: a gate that judges and always passes is caught', async () => {
    const reportsOnly: StopGatePort = {
      id: 'done',
      switch: 'stopGate',
      async atStop(input) {
        await doneGate.atStop(input);
        return PASS;
      },
    };
    expect(await redTurnSentBack(reportsOnly)).toBe(false);
  });

  it('mutant cap-reads-as-done: a gate that passes at the cap is caught', async () => {
    const givesUp: StopGatePort = {
      id: 'done',
      switch: 'stopGate',
      atStop: (input) => (input.returns >= MAX_QUALITY_RETURNS ? Promise.resolve(PASS) : doneGate.atStop(input)),
    };
    expect((await capEndsNotDone(givesUp)).ok).toBe(false);
  });

  it('verifies once per turn end: the known unknowns read the verdict the gate just passed', async () => {
    const host = closingVerifier(0);
    const ran = await runOne(
      [[writeCode, done('tool_use')], say('Done.')],
      { switches: () => Promise.resolve(on({ stopGate: true })) },
      { runtime: { harness: { dataFolder: '.cuck', verifier: host.verifier } } },
    );
    expect(ran.turn.status).toBe('done');
    expect([host.asked(), host.reported()]).toEqual([1, 0]);
    const parts = ran.rig.events.filter((event) => event.type === 'part' && event.part.type === 'known_unknowns');
    expect(parts).toHaveLength(1);
  });

  it('a required check that could not run never sends back: the turn ends, its known unknowns say it did not run', async () => {
    const unrun: VerifierReportWithDone = {
      ...redReport(''),
      checksRun: [],
      checksSkipped: [{ name: 'done command "typecheck ."', reason: 'error on 4f2a1c0' }],
      results: [
        { checkId: 'typecheck .', kind: 'command', outcome: 'error', detail: 'error on 4f2a1c0', durationMs: 1 },
      ],
    };
    let asked = 0;
    const close: CloseGate = () => {
      asked += 1;
      return Promise.resolve({
        state: 'returned',
        verdict: { report: unrun, reasons: ['done command "typecheck ." error: error on 4f2a1c0'] },
        message: 'Not done',
      });
    };
    const ran = await runOne(
      [[writeCode, done('tool_use')], say('Done.'), say('Done again.')],
      { switches: () => Promise.resolve(on({ stopGate: true })) },
      { runtime: { harness: { dataFolder: '.cuck', verifier: withCloseGate(() => Promise.resolve(unrun), close) } } },
    );
    expect(ran.turn.status).toBe('done');
    expect(ran.rig.model.requests).toHaveLength(2);
    expect(asked).toBe(1);
    const part = ran.rig.events.find((event) => event.type === 'part' && event.part.type === 'known_unknowns');
    expect(JSON.stringify(part)).toContain('typecheck .');
  });

  it('a turn that changed nothing is not judged; nothing to judge it by passes', async () => {
    const host = closingVerifier(Number.POSITIVE_INFINITY);
    const ran = await runOne(
      [say('Nothing to change.')],
      { switches: () => Promise.resolve(on({ stopGate: true })) },
      { runtime: { harness: { dataFolder: '.cuck', verifier: host.verifier } } },
    );
    expect(ran.turn.status).toBe('done');
    expect(host.asked()).toBe(0);
    await open?.cleanup();
    open = null;
    // No verifier at all (no tests the turn ran, no invariants): the change passes, the known unknowns say so.
    const bare = await runOne([[writeCode, done('tool_use')], say('Done.')], {
      switches: () => Promise.resolve(on({ stopGate: true })),
    });
    expect(bare.turn.status).toBe('done');
  });

  it('without a close gate, the runtime report: a check that ran and failed sends back, a skipped one never', async () => {
    const plain = (ok: boolean): VerifierReport => ({
      checksRun: [{ name: 'tests job-1 (2 of 5)', ok }],
      checksSkipped: [{ name: 'lint', reason: 'not configured' }],
      changedPaths: ['src/new.ts'],
      coveredPaths: [],
    });
    let calls = 0;
    const ran = await runOne(
      [[writeCode, done('tool_use')], say('Done.'), [writeFix(1), done('tool_use')], say('Fixed.')],
      { switches: () => Promise.resolve(on({ stopGate: true })) },
      {
        runtime: {
          harness: {
            dataFolder: '.cuck',
            verifier: () => {
              calls += 1;
              return Promise.resolve(plain(calls > 1));
            },
          },
        },
      },
    );
    expect(ran.turn.status).toBe('done');
    expect(toldTexts(ran.rig)).toContain('tests job-1 (2 of 5) failed');
    expect(toldTexts(ran.rig)).not.toContain('lint');
  });

  it('judgeDone answers the close gate first, and null when the host has nothing to judge', async () => {
    const r = await rig({});
    open = r;
    const session = await r.session('bypass');
    const harness = r.runtime.harness;
    const signal = new AbortController().signal;
    const none = await judgeDone({ ports: r.ports, harness, session, changedPaths: ['a.ts'], signal });
    expect(none).toBeNull();
    const nothing: CloseGate = () => Promise.resolve(null);
    const marked = withCloseGate(() => Promise.resolve(redReport('x')), nothing);
    const judged = await judgeDone({
      ports: r.ports,
      harness: { ...harness, verifier: marked },
      session,
      changedPaths: ['a.ts'],
      signal,
    });
    // The close gate decides; its "nothing to judge" is not overridden by the report.
    expect(judged).toBeNull();
    expect(doneStopGate().id).toBe('done');
  });
});

// ── finish_task ──────────────────────────────────────────────────────────────────────────────────────────────

describe('finish_task closes through the close gate', () => {
  it('a red definition answers as the call’s result, nothing is reported finished; green reports as before', async () => {
    const host = closingVerifier(1);
    const ran = await runOne(
      [
        [writeCode, done('tool_use')],
        [call('f1', 'finish_task', {}), done('tool_use')],
        [call('f2', 'finish_task', {}), done('tool_use')],
        say('Done.'),
      ],
      null,
      { runtime: { harness: { dataFolder: '.cuck', verifier: host.verifier } } },
    );
    const finishes = ran.tools.filter((tool) => tool.name === 'finish_task');
    expect(finishes.map((tool) => tool.ok)).toEqual([false, true]);
    expect(finishes[0]?.message).toContain('2 of 9 failed on 4f2a1c0');
    expect(finishes[0]?.message).toContain('call finish_task again');
    expect(finishes[0]?.message).toContain('Not finished: the checks of this change are red.');
    const parts = ran.rig.events.filter((event) => event.type === 'part' && event.part.type === 'known_unknowns');
    expect(parts).toHaveLength(1);
  });

  it('judges the turn’s own change, shares the returns with the stop gate, and reuses its verdict', async () => {
    const seen: (readonly string[])[] = [];
    let asked = 0;
    const close: CloseGate = (request) => {
      asked += 1;
      seen.push(request.changedPaths);
      return Promise.resolve(outcomeOf(redReport('2 of 9 failed on 4f2a1c0')));
    };
    const verifier = withCloseGate(() => Promise.resolve(redReport('x') as VerifierReport), close);
    const replies: ScriptedReply[] = [[writeCode, done('tool_use')]];
    for (let n = 1; n <= MAX_QUALITY_RETURNS; n += 1)
      replies.push([call(`f${String(n)}`, 'finish_task', {}), done('tool_use')], [writeFix(n), done('tool_use')]);
    replies.push([call('fz', 'finish_task', {}), done('tool_use')], say('Done.'));
    const ran = await runOne(
      replies,
      { switches: () => Promise.resolve(on({ stopGate: true })) },
      {
        files: { 'notes/mine.ts': 'export const mine = 1;\n' },
        runtime: { harness: { dataFolder: '.cuck', verifier } },
      },
    );
    // Only the turn's own change, never the person's other files.
    expect(seen[0]).toEqual(['src/new.ts']);
    const finishes = ran.tools.filter((tool) => tool.name === 'finish_task');
    expect(finishes.every((tool) => !tool.ok)).toBe(true);
    expect(finishes[MAX_QUALITY_RETURNS - 1]?.message).toContain('This was the last of');
    // The stop gate counts finish_task's returns: the turn ends not done at once, never sent back again.
    expect(ran.turn.status).toBe('interrupted');
    expect(ran.turn.error ?? '').toMatch(/^not done: done tests "unit" failed/);
    // finish ×4 each verified (a tool step ran between), the stop gate reused the last one (no step since).
    expect(asked).toBe(MAX_QUALITY_RETURNS + 1);
  });

  it('without a close gate finish_task reports and never refuses (as before round two)', async () => {
    const ran = await runOne(
      [[writeCode, done('tool_use')], [call('f1', 'finish_task', {}), done('tool_use')], say('Done.')],
      null,
      { runtime: { harness: { dataFolder: '.cuck', verifier: () => Promise.resolve(redReport('x')) } } },
    );
    expect(ran.tools.find((tool) => tool.name === 'finish_task')?.ok).toBe(true);
  });
});

// ── the real verifier behind the close gate ──────────────────────────────────────────────────────────────────

const definition: DoneDefinition = {
  projectId: 'p1',
  version: 3,
  checks: [
    { kind: 'command', id: 'typecheck .', label: 'typecheck .', command: 'pnpm run typecheck', expectExit: 0 },
    { kind: 'tests', id: 'tests', command: 'vitest run a.test.ts', filter: null },
  ],
  required: ['typecheck .', 'tests'],
  mutation: { enabled: false, maxMutants: 0, timeoutMs: 0 },
  source: 'prover',
  updatedAt: 0,
};

type Runs = Readonly<Record<string, DoneCommandOutcome>>;
const ran = (status: DoneCommandOutcome['status'], failures: readonly string[] = []): DoneCommandOutcome => ({
  status,
  detail: `${status} on 4f2a1c0`,
  jobId: null,
  durationMs: 1,
  failures,
});

/** The real `createDoneVerifier` and `closeTask`, over fake commands (`now`: the tree as it is; `before`: before). */
function realVerifier(now: Runs, before: Runs | null) {
  const commands: DoneCommandPort = {
    run: (request) => Promise.resolve(now[request.command ?? ''] ?? ran('passed')),
    ...(before === null
      ? {}
      : { runBefore: (request) => Promise.resolve(before[request.command ?? ''] ?? ran('passed')) }),
  };
  const verifier = createDoneVerifier({
    definition: () => Promise.resolve(definition),
    commands,
    workspace: null,
    preview: null,
    invariants: () => Promise.resolve([]),
    now: () => 0,
  });
  const taskOf = (): Promise<DoneTask> =>
    Promise.resolve({ id: 't', sessionId: 's', projectId: 'p1', changedPaths: ['src/a.ts'], addedTests: [] });
  return withCloseGate(harnessVerifier(verifier, taskOf), async (request) =>
    closeTask(verifier, await taskOf(), request.signal),
  );
}

async function judgeReal(now: Runs, before: Runs | null) {
  const r = await rig({});
  open = r;
  const session = await r.session('bypass');
  const judged = await judgeDone({
    ports: r.ports,
    harness: { ...r.runtime.harness, verifier: realVerifier(now, before) },
    session,
    changedPaths: ['src/a.ts'],
    signal: new AbortController().signal,
  });
  await r.cleanup();
  open = null;
  return judged;
}

describe('the close gate over the real verifier (structured verdicts, the tree before the change)', () => {
  it('a failing command is returned; one that could not start is unverified; all green is done', async () => {
    const red = await judgeReal({ 'pnpm run typecheck': ran('failed', ['src/a.ts: TS2322 nope']) }, null);
    expect(red?.state).toBe('returned');
    expect(red?.state === 'returned' ? red.reasons[0] : '').toContain('done command "typecheck ." failed');
    expect(red?.state === 'returned' ? red.version : null).toBe(3);
    const unrun = await judgeReal({ 'vitest run a.test.ts': ran('error') }, null);
    expect(unrun?.state).toBe('unverified');
    expect((await judgeReal({}, null))?.state).toBe('done');
  });

  it('a red that was already red before the change is unverified; a NEW failure in it is returned', async () => {
    const same = ['src/a.ts: TS2322 old'];
    const already = await judgeReal(
      { 'pnpm run typecheck': ran('failed', same) },
      { 'pnpm run typecheck': ran('failed', same) },
    );
    expect(already?.state).toBe('unverified');
    expect(already?.state === 'unverified' ? already.reasons[0] : '').toContain('already red before this change');
    const added = await judgeReal(
      { 'pnpm run typecheck': ran('failed', [...same, 'src/a.ts: TS2345 mine']) },
      { 'pnpm run typecheck': ran('failed', same) },
    );
    expect(added?.state).toBe('returned');
    expect(added?.state === 'returned' ? added.reasons[0] : '').toContain('new since before the change');
    // Green before the change: the change made it red.
    const made = await judgeReal({ 'pnpm run typecheck': ran('failed', same) }, {});
    expect(made?.state).toBe('returned');
  });

  it('mutant reason-format drift: the verdict is sorted by the verifier, never read back from its text', async () => {
    // The close gate's reasons reworded (as a verifier.ts format change would): the gate still sees one red check.
    const verifier = realVerifier({ 'pnpm run typecheck': ran('failed') }, null);
    const close = async (request: Parameters<CloseGate>[0]): Promise<CloseOutcome | null> => {
      const outcome = await closeGateOf(verifier)?.(request);
      if (outcome == null || outcome.state === 'done') return outcome ?? null;
      const reworded = outcome.verdict.reasons.map((reason) => reason.replace(' failed', ' -> failed'));
      return { ...outcome, verdict: { ...outcome.verdict, reasons: reworded } };
    };
    const r = await rig({});
    open = r;
    const session = await r.session('bypass');
    const judged = await judgeDone({
      ports: r.ports,
      harness: { ...r.runtime.harness, verifier: withCloseGate(() => Promise.resolve(null), close) },
      session,
      changedPaths: ['src/a.ts'],
      signal: new AbortController().signal,
    });
    expect(judged?.state).toBe('returned');
  });
});
