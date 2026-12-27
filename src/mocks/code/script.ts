/**
 * What the mock coding agent says and changes, per scenario (the engine, ./agent.ts, plays them). Data only: every
 * line of text and every edit the agent makes to the sample project (./sample-project.ts) lives here.
 *
 * Scenarios are picked by keywords in the user's message (first match wins):
 *  - `fix-failing-test` ("fix the failing test"): plan → read → edit → permission to run the tests → run → pass;
 *  - `add-function` ("add a multiply function"): plan → read → two edits → summary;
 *  - `explain-file` ("explain src/format.ts"): read → explanation, nothing changed;
 *  - `install` ("install the dependencies"): asks to run `pnpm install` (deny it to see a denied permission);
 *  - `stubborn-test` ("support hours in formatDuration"): edits, the new test keeps failing twice, the agent stops
 *    and asks;
 *  - `crew` ("split this across subagents"): six nested subagents (A2.7), one of which asks in the parent;
 *  - `parent` ("have qwen do it"): parent by request (A5.63): a named worker, a second round of corrections, then an
 *    escalation to a stronger model with its reason (./parent-script.ts);
 *  - `plan-cache` ("plan the price cache"): the session's plan (src/mocks/knowledge.mock.ts › SAMPLE_PLAN) as its
 *    steps; "start the price cache" then records a new step, which stops an approved plan for re-approval;
 *  - `fallback`: says what it can do.
 */
export type AgentScenarioId =
  | 'fix-failing-test'
  | 'add-function'
  | 'explain-file'
  | 'install'
  | 'stubborn-test'
  | 'crew'
  | 'parent'
  | 'plan-cache'
  | 'show-panel'
  | 'fallback';

export interface ScriptEdit {
  readonly path: string;
  readonly summary: string;
  readonly oldText: string;
  readonly newText: string;
}

/** One subagent of the `crew` scenario (its `parent` names another member's `key`, or null for the root's). */
export interface CrewScriptMember {
  readonly key: string;
  readonly parent: string | null;
  readonly role: 'explorer' | 'coder' | 'verifier' | 'researcher' | 'designer' | 'reviewer';
  readonly title: string;
  readonly task: string;
  readonly modelId: string;
  readonly modelReason: string;
  readonly doing: string;
  readonly summary: string;
}

/** Keywords per scenario (all of one group must appear, lowercased), in priority order. */
export const SCENARIO_KEYWORDS: readonly { readonly id: AgentScenarioId; readonly all: readonly string[] }[] = [
  { id: 'plan-cache', all: ['price', 'cache'] },
  { id: 'crew', all: ['subagents'] },
  { id: 'parent', all: ['qwen'] },
  { id: 'stubborn-test', all: ['hours'] },
  { id: 'install', all: ['install'] },
  { id: 'explain-file', all: ['explain'] },
  { id: 'add-function', all: ['multiply'] },
  { id: 'add-function', all: ['add', 'function'] },
  { id: 'fix-failing-test', all: ['fix'] },
  { id: 'fix-failing-test', all: ['failing'] },
  // "show the tests panel", "close the crew panel": the agent's show_panel (last, so no other scenario's words reach it).
  { id: 'show-panel', all: ['panel'] },
];

