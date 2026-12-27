import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { qualityHooks } from './index.ts';
import { endsOnUnfinishedIntent, unfinishedIntentGate, UNFINISHED_INTENT_NUDGE } from './unfinished-intent.ts';
import type { StopGateInput } from './ports.ts';
import { QUALITY_ALL_OFF } from './switches.ts';

const input = (lastText: string, over: Partial<StopGateInput> = {}): StopGateInput =>
  ({
    turnId: 't1',
    lastText,
    returns: 0,
    signal: new AbortController().signal,
    steps: [],
    changedPaths: [],
    task: 'x',
    ...over,
  }) as unknown as StopGateInput;

const UNFINISHED = [
  'I read the loop. Let me check the registry.',
  'The error comes from the parser. Let me look at how it is called:',
  "Found the config. I'll now open the handler",
  'Next, I will read the test file.',
  "Now let's trace the call into the store...",
  "Okay, I'm going to look at the service next.",
  'Here is what I see so far:',
];
const FINISHED = [
  'Is it the staging database you mean?',
  'The cause is the missing await. Should I fix it now?',
  'Summary: the loop ends early. Let me know if you want it changed.',
  'I fixed the bug.\n\n- a.ts: added the check\n- b.ts: test',
  'Results:\n\n1. passes\n2. fails\n3. skipped',
  'All tests pass. I will leave it there.',
  'Done.',
  'Here is the change:\n\n```ts\nlet me = 1;\n```',
  'In summary, the root cause is X. Next, I will not touch Y.',
  'If you want, I can also check the logs.',
  '',
];

/**
 * Replies the nudge sent back though they only answered, or handed the next step to the person (backlog
 * continuation-nudge-fires-on-answer-only-turns: "the reviewer keeps making you continue when all you're doing is
 * answering questions"). The first two have the shape of the real replies it was found on (2026-12-09 and 2026-12-14; the
 * second one's nudge started work the person had not asked for).
 */
const STATUS_REPORT = [
  'Filed as **00000a17**, with the steps to see it again written in the issue.',
  '',
  'Real items still waiting on you (all recorded, nothing new needed):',
  '',
  '- **Research chat loop**: for now: send it one short message or switch it out of Plan mode first.',
  '- **Picture tests** (`sample-entry.test.ts`, question 4): test-change card ready when you say go.',
  '- **Deploy press** (`deploy-00000b28`, 1.2.0) still pending.',
  '',
  "I'll keep each flag answer to one line from here.",
].join('\n');
const WOKEN_WORKER = [
  'Done: the **Main chat of the Sample Site project is woken** and has my message queued for its next turn.',
  '',
  'While that is out, the work state is unchanged and safe: the price table module is complete in the shared copy,',
  'still needing to be pulled onto disk and typechecked, and your guard approval card (`00000c39`) is still',
  "pending. I'll pick those up as soon as you say go — or when the Sample Site reports back, whichever comes first.",
].join('\n');
const HANDED_OVER = [
  STATUS_REPORT,
  WOKEN_WORKER,
  'The timer fires every 5 minutes. Next: your call.',
  'Plan v3 is waiting on you. I will start the migration once you approve it.',
  'The cause is the stale base commit. Waiting on you for the deploy press, then I will run the batch.',
  'The flag comes from the guard, not from me. Do you want me to file it? I will leave it until you say.',
  "That's the whole answer. I'll keep replies short from now on.",
  'Both checks are green. Over to you: I will merge when you give the word.',
];
/** Replies that did commit to a step of their own and stopped: the nudge still fires. */
const DROPPED_OWN_STEP = [
  'The answer is 42. Let me check the logs to confirm it.',
  'Waiting on you for the deploy press. Meanwhile, let me check the logs.',
  "The workers that held the shared file are all ended now. I'll retry the shared copy.",
  'You asked why it fails: the parser drops the header. I will now fix the parser.',
];

describe('endsOnUnfinishedIntent', () => {
  it.each(HANDED_OVER)('passes a reply that answers or hands the next step to the person %#', (text) => {
    expect(endsOnUnfinishedIntent(text)).toBe(false);
  });
  it.each(DROPPED_OWN_STEP)('flags a reply that drops its own next step %j', (text) => {
    expect(endsOnUnfinishedIntent(text)).toBe(true);
  });

  it.each(UNFINISHED)('flags %j', (text) => {
    expect(endsOnUnfinishedIntent(text)).toBe(true);
  });
  it.each(FINISHED)('passes %j', (text) => {
    expect(endsOnUnfinishedIntent(text)).toBe(false);
  });

  it('property: a last paragraph that hands the step to the person is never flagged; the same step kept is', () => {
    const intent = fc.constantFrom('Let me', "I'll", 'I will', 'Next, I will', "Now I'm going to");
    const step = fc.constantFrom('check the logs', 'run the batch', 'merge the branch', 'restore the test files');
    const handOver = fc.constantFrom(
      'Waiting on you for the deploy press.',
      'Your call.',
      'Ready when you are.',
      'Which one do you want?',
    );
    const when = fc.constantFrom('once you approve it', 'as soon as you say go', 'when you decide', 'if you confirm');
    const answer = fc.constantFrom('The timer fires every 5 minutes.', 'The guard diffs against a stale base.', '');
    fc.assert(
      fc.property(answer, intent, step, handOver, when, (head, i, s, over, w) => {
        const kept = `${head}\n\n${i} ${s}.`.trim();
        expect(endsOnUnfinishedIntent(kept)).toBe(true);
        expect(endsOnUnfinishedIntent(`${head}\n\n${over} ${i} ${s}.`.trim())).toBe(false);
        expect(endsOnUnfinishedIntent(`${head}\n\n${i} ${s} ${w}.`.trim())).toBe(false);
        // A step of its own while the person decides is still its own.
        expect(endsOnUnfinishedIntent(`${head}\n\n${over} Meanwhile, let me ${s}.`.trim())).toBe(true);
      }),
    );
  });

  it('property: no text ending with a question, a list or a code block is flagged, whatever comes before', () => {
    const heads = ['Let me check the file.', "I'll now read it:", 'Next, I will look.', 'Plain words', ''];
    const tails = [
      'Which one do you want?',
      '- item one\n- item two',
      '1. a\n2. b',
      '```\ncode\n```',
      '| a | b |\n|---|---|',
    ];
    for (const head of heads)
      for (const tail of tails) expect(endsOnUnfinishedIntent(`${head}\n\n${tail}`)).toBe(false);
    for (const head of heads) expect(endsOnUnfinishedIntent(`${head} Is that right?`)).toBe(false);
  });
});

describe('unfinishedIntentGate', () => {
  it('sends the model back once per turn with the nudge', async () => {
    const gate = unfinishedIntentGate();
    const first = await gate.atStop(input('Let me check the logs.'));
    expect(first).toMatchObject({ verdict: 'return', message: UNFINISHED_INTENT_NUDGE });
    expect(await gate.atStop(input('Let me check the logs.'))).toEqual({ verdict: 'pass' });
    expect(await gate.atStop(input('Let me check the logs.', { turnId: 't2' }))).toMatchObject({ verdict: 'return' });
  });

  it('passes a turn the person stopped', async () => {
    const stopped = new AbortController();
    stopped.abort();
    expect(await unfinishedIntentGate().atStop(input('Let me check.', { signal: stopped.signal }))).toEqual({
      verdict: 'pass',
    });
  });

  it('is registered first among the bundle stop gates', () => {
    const hooks = qualityHooks({ switches: () => Promise.resolve(QUALITY_ALL_OFF) });
    expect(hooks.stopGates[0]?.id).toBe('unfinished');
  });
});
