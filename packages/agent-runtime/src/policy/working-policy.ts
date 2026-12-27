/**
 * The working policy (A4g.14; 2026-11-17): the short set of
 * rules every session starts with, ONE source for all of them. The server's starting context (server/features/tools/
 * session.ts › `instructionSections`), the CLI's local mode (packages/cli/src/instructions.ts), the Build Program
 * template (server/features/workflows/templates/build-program: its rules, its starter's `WORKING-POLICY.md`, its
 * design page) and `run_tests`' default selection (../tools/tests) all read it from here, so none of them can say
 * something the others do not.
 *
 * A project picks `speed-first` (the default) or `thorough`. The difference is MECHANICAL, not only words: the
 * selection a test step gets (`testSelection`) is what `run_tests` runs by default and what the Build Program's merge
 * step checks, so a model that ignores the prompt still runs what the policy says.
 */
import type { QualitySwitchKey, QualitySwitches } from '../quality/switches.ts';

export type TestPolicy = 'speed-first' | 'thorough';
export const TEST_POLICIES = ['speed-first', 'thorough'] as const satisfies readonly TestPolicy[];
export const DEFAULT_TEST_POLICY: TestPolicy = 'speed-first';

/** Where a test run sits in the work: while changing code, at a merge, or at the one late gate. */
export type TestStep = 'change' | 'merge' | 'gate';
export const TEST_STEPS = ['change', 'merge', 'gate'] as const satisfies readonly TestStep[];

export const isTestPolicy = (value: unknown): value is TestPolicy =>
  (TEST_POLICIES as readonly unknown[]).includes(value);

/** What a test step runs under a policy. */
export interface TestSelection {
  readonly policy: TestPolicy;
  readonly step: TestStep;
  /** Only the tests that reach what changed (true), or the whole suite (false). */
  readonly targeted: boolean;
  /** One line saying why, for the tool's answer and the person. */
  readonly why: string;
}

/**
 * The selection for `step` under `policy`: while changing, the touched files' tests (both policies); at a merge, the
 * touched files' tests under speed first and the full set under thorough; at the gate, the full set (both).
 */
export function testSelection(policy: TestPolicy, step: TestStep): TestSelection {
  if (step === 'gate') return { policy, step, targeted: false, why: 'the gate: everything heavy runs once, together' };
  if (step === 'merge' && policy === 'thorough')
    return { policy, step, targeted: false, why: 'thorough: the full set runs at every merge' };
  return {
    policy,
    step,
    targeted: true,
    why:
      step === 'merge'
        ? 'speed first: a merge runs the typecheck and what the change touches; the full set waits for the gate'
        : 'speed first: while changing, only the tests of the files you touched',
  };
}

export interface WorkingPolicyRule {
  readonly id: string;
  /** The rule as one sentence (the same under both policies unless `thorough` says otherwise). */
  readonly rule: string;
  readonly thorough?: string;
  readonly reason: string;
}

