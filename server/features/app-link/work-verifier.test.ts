/** The work verifier's pure rules (./work-verifier.ts); the live proof is verify-app-link-remote-work. */
import { describe, expect, it } from 'vitest';
import { checkerPrompt, readVerdict } from './work-verifier.ts';
import { goalOfHandoff, retryPrompt } from './work.ts';
import type { StoredWork } from './work-store.ts';

const work: StoredWork = {
  workId: 'w',
  hubTaskId: 'ah-task-w',
  projectId: 'p',
  sessionId: 's',
  title: 'Add /health',
  goal: 'GET /health answers 200.',
  state: 'verifying',
  turnId: 't',
  attempts: 1,
  maxAttempts: 3,
  outcome: null,
  summary: null,
  seq: null,
  decidedAt: null,
  reportTries: 0,
  nextReportAt: null,
  moved: null,
  movedReason: null,
};

describe('the work verifier', () => {
  it('reads the last verdict line', () => {
    expect(readVerdict('Looked.\nVERDICT: PASS — it answers')).toEqual({ pass: true, why: 'it answers' });
    expect(readVerdict('VERDICT: PASS\n**VERDICT: FAIL - no test**')).toEqual({ pass: false, why: 'no test**' });
    expect(readVerdict('verdict: pass')).toEqual({ pass: true, why: 'the checker agreed' });
  });

  it('a missing verdict, or one only quoted inside a sentence, is a FAIL', () => {
    expect(readVerdict('All good!')).toEqual({ pass: false, why: 'the checker gave no verdict' });
    expect(readVerdict('End with "VERDICT: PASS — <why>" when met')).toMatchObject({ pass: false });
    // Its own prompt, echoed back, never passes.
    expect(readVerdict(checkerPrompt(work, 'done', []))).toMatchObject({ pass: false });
  });

  it('asks with the definition of done, the stored checks and the agent’s report', () => {
    const prompt = checkerPrompt(work, 'I added it.', ['- unit (tests, required): pnpm test']);
    expect(prompt).toContain('GET /health answers 200.');
    expect(prompt).toContain('- unit (tests, required): pnpm test');
    expect(prompt).toContain('I added it.');
  });

  it('sends the work back with the verifier’s words and the attempt', () => {
    expect(retryPrompt(work, 'no test')).toMatch(/does not agree yet: no test[\s\S]*attempt 2 of 3/);
  });

  it('the goal is the acceptance notes, else the description', () => {
    expect(goalOfHandoff({ hubTaskId: 'h', title: 't', description: 'd', acceptance: ' a ' })).toBe('a');
    expect(goalOfHandoff({ hubTaskId: 'h', title: 't', description: 'd' })).toBe('d');
    expect(goalOfHandoff({ hubTaskId: 'h', title: 't' })).toBe('');
  });
});