export const AGENT_SCRIPT = {
  /** The plan scenario: the plan's steps as parts, then (when the message says start) a step beyond it. */
  planCache: {
    planId: 'plan-001',
    steps: [
      { id: 's1', title: 'Add the cache', files: ['src/prices/cache.ts'] },
      { id: 's2', title: 'Read through the cache', files: ['src/prices/load.ts'] },
    ],
    planned: 'Here is the plan for the price cache. Nothing changes until you approve it in the plan panel.',
    start: 'start',
    /** The planning tool that records a deviation, and the kind of one that is beyond any approved plan. */
    deviationTool: 'record_deviation',
    newStepKind: 'new_step',
    newStep: { title: 'Also cache the tax table', reason: 'the tax table is read on every page too' },
    stopped:
      'Caching the tax table too is a step the approved plan does not have, so the plan went back to you: approve the changed plan, or set it aside and I carry on without it.',
  },
  fixFailingTest: {
    intro: "I'll look at the code under test, fix the bug, then run the tests to confirm.",
    todos: ['Read the failing test and the code it tests', 'Fix the bug', 'Run the tests'],
    reads: ['src/math.test.ts', 'src/math.ts'],
    diagnosis: '`add` returns `a - b`, so `add(2, 3)` is `-1` instead of `5`. One character to change.',
    checkpointLabel: 'Before fixing add',
    edit: {
      path: 'src/math.ts',
      summary: 'Make add add instead of subtract',
      oldText: 'export function add(a: number, b: number): number {\n  return a - b;',
      newText: 'export function add(a: number, b: number): number {\n  return a + b;',
    },
    rejected: "Understood, I left `src/math.ts` as it was. Tell me how you'd like it fixed instead.",
    runDenied: "OK, I won't run them. The fix is in place; run `pnpm test` when you're ready.",
    passed: 'All tests pass now. `add` adds again; nothing else changed.',
    stillFailing: 'The tests still fail after the fix; see the results above.',
  },
  addFunction: {
    intro: "I'll add `multiply` next to the other helpers, with a test.",
    todos: ['Read src/math.ts', 'Add multiply and its test'],
    reads: ['src/math.ts'],
    checkpointLabel: 'Before adding multiply',
    edits: [
      {
        path: 'src/math.ts',
        summary: 'Add multiply',
        oldText: 'export function clamp(',
        newText:
          'export function multiply(a: number, b: number): number {\n  return a * b;\n}\n\nexport function clamp(',
      },
      {
        path: 'src/math.test.ts',
        summary: 'Test multiply',
        oldText: "import { add, clamp, subtract } from './math';",
        newText: "import { add, clamp, multiply, subtract } from './math';",
      },
      {
        path: 'src/math.test.ts',
        summary: 'Add the multiply test case',
        oldText: "describe('clamp', () => {",
        newText:
          "describe('multiply', () => {\n  it('multiplies two numbers', () => {\n    expect(multiply(4, 3)).toBe(12);\n  });\n});\n\ndescribe('clamp', () => {",
      },
    ] satisfies readonly ScriptEdit[],
    done: "`multiply` is in `src/math.ts` with a test in `src/math.test.ts`. I didn't run the tests; ask me to if you'd like.",
    rejected: 'I left the files unchanged.',
  },
  explainFile: {
    defaultPath: 'src/format.ts',
    explanations: {
      'src/format.ts':
        '`formatDuration(ms)` turns milliseconds into `m:ss`:\n\n1. whole seconds: `Math.floor(ms / 1000)`;\n2. minutes and the remaining seconds;\n3. seconds padded to two digits, so `65_000` becomes `1:05`.\n\nIt has no hours: `3_665_000` gives `61:05`.',
      'src/math.ts':
        'Three pure helpers: `add`, `subtract` and `clamp`. Note that `add` currently returns `a - b`, which is why its test fails.',
    } as Readonly<Record<string, string>>,
    generic: 'This file is part of the sample library. Ask me about `src/math.ts` or `src/format.ts` for details.',
  },
  install: {
    intro: "I'll install the project's dependencies.",
    command: 'pnpm install',
    denied: "OK, I won't install anything. Run `pnpm install` yourself when you're ready.",
    done: 'Dependencies are up to date.',
  },
  stubbornTest: {
    intro: "I'll add an hours test first, then teach `formatDuration` about hours.",
    todos: ['Add a test for hours', 'Support hours in formatDuration', 'Run the tests'],
    reads: ['src/format.ts', 'src/format.test.ts'],
    checkpointLabel: 'Before adding hours',
    testEdit: {
      path: 'src/format.test.ts',
      summary: 'Test durations over an hour',
      oldText: "    expect(formatDuration(65_000)).toBe('1:05');\n  });",
      newText:
        "    expect(formatDuration(65_000)).toBe('1:05');\n  });\n\n  it('formats hours', () => {\n    expect(formatDuration(3_665_000)).toBe('1:01:05');\n  });",
    },
    attempts: [
      {
        path: 'src/format.ts',
        summary: 'Split out hours',
        oldText: '  const minutes = Math.floor(totalSeconds / 60);',
        newText:
          "  const hours = Math.floor(totalSeconds / 3600);\n  const minutes = Math.floor((totalSeconds % 3600) / 60);\n  if (hours > 0) return `${hours}:${minutes}:${String(totalSeconds % 60).padStart(2, '0')}`;",
      },
      {
        path: 'src/format.ts',
        summary: 'Format the minutes as a string',
        oldText: 'return `${hours}:${minutes}:',
        newText: 'return `${hours}:${String(minutes)}:',
      },
    ] satisfies readonly ScriptEdit[],
    retry: 'Still failing: the hours test expects `1:01:05`. Trying again.',
    giveUp:
      "I've tried twice and `formats hours` still fails (expected `1:01:05`, got `1:1:05`). Should I pad the minutes when there are hours, or would you rather change the expected format?",
    runDenied: "OK, I won't run the tests. The changes are in place.",
  },
  crew: {
    intro: "I'll split this across subagents: one surveys the server, one works on the parser.",
    allowed: 6,
    /** Milliseconds between the crew's steps (the bar and the cards move on each). */
    stepMs: 260,
    /** Each subagent, parents first: its place in the tree, its card's lines, what it reports when done. */
    members: [
      {
        key: 'survey',
        parent: null,
        role: 'explorer',
        title: 'Survey',
        task: 'Survey the server: which routes read the parser.',
        modelId: 'mock-standard',
        modelReason: 'standard: contained change in 2 files',
        doing: 'run_tests pnpm test server',
        summary: 'Two routes read the parser: /parse and /preview.',
      },
      {
        key: 'map',
        parent: 'survey',
        role: 'explorer',
        title: 'Map the server',
        task: 'Map the server’s routes.',
        modelId: 'mock-fast',
        modelReason: 'fast: explore',
        doing: 'run_tests vitest routes',
        summary: 'Mapped 14 routes.',
      },
      {
        key: 'routes',
        parent: 'map',
        role: 'explorer',
        title: 'Read the routes',
        task: 'Read server/routes.ts.',
        modelId: 'mock-fast',
        modelReason: 'fast: explore',
        doing: 'read_file server/routes.ts',
        summary: 'Read server/routes.ts.',
      },
      {
        key: 'parser',
        parent: null,
        role: 'coder',
        title: 'Parser',
        task: 'Make the parser accept trailing commas.',
        modelId: 'mock-standard',
        modelReason: 'standard: feature',
        doing: 'run_tests pnpm test parser',
        summary: 'The parser accepts trailing commas; its tests pass.',
      },
      {
        key: 'tokens',
        parent: 'parser',
        role: 'coder',
        title: 'Tokens',
        task: 'Teach the tokenizer the trailing comma.',
        modelId: 'mock-standard',
        modelReason: 'standard: feature',
        doing: 'run_tests vitest tokens',
        summary: 'The tokenizer emits a trailing-comma token.',
      },
      {
        key: 'edit',
        parent: 'tokens',
        role: 'coder',
        title: 'Edit the parser',
        task: 'Edit src/parse.ts.',
        modelId: 'mock-standard',
        modelReason: 'standard: feature',
        doing: 'edit_file src/parse.ts',
        summary: 'Edited src/parse.ts.',
      },
    ] satisfies readonly CrewScriptMember[],
    /** The subagent whose edit waits on the person, and what it asks to change. */
    asks: { key: 'edit', tool: 'edit_file', path: 'src/parse.ts' },
    /** The permission card's target: the path, and who asked (the parent shows it). */
    askedTarget: (path: string, title: string) => `${path} — asked by ${title}`,
    denied: 'The edit was denied, so that subagent stopped without changing the parser.',
    stopped: 'Stopped.',
    summary: 'Both lines of work are done: the parser accepts trailing commas, and the two routes that read it pass.',
    /** Each finished subagent's spend in US dollars. */
    costUsd: 0.02,
  },
  /** The show_panel scenario: the panel named in the message (else the tests), opened or ("close") closed. */
  showPanel: {
    defaultPanel: 'tests',
    opened: (panel: string) => `I opened the ${panel} panel.`,
    closed: (panel: string) => `I closed the ${panel} panel.`,
  },
  fallback:
    'This is the mock coding agent. Try "fix the failing test", "add a multiply function", "explain src/format.ts", "install the dependencies", "support hours in formatDuration", "split this across subagents" or "have qwen do it".',
  planMode: 'Plan mode is on, so I stopped before changing anything. Switch to another mode to let me make the change.',
  denied: 'That action was denied, so I stopped here.',
  testsOff: "Running tests is turned off for this session, so I didn't run them; run `pnpm test` to check.",
  commandsOff: 'Running commands is turned off for this session; run `pnpm install` yourself.',
  /** The one-line result a read shows: `{path} · {lines} lines`. */
  readResult: (path: string, lines: number) => `${path} · ${String(lines)} lines`,
  readFailed: (path: string, code: string) => `${path}: ${code}`,
} as const;
