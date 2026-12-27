/**
 * Round two's seams (A5.42, docs/architecture/quality-program.md): with the stubs in place a recorded turn is BYTE
 * for byte the turn of the code before round two (no quality bundle at all), whatever the switches say: every switch
 * off, the tiered defaults, every switch on. Then the negative controls: a stub that changes a turn (a syntax gate
 * that refuses, a stop gate that sends back, a trailer, a mask) is caught by the same comparison while its switch is
 * on, and is NOT asked while its switch is off (the switch is what gates the seam).
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  type ModeCeiling,
  type RuntimeEvent,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import {
  addOne,
  ALLOW,
  checkStopGate,
  inertQualityHooks,
  leaveOneOut,
  MAX_QUALITY_RETURNS,
  parseQualityArm,
  PASS,
  QUALITY_ALL_OFF,
  QUALITY_ARMS,
  QUALITY_DEFAULTS,
  QUALITY_ITEMS,
  QUALITY_SWITCH_KEYS,
  qualityHooks,
  resolveQualitySwitches,
  type FileStateEvent,
  type QualityHooks,
  type QualitySwitches,
  type ReviewInput,
} from '@cuckcode/agent-runtime/quality';
import { QUALITY_CHECK_KINDS, QUALITY_CHECK_SWITCHES, CHECK_KINDS } from '@cuckcode/agent-runtime/checks';
import { QUALITY_POLICY_RULES, qualityPolicyText, TURN_END_REVIEW_TARGET } from '@cuckcode/agent-runtime';
import {
  countingIds,
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  scriptedModel,
  type ScriptedReply,
} from '@cuckcode/agent-runtime/testing';
import { CODE_QUALITY_SWITCH_KEYS } from '../../../src/api/contract/quality.ts';
import { jsonSchemaOf, noteTools, person, type Effects } from '../agent-runtime/support.ts';
import { QUALITY_CHECKS, runQualityCheck } from '../../../packages/agent-runtime/src/verifier/checks.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 12 };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };

const writeCall = { type: 'tool_use', id: 'call-1', name: 'write_note', input: { path: 'notes/a.md' } } as const;
const readCall = { type: 'tool_use', id: 'call-2', name: 'read_note', input: { path: 'notes/a.md' } } as const;
/** The recorded turn: think, write a note, read it back, say done. */
const SCRIPT: readonly ScriptedReply[] = [
  [{ type: 'text.delta', text: 'Writing the note.' }, writeCall, done('tool_use')],
  [{ type: 'text.delta', text: 'Checking it.' }, readCall, done('tool_use')],
  [{ type: 'text.delta', text: 'Done: the note is written.' }, done('end_turn')],
];

interface Recorded {
  readonly turn: unknown;
  readonly requests: unknown;
  readonly events: readonly RuntimeEvent[];
  readonly writes: readonly string[];
}

/** One turn on a fresh "machine" (same ids, same clock), recorded whole. */
async function record(quality: QualityHooks | undefined, script: readonly ScriptedReply[] = SCRIPT): Promise<Recorded> {
  const clock = manualClock();
  const newId = countingIds('x');
  const sessions = memorySessionStore(newId, clock);
  const model = scriptedModel(script);
  const effects: Effects = { writes: [], hangNext: false };
  const runtime = createRuntime(fakePorts({ model, sessions, clock, newId }), PROFILE, {
    jsonSchemaOf,
    extraToolSets: [noteTools(effects)],
    system: () => 'You are the agent.',
    ...(quality === undefined ? {} : { quality }),
  });
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
  const io = person();
  const turn = await runtime.runTurn(session.id, 'write the note', io, new AbortController().signal);
  // Requests are compared whole except their signal (an AbortSignal is not data).
  const requests = model.requests.map(({ signal: _signal, ...rest }) => rest);
  return { turn, requests, events: withoutEndReviewStatus(io.events), writes: effects.writes };
}

/**
 * The status line's "the answer is done, the reviewer is checking the change" (a `reviewing` activity for
 * TURN_END_REVIEW_TARGET, then its clearing `null`) is said whenever a stop gate's switch is on, stub or not: it is
 * what the page shows while the gates run, never part of the turn. Everything else is compared byte for byte.
 */
function withoutEndReviewStatus(events: readonly RuntimeEvent[]): readonly RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  let skipClear = false;
  for (const event of events) {
    if (event.type === 'activity') {
      if (event.activity?.kind === 'reviewing' && event.activity.target === TURN_END_REVIEW_TARGET) {
        skipClear = true;
        continue;
      }
      if (event.activity === null && skipClear) {
        skipClear = false;
        continue;
      }
    }
    out.push(event);
  }
  return out;
}