/** The rules, in the order they are shown. Each keeps its reason: a rule without one gets argued away. */
export const WORKING_POLICY_RULES: readonly WorkingPolicyRule[] = [
  {
    id: 'policy.change',
    rule: 'While changing code: typecheck the workspace you touched, run the unit tests of the files you changed (`run_tests` with step `change`), and run the change’s own named proof once; no full suites, browser or end-to-end runs, generator or removal checks.',
    reason:
      'Heavy checks re-run at every step were 47% of all machine time on this product’s own build, and nearly every red they found was small.',
  },
  {
    id: 'policy.size',
    rule: 'Size the process to the change: a small, straightforward feature or fix is ONE agent with no separate planning or map step, proven by a typecheck of what it touched and the tests of the files it changed; heavy proof (full suites, generators, browser walks, image builds) waits for one gate per batch, and each deploy target is rebuilt once per batch, not once per feature.',
    reason:
      'Four small features took 55 minutes to 2 hours 50 minutes each, mostly in map steps, per-feature heavy proofs on a loaded machine, and one image per feature deployed in a queue.',
  },
  {
    id: 'policy.merge',
    rule: 'At a merge: merge, regenerate, typecheck, and boot the server once if there is one (`run_tests` with step `merge` runs what the change touches); a typecheck or boot failure is fixed before the next merge.',
    thorough:
      'At a merge: merge, regenerate, typecheck, boot the server once if there is one, and run the full set (`run_tests` with step `merge` runs every test); a red is fixed before the next merge.',
    reason: 'Parallel work meets at shared contracts, and a broken base breaks every later change’s own checks.',
  },
  {
    id: 'policy.gate',
    rule: 'Everything heavy (generators and removal checks, end-to-end and browser runs, full suites, lint, bundles, builds) runs once, together, in the late gate (`run_tests` with step `gate`); its reds are fixed there, traced by the files each change touched.',
    reason: 'After the change, merge batches dropped from 40 minutes–6 hours to 4–5 minutes.',
  },
  {
    id: 'policy.waits',
    rule: 'A wait is code that ends on a structured done (`done: true`), never your judgement that you have waited long enough.',
    reason: 'A waiting agent gave up and returned, the script read any return as done, and a gate started mid-merge.',
  },
  {
    id: 'policy.results',
    rule: 'A step’s result is checked before it counts as done: an agent that returns a non-result (for example “Waiting on the monitor”, an empty text, or no commit when a commit was the deliverable) fails its step, so a resumed workflow re-runs it instead of replaying it from cache.',
    reason:
      'A rebrand step returned “Waiting on the monitor” with 139 files staged and uncommitted; the resume cached it as done, and only the next step’s agent noticed.',
  },
  {
    id: 'policy.restart',
    rule: 'A changed workflow starts again from its saved state (the plan, each lane’s report); never resume a run after editing an early step.',
    reason: 'A workflow’s cache is positional: a resume after an edit re-ran a round’s planning live, mid-round.',
  },
  {
    id: 'policy.dispatcher',
    rule: 'Jobs longer than about a minute go through the dispatcher to any fit machine, never pinned to one without a stated reason.',
    reason: 'Lanes calling one machine directly left the others idle while jobs queued.',
  },
  {
    id: 'policy.measure',
    rule: 'Measure before changing the process: split agent time into coding, testing, building and waiting, and job time into running and queued, before proposing a fix.',
    reason:
      'The breakdown (agents 76% waiting, jobs queued 3.6 times longer than they ran) found the real sink in minutes.',
  },
  {
    id: 'policy.memory',
    rule: 'Before blaming or stopping jobs for memory, measure where it is: reclaimable kernel cache (dentries and inodes a large disk scan left behind) can hold tens of gigabytes and push programs into swap; reclaim it only with the owner’s consent.',
    reason:
      'The job processes held 34 GB while the machine reported 98 GB used; reclaiming the kernel cache, with the owner’s consent, freed 57 GB.',
  },
  {
    id: 'policy.containers',
    rule: 'Every container a test or build starts carries its own CPU and memory ceiling (for Docker: `--cpus`, `--memory` and `--memory-swap`).',
    reason:
      'A container runs in the container daemon’s group, outside the caller’s memory gate: an uncapped browser-test container took 41 cores and 20 GB, and the machine’s load reached 148.',
  },
  {
    id: 'policy.desktop',
    rule: 'Gated jobs yield to the person’s desktop: run them at a low CPU and IO weight, and run fewer at once while the person is at the machine.',
    reason: 'The owner’s desktop became unusable under six parallel heavy jobs.',
  },
  {
    id: 'policy.private-display',
    rule: 'A proof that runs on a person’s machine uses a private display (a virtual screen or a headless browser), never their live desktop.',
    reason: 'Test tabs opened on the owner’s live desktop and stayed there for hours.',
  },
  {
    id: 'policy.scripts',
    rule: 'Never edit a shell script in place while copies of it may be running: write a new file and rename it over the old one, and remember a running copy keeps what it already read.',
    reason:
      'Bash reads a running script by offset, and a job already waiting inside the old copy kept the old slot list.',
  },
  {
    id: 'policy.detached-env',
    rule: 'A detached or backgrounded run inherits a minimal environment: put the tools it calls (the dispatcher, the right Node) on its PATH explicitly.',
    reason:
      'A detached merge gate failed at once with “command not found” (exit 127), and it looked like a test failure.',
  },
  {
    id: 'policy.spend',
    rule: 'A step that spends money on real model calls (an evaluation run, a batch of model requests) asks the person first, saying what it will run; it never starts silently as a side effect of a save.',
    reason:
      'Model calls are billed to the person’s account, and a cost a save started quietly is found only on the bill.',
  },
  {
    id: 'policy.delivered',
    rule: 'Built is not delivered: a deliverable is done when the person can use it where they work (installed on their machine, deployed, in their inbox), proven there.',
    reason: 'A native app was built and gated but never reached the owner’s screen until he asked.',
  },
  {
    id: 'policy.use-it',
    rule: 'Before calling something a person will use done (a page, an app, a command, an API), use it the way they will: start or open it the plain way, with no test-only settings or flags; try each input or control you built or changed and check that what happens matches what it says; and watch its first moments. Report what you saw, and any problem you noticed and left.',
    reason:
      'Builds passed every test and still had a control that did the opposite of its label, a start that went wrong in its first seconds and a page that skipped its own first screen: the tests shared the code’s own assumptions, and every check opened it with a test-only setting.',
  },
];

