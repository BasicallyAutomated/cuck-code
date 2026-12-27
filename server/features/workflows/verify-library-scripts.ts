/**
 * The scripts, descriptions, kits and harnesses verify-workflows' library checks use (A4g.11, A4g.12, A4g.7, A4g.4,
 * A4g.5; ./verify-library.ts). Data only.
 */
import type { CodeHarnessSpec, CodeWorkflowHow, SaveCodeWorkflowKitRequest } from '../../../src/api/contract/index.ts';

export const LIB = {
  /** Two agent steps; `b`'s prompt is spliced in. */
  pair: (b: string) => `export default async function (wf) {
  const a = await wf.agent('plan', { prompt: 'plan it', tier: 'fast' });
  const b = await wf.agent('apply', { prompt: ${JSON.stringify(b)}, tier: 'standard' });
  return [a.text, b.text];
}
`,
  /** Publishes `artifact` (after `log` when `log` is true). */
  build: (log: boolean) => `export default async function (wf) {
  const built = await wf.agent('compile', { prompt: 'compile it', tier: 'fast' });
  ${log ? "await wf.output('log', { lines: 3 });" : ''}
  await wf.output('artifact', { sha: 'abc123', from: built.text });
  return 'built';
}
`,
  /** Starts on build's artifact: reads it from its arguments and checks it in the sandbox. Nothing waits or polls. */
  deploy: `export default async function (wf, args) {
  const seen = await wf.verify('received', ['sh', '-c', 'echo ' + args.trigger.value.sha]);
  return { got: args.trigger.output, sha: args.trigger.value.sha, echoed: seen.output.trim() };
}
`,
  /** Calls `child` (declared) and returns what it answered. */
  caller: `export default async function (wf) {
  const child = await wf.call('ask-child', 'child', { n: 2 });
  return { childStatus: child.status, childResult: child.result };
}
`,
  child: `export default async function (wf, args) {
  return { doubled: args.n * 2 };
}
`,
  /** A check whose output is the machine it ran on. */
  where: `export default async function (wf) {
  const here = await wf.verify('where', ['hostname']);
  return here.output.trim();
}
`,
  /** A converge loop whose answer changes every round: it never settles. */
  neverSettles: `export default async function (wf) {
  return wf.converge('settle', { max: 3 }, (round, w) => w.agent('step', { prompt: 'round ' + round, tier: 'fast' }));
}
`,
  /** A repeat-until loop of 3 rounds (over a harness that allows 2). */
  threeRounds: `export default async function (wf) {
  return wf.repeatUntil('fix', { max: 3, until: () => false }, (round, w) => w.agent('patch', { prompt: 'patch ' + round, tier: 'standard' }));
}
`,
  /** One Frontier step, with a reason (outside a loop). */
  frontier: `export default async function (wf) {
  return wf.agent('think', { prompt: 'think hard', tier: 'frontier', reason: 'the hardest part of the job' });
}
`,
  /** Two standard steps (within the harness). */
  modest: `export default async function (wf) {
  const a = await wf.agent('one', { prompt: 'one', tier: 'standard' });
  const b = await wf.agent('two', { prompt: 'two', tier: 'fast' });
  return [a.text, b.text];
}
`,
  /** The job, item by item, against the kit kept with the workflow. */
  batch: `export default async function (wf, args) {
  return wf.forEach('items', args.items, { concurrency: 1 }, async (item, i, w) => {
    const done = await w.verify('check', ['node', '/tmp/workflow-kit/check.mjs', item]);
    return { item, ok: done.ok };
  });
}
`,
} as const;

export const NOTE = 'First version of the workflow for the proof';

export const howFor = (steps: readonly string[]): CodeWorkflowHow => ({
  summary: 'Plans the change, then applies it.',
  steps: steps.map((id) => ({ id, says: `the ${id} step` })),
  fansOut: [],
  waitsOn: [],
  changes: 'Nothing on disk.',
  machines: 'The project’s own sandbox.',
});

const SUBJECT = `export function transform(text) {
  const lines = text.split('\\n');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] === '') continue;
    out.push(lines[i].toUpperCase());
  }
  return out.join('\\n');
}
`;

/** The full check: every fixture (or the one named) through the subject, compared with its golden. */
const GOOD_CHECK = `import { readFileSync } from 'node:fs';
import { transform } from './subject.mjs';
const dir = new URL('.', import.meta.url).pathname;
const items = process.argv[2] === undefined ? ['a', 'b'] : [process.argv[2]];
for (const item of items) {
  const got = transform(readFileSync(dir + 'fixtures/' + item + '.txt', 'utf8'));
  const want = readFileSync(dir + 'golden/' + item + '.txt', 'utf8');
  if (got !== want) { console.error(item + ': got ' + JSON.stringify(got)); process.exit(1); }
}
`;

/** A weak check: it only compares the length, so a mutant that keeps the length passes it. */
const WEAK_CHECK = `import { readFileSync } from 'node:fs';
import { transform } from './subject.mjs';
const dir = new URL('.', import.meta.url).pathname;
for (const item of ['a', 'b']) {
  const got = transform(readFileSync(dir + 'fixtures/' + item + '.txt', 'utf8'));
  const want = readFileSync(dir + 'golden/' + item + '.txt', 'utf8');
  if (got.length !== want.length) process.exit(1);
}
`;

export const kitFor = (check: 'good' | 'weak'): SaveCodeWorkflowKitRequest => ({
  files: [
    { path: 'fixtures/a.txt', content: 'hello\nworld' },
    { path: 'golden/a.txt', content: 'HELLO\nWORLD' },
    { path: 'fixtures/b.txt', content: 'one\n\ntwo' },
    { path: 'golden/b.txt', content: 'ONE\nTWO' },
    { path: 'subject.mjs', content: SUBJECT },
    { path: 'check.mjs', content: check === 'good' ? GOOD_CHECK : WEAK_CHECK },
  ],
  subject: 'subject.mjs',
  check: 'check.mjs',
  planted: [{ id: 'lower-case', find: 'toUpperCase()', replace: 'toLowerCase()' }],
  note: check === 'good' ? 'A kit for the upper-case job, full comparison' : 'A kit that only compares lengths',
});

export const HARNESS: CodeHarnessSpec = {
  instructions: 'Fix the one failing test. Change the code, never the test.',
  roles: [{ name: 'fixer', instructions: 'Read the failure first.' }],
  tools: { allow: ['fs.*', 'test.run'], deny: ['fs.delete'] },
  tiers: { allowed: ['fast', 'standard'], default: 'standard' },
  mode: { default: 'ask', max: 'acceptEdits' },
  hooks: [],
  verifier: [{ id: 'tests', command: 'node --test' }],
  loop: { maxRounds: 2, convergence: 'two-quiet' },
  budget: { maxCostUsd: 2, maxWallMinutes: 30, maxAgentSteps: 3, maxFrontierSteps: 0 },
  done: { definitionVersion: null, criteria: ['The failing test passes'] },
};