const bytes = (recorded: Recorded): string => JSON.stringify(recorded);

const withSwitches = (switches: QualitySwitches, ports: Omit<Parameters<typeof qualityHooks>[0], 'switches'> = {}) =>
  qualityHooks({ ...ports, switches: () => Promise.resolve(switches) });

describe('the seams are inert with the stubs in place', () => {
  it('a recorded turn is byte-identical to the code before round two, at every standard arm', async () => {
    const before = bytes(await record(undefined));
    expect((JSON.parse(before) as { turn: { status: string } }).turn.status).toBe('done');
    for (const arm of Object.values(QUALITY_ARMS)) {
      const switches = resolveQualitySwitches({ arm }).switches;
      expect(bytes(await record(inertQualityHooks(switches))), arm.name).toBe(before);
    }
    // Every single switch on alone (add-one screening) and every switch off alone (leave-one-out) too.
    for (const key of QUALITY_SWITCH_KEYS) {
      for (const arm of [addOne(key), leaveOneOut(key)]) {
        const switches = resolveQualitySwitches({ arm }).switches;
        expect(bytes(await record(inertQualityHooks(switches))), arm.name).toBe(before);
      }
    }
  });
});

describe('negative controls: a stub that changes a turn is caught', () => {
  it('a syntax gate that refuses: caught while syntaxGate is on, never asked while it is off', async () => {
    const before = bytes(await record(undefined));
    let asked = 0;
    const refusing = {
      check: () => {
        asked += 1;
        return Promise.resolve({
          allow: false,
          ruleId: 'quality.syntax',
          message: 'line 3: unexpected token',
        } as const);
      },
    };
    const on = await record(withSwitches({ ...QUALITY_ALL_OFF, syntaxGate: true }, { syntaxGate: refusing }), [
      SCRIPT[0] ?? [],
      SCRIPT[1] ?? [],
      SCRIPT[2] ?? [],
    ]);
    expect(bytes(on)).not.toBe(before);
    expect(on.writes).toEqual([]); // the write never ran
    const steps = (
      on.turn as { steps: { kind: string; decision?: string; outcome?: { refusal?: { ruleId: string } } }[] }
    ).steps;
    const refused = steps.find((step) => step.kind === 'tool' && step.decision === 'refused');
    expect(refused?.outcome?.refusal?.ruleId).toBe('quality.syntax');
    asked = 0;
    const off = await record(withSwitches(QUALITY_ALL_OFF, { syntaxGate: refusing }));
    expect(asked).toBe(0);
    expect(bytes(off)).toBe(before);
  });

  it('test protection that refuses is caught under testProtect only', async () => {
    const before = bytes(await record(undefined));
    const refusing = {
      check: () => Promise.resolve({ allow: false, ruleId: 'quality.tests', message: 'an existing test' } as const),
      assertionFlags: () => [],
    };
    expect(
      bytes(await record(withSwitches({ ...QUALITY_ALL_OFF, testProtect: true }, { testProtect: refusing }))),
    ).not.toBe(before);
    expect(bytes(await record(withSwitches(QUALITY_ALL_OFF, { testProtect: refusing })))).toBe(before);
    const allowing = { check: () => Promise.resolve(ALLOW), assertionFlags: () => [] };
    expect(
      bytes(await record(withSwitches({ ...QUALITY_ALL_OFF, testProtect: true }, { testProtect: allowing }))),
    ).toBe(before);
  });

  it('a stop gate that sends back is caught, and the returns are bounded: the turn ends NOT done', async () => {
    const before = bytes(await record(undefined));
    let asked = 0;
    const back = {
      id: 'done',
      switch: 'stopGate' as const,
      atStop: () => {
        asked += 1;
        return Promise.resolve({
          verdict: 'return',
          check: 'typecheck server',
          message: 'the typecheck is red',
        } as const);
      },
    };
    const again: ScriptedReply = [{ type: 'text.delta', text: 'Fixed it.' }, done('end_turn')];
    const script = [...SCRIPT, ...Array.from({ length: MAX_QUALITY_RETURNS }, () => again)];
    const on = await record(withSwitches({ ...QUALITY_ALL_OFF, stopGate: true }, { doneGate: back }), script);
    expect(bytes(on)).not.toBe(before);
    const turn = on.turn as { status: string; error: string | null };
    expect(turn.status).toBe('interrupted');
    expect(turn.error).toBe('not done: typecheck server');
    // Asked once per end of turn: the first, then once after each return.
    expect(asked).toBe(MAX_QUALITY_RETURNS + 1);
    const lastRequest = (on.requests as { messages: { content: { text?: string }[] }[] }[]).at(-1);
    expect(lastRequest?.messages.at(-1)?.content[0]?.text).toBe('the typecheck is red');
    asked = 0;
    expect(bytes(await record(withSwitches(QUALITY_ALL_OFF, { doneGate: back })))).toBe(before);
    expect(asked).toBe(0);
  });

  it('a stop gate that throws ends the turn not done (never a success), under its switch only', async () => {
    const throwing = { id: 'done', switch: 'stopGate' as const, atStop: () => Promise.reject(new Error('no runner')) };
    const on = await record(withSwitches({ ...QUALITY_ALL_OFF, stopGate: true }, { doneGate: throwing }));
    expect((on.turn as { status: string }).status).toBe('interrupted');
    expect((on.turn as { error: string }).error).toBe('not done: the done check could not run (no runner)');
  });

  it('a reviewer that finds something is sent back under diffReviewer only (and is never given the steps)', async () => {
    const before = bytes(await record(undefined));
    const seen: string[][] = [];
    const finding = {
      review: (input: ReviewInput) => {
        seen.push(Object.keys(input).sort());
        return Promise.resolve([{ path: 'notes/a.md', line: 1, severity: 'high', failure: 'empty note' } as const]);
      },
    };
    const again: ScriptedReply = [{ type: 'text.delta', text: 'Fixed.' }, done('end_turn')];
    const on = await record(withSwitches({ ...QUALITY_ALL_OFF, diffReviewer: true }, { reviewer: finding }), [
      ...SCRIPT,
      again,
      again,
      again,
    ]);
    expect(bytes(on)).not.toBe(before);
    expect(seen[0]).not.toContain('steps');
    expect(seen[0]).toContain('changedPaths');
    expect(bytes(await record(withSwitches(QUALITY_ALL_OFF, { reviewer: finding })))).toBe(before);
  });

  it('a recitation trailer and a mask change what the model is sent (never the saved history), under their switches', async () => {
    const before = await record(undefined);
    const trailing = { mask: (messages: readonly never[]) => messages, trailer: () => Promise.resolve('Step 2 of 3.') };
    const recited = await record(withSwitches({ ...QUALITY_ALL_OFF, recitation: true }, { context: trailing }));
    expect(bytes(recited)).not.toBe(bytes(before));
    // The saved turn is the same; only the requests carry the trailer.
    expect(JSON.stringify(recited.turn)).toBe(JSON.stringify(before.turn));
    const first = (recited.requests as { messages: { content: { text?: string }[] }[] }[])[0];
    expect(first?.messages.at(-1)?.content.at(-1)?.text).toBe('Step 2 of 3.');
    const masking = {
      mask: () => [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'masked' }] }],
      trailer: () => Promise.resolve(null),
    };
    const masked = await record(withSwitches({ ...QUALITY_ALL_OFF, masking: true }, { context: masking }));
    expect(bytes(masked)).not.toBe(bytes(before));
    expect(bytes(await record(withSwitches(QUALITY_ALL_OFF, { context: trailing })))).toBe(bytes(before));
    expect(bytes(await record(withSwitches(QUALITY_ALL_OFF, { context: masking })))).toBe(bytes(before));
  });

  it('the file-state ledger is fed every step with its intent under fileStateLedger, and never otherwise', async () => {
    const events: FileStateEvent[] = [];
    const ledger = {
      record: (event: FileStateEvent) => (events.push(event), Promise.resolve()),
      snapshot: () => Promise.resolve([]),
    };
    await record(withSwitches({ ...QUALITY_ALL_OFF, fileStateLedger: true }, { fileState: ledger }));
    expect(events.map((event) => [event.tool, event.changed, event.intent])).toEqual([
      ['write_note', ['notes/a.md'], 'Writing the note.'],
      ['read_note', [], 'Checking it.'],
    ]);
    events.length = 0;
    await record(withSwitches(QUALITY_ALL_OFF, { fileState: ledger }));
    expect(events).toEqual([]);
  });
});