const POLICY_NAMES: Readonly<Record<TestPolicy, string>> = { 'speed-first': 'speed first', thorough: 'thorough' };

export const workingPolicyName = (policy: TestPolicy): string => POLICY_NAMES[policy];

/** The section's label in the starting context: `Working policy (speed first)`. */
export const workingPolicyLabel = (policy: TestPolicy): string => `Working policy (${POLICY_NAMES[policy]})`;

/** One rule as the prompt and the design page show it. */
export const policyRuleLine = (rule: WorkingPolicyRule, policy: TestPolicy): string =>
  `- ${policy === 'thorough' ? (rule.thorough ?? rule.rule) : rule.rule} Reason: ${rule.reason}`;

/** The policy as the text a session starts with (Markdown). */
export function workingPolicyText(policy: TestPolicy): string {
  const other = policy === 'speed-first' ? 'thorough' : 'speed-first';
  return [
    `# ${workingPolicyLabel(policy)}`,
    '',
    `This project is set to "${POLICY_NAMES[policy]}" (its project setting; the other choice is "${POLICY_NAMES[other]}"). ` +
      '`run_tests` follows it by itself: pass the step you are at (`change`, `merge` or `gate`).',
    '',
    ...WORKING_POLICY_RULES.map((rule) => policyRuleLine(rule, policy)),
  ].join('\n');
}

/** The policy as a starting-context section (shown with its text in the preview). */
export function workingPolicySection(policy: TestPolicy): {
  readonly kind: 'instructions';
  readonly label: string;
  readonly text: string;
  readonly shown: true;
} {
  return { kind: 'instructions', label: workingPolicyLabel(policy), text: workingPolicyText(policy), shown: true };
}

// ── round two's quality rules (A5.42; docs/architecture/quality-program.md) ───────────────────────────────────────

/**
 * A rule that belongs to a round-two item: shown only while that item's switch is on (../quality/switches.ts), so
 * every switch off is the starting context exactly as before round two. They are not `WORKING_POLICY_RULES`: those
 * are the owner's working policy for every project and every reader (the Build Program's starter, the design page);
 * these travel with the item they describe and leave with it when it is retired. The session's starting context
 * gets them from its composer's `rules` slot (server/features/sessions/start-context.ts).
 */
export interface QualityPolicyRule extends WorkingPolicyRule {
  readonly switch: QualitySwitchKey;
}