describe('the switches', () => {
  it('every item is on by default (2026-11-27); every switch off is the baseline arm', () => {
    for (const item of QUALITY_ITEMS) expect(QUALITY_DEFAULTS[item.key], item.key).toBe(item.on);
    // Every item is typed `on: true` here; the test reads the values at run time all the same.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    expect(QUALITY_ITEMS.filter((item) => !item.on)).toEqual([]);
    expect(Object.values(QUALITY_ALL_OFF).every((value) => !value)).toBe(true);
    expect(new Set(QUALITY_SWITCH_KEYS).size).toBe(QUALITY_SWITCH_KEYS.length);
  });

  it('the arm wins over the project, the project over the default', () => {
    const arm = { name: 'x', switches: { masking: true }, knowledgeMode: null };
    const resolved = resolveQualitySwitches({ project: { masking: false, syntaxGate: false }, arm });
    expect(resolved.switches.masking).toBe(true);
    expect(resolved.from.masking).toBe('arm');
    expect(resolved.switches.syntaxGate).toBe(false);
    expect(resolved.from.syntaxGate).toBe('project');
    expect(resolved.switches.stopGate).toBe(true);
    expect(resolved.from.stopGate).toBe('default');
  });

  it('CUCK_QUALITY_ARM is a standard arm name or strict JSON; anything else is refused, never guessed', () => {
    expect(parseQualityArm(undefined)).toBeNull();
    expect(parseQualityArm('baseline')?.switches).toEqual(QUALITY_ALL_OFF);
    expect(parseQualityArm('{"name":"+masking","switches":{"masking":true},"knowledgeMode":"map"}')).toEqual({
      name: '+masking',
      switches: { masking: true },
      knowledgeMode: 'map',
    });
    expect(() => parseQualityArm('{"switches":{"nope":true}}')).toThrow(/unknown switches nope/);
    expect(() => parseQualityArm('{"knowledgeMode":"some"}')).toThrow(/knowledgeMode/);
    expect(() => parseQualityArm('base line')).toThrow(/neither an arm name nor JSON/);
  });

  it('the contract lists exactly the runtime’s switches, in the same order', () => {
    expect([...CODE_QUALITY_SWITCH_KEYS]).toEqual([...QUALITY_SWITCH_KEYS]);
  });
});

describe('the rules and the check kinds', () => {
  it('a quality rule is shown only while its switch is on; every switch off shows none', () => {
    expect(qualityPolicyText(QUALITY_ALL_OFF)).toBeNull();
    const defaults = qualityPolicyText(QUALITY_DEFAULTS) ?? '';
    for (const rule of QUALITY_POLICY_RULES)
      expect(defaults.includes(rule.rule), rule.id).toBe(QUALITY_DEFAULTS[rule.switch]);
    expect(qualityPolicyText({ ...QUALITY_ALL_OFF, reproFirst: true })).toContain('reproduces it');
  });

  it('the quality check kinds are their own list (the check budget is untouched), each a stub that says so', async () => {
    for (const kind of QUALITY_CHECK_KINDS) expect((CHECK_KINDS as readonly string[]).includes(kind)).toBe(false);
    for (const kind of QUALITY_CHECK_KINDS) {
      expect(QUALITY_CHECKS[kind].kind).toBe(kind);
      expect(QUALITY_SWITCH_KEYS).toContain(QUALITY_CHECK_SWITCHES[kind]);
      const result = await runQualityCheck(
        kind,
        {
          task: { id: 't', sessionId: 's', projectId: 'p', changedPaths: ['a.ts'], addedTests: [] },
          ports: fakePorts({ model: scriptedModel([]) }),
          signal: new AbortController().signal,
        },
        () => 0,
      );
      expect(result.outcome, kind).toBe('skipped');
      // Built by its lane, each says why it skipped: `repro` (TESTS) reads the host's records, which a bare runtime
      // has none of; `review` (REVIEW, A5.48) has no tool host to read the change from; `diff-size` and
      // `duplication` (HYGIENE, A5.49) have no repository to read. A stub: not built yet.
      const built: Record<string, RegExp> = {
        repro: /keeps no repro-first records/,
        review: /no tool host/,
        'diff-size': /no repository/,
        duplication: /no repository/,
      };
      expect(result.detail).toMatch(built[kind] ?? /not built yet/);
    }
  });

  it('a stubbed quality check passes its stop gate (skipped is not failed)', async () => {
    const gate = checkStopGate('diff-size');
    const verdict = await gate.atStop({
      ports: fakePorts({ model: scriptedModel([]) }),
      harness: undefined,
      session: await memorySessionStore(countingIds('s'), manualClock()).createSession({
        projectId: 'p',
        profile: 'code',
        mode: 'ask',
        title: 't',
        parentId: null,
        subagent: null,
      }),
      task: 'x',
      turnId: 't',
      steps: [],
      changedPaths: ['a.ts'],
      lastText: '',
      returns: 0,
      signal: new AbortController().signal,
    });
    expect(verdict).toEqual(PASS);
  });
});