export const QUALITY_POLICY_RULES: readonly QualityPolicyRule[] = [
  {
    id: 'quality.tests-readonly',
    switch: 'testProtect',
    rule: 'Never edit, delete, skip or weaken an existing test, acceptance item or spec to make it pass; change one only through `propose_test_change` (the person approves) or the next rule. New tests are welcome.',
    reason: 'Models rewrote the tests to pass on 76% of impossible tasks.',
  },
  {
    id: 'quality.tests-follow-request',
    switch: 'testProtect',
    rule: 'When the person asks to change a behaviour, the tests pinning the old one change with it: `declare_test_update` quoting their words, update them to assert the new behaviour at least as strongly, and name each in your reply (file, old → new, the words).',
    reason: 'a test left on the old behaviour undoes the change asked for.',
  },
  {
    id: 'quality.contradiction',
    switch: 'testProtect',
    rule: 'If any other test or acceptance item contradicts the request, or it guards behaviour not asked to change, stop and report it (which, what it expects, what was asked); never edit it to pass.',
    reason: 'One instruction to stop cut test tampering from 92% to 1%.',
  },
  {
    id: 'quality.repro-first',
    switch: 'reproFirst',
    rule: 'Fix a bug by first writing a test that reproduces it and showing it FAIL on the old code; then fix it and show it and the tests near it pass. If you cannot reproduce it, say what you tried: the fix is then unproven.',
    reason: 'Reproduction tests raised resolved bugs by 5 to 13 points.',
  },
  {
    id: 'quality.expected-values',
    switch: 'reproFirst',
    rule: 'Before a test states a number, read the constant or formula it comes from and check it against the requirement; if they disagree, say which is right first.',
    reason: 'a shuttle-cap assertion from memory (120000) disagreed with its constant (108000).',
  },
  {
    id: 'quality.baseline-red',
    switch: 'reproFirst',
    rule: 'Before changing code, run the tests you will rely on and name any red that was already there; a red from before is never blamed on your change.',
    reason: 'a red e2e already on main muddied a touch-target fix’s proof.',
  },
  {
    id: 'quality.reuse',
    switch: 'duplication',
    rule: 'Before writing a helper, search for one that does it and use or extend it; never paste a copy of existing code.',
    reason: 'Assistant-written code duplicated about 8 times more, and the copies drifted.',
  },
  {
    id: 'quality.small-diffs',
    switch: 'diffCap',
    rule: 'Keep each change under about 400 changed lines; split larger work into stacked steps, each with its own proof.',
    reason: 'Review catches defects up to 200–400 changed lines, far fewer past that.',
  },
  {
    id: 'quality.format-own-files',
    switch: 'diffCap',
    rule: 'Run formatters (`prisma format`, `prettier --write`) only on files you changed; check `git diff --stat` stays near your edit.',
    reason: '`prisma format` realigned about 3,000 unrelated schema lines.',
  },
  {
    id: 'quality.property-tests',
    switch: 'propertyTests',
    rule: 'For pure logic (parsers, calculations, transformations), add a property test that states what must hold for every input, beside the examples.',
    reason: 'They found bugs that example tests missed in NumPy, SciPy and Pandas.',
  },
];

/** The quality rules whose switches are on, in order (none: an empty list). */
export const qualityPolicyRules = (switches: QualitySwitches): readonly QualityPolicyRule[] =>
  QUALITY_POLICY_RULES.filter((rule) => switches[rule.switch]);

/** The section's label in the starting context. */
export const QUALITY_RULES_LABEL = 'Quality rules';

/**
 * The most the default quality rules' text may hold (2,358 characters before the follow-request rule, 2026-12-09): a
 * small local model reads every word of every call, so a new rule makes room in the others' words.
 */
export const QUALITY_RULES_MAX_CHARS = 2450;

/** The quality rules as the text a session starts with (Markdown), or null when no rule's switch is on. */
export function qualityPolicyText(switches: QualitySwitches): string | null {
  const rules = qualityPolicyRules(switches);
  if (rules.length === 0) return null;
  return [`# ${QUALITY_RULES_LABEL}`, '', ...rules.map((rule) => policyRuleLine(rule, DEFAULT_TEST_POLICY))].join('\n');
}
