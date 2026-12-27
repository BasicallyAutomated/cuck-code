/**
 * verify-self-update's driver of the proof app (scripts/verify/lib/self-update-app.ts): the app constants it spells
 * itself are the app's own, and its judgement of a turn's steps (each once, in order) is right.
 */
import { describe, expect, it } from 'vitest';
import {
  ENV_OPENAI_ACCOUNT,
  exactlyOnce,
  LOCAL_PERSON,
  PRESS_HEADER,
  proofModel,
} from '../../../scripts/verify/lib/self-update-app.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { PERSON_PRESS_HEADER } from '../../core/auth/person-press.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';

describe('the proof app driver', () => {
  it("speaks the app's own constants", () => {
    expect(PRESS_HEADER).toBe(PERSON_PRESS_HEADER);
    expect(LOCAL_PERSON).toBe(LOCAL_USER_ID);
    expect(ENV_OPENAI_ACCOUNT).toBe(ENV_ACCOUNT_IDS['openai-compatible']);
  });
  it('sees a lost or a repeated step', () => {
    expect(exactlyOnce([1, 2, 3])).toBeNull();
    expect(exactlyOnce([])).toBeNull();
    expect(exactlyOnce([1, 2, 2, 3])).toMatch(/step 3 is 2/);
    expect(exactlyOnce([1, 3])).toMatch(/step 2 is 3/);
  });
  it('asks once, steps with its step number, and stops at the outcome', () => {
    const model = proofModel('ccsu-proof');
    const sha = 'a'.repeat(40);
    const turn = (results: number, texts: string[] = []) => ({
      prompt: texts.at(-1) ?? `[S:t1] deploy ${sha}`,
      system: '',
      results,
      resultTexts: texts,
      // A deploy note may come as its own person-side message: the turn is still the one that asked.
      messages: [
        { role: 'user', text: `[S:t1] deploy ${sha}` },
        ...Array.from({ length: results }, (_v, i) => ({ role: 'tool', text: texts[i] ?? 'ok' })),
        ...(texts.length > 0 ? [{ role: 'user', text: texts.at(-1) ?? '' }] : []),
      ],
      tools: [],
      authorization: undefined,
    });
    expect(model(turn(0))).toEqual({
      calls: [
        { name: 'request_deploy', args: { target_id: 'ccsu-proof', version: sha, why: 'verify-self-update t1' } },
      ],
    });
    expect(JSON.stringify(model(turn(4)))).toContain('echo \\"4 ');
    const live = '[deploy] cc-aaaaaaaaaaaa → cc-bbbbbbbbbbbb: live. Its health gate passed';
    expect(model(turn(5, [live]))).toEqual({ text: 'Heard: [deploy] cc-aaaaaaaaaaaa → cc-bbbbbbbbbbbb: live' });
  });
  it('ends an [E] turn right after it asks: card-rules presses that card once its turn is over', () => {
    const model = proofModel('ccsu-proof');
    const sha = 'b'.repeat(40);
    const asked = `[E:t2] deploy ${sha}`;
    const turn = (results: number) => ({
      prompt: asked,
      system: '',
      results,
      resultTexts: [],
      messages: [
        { role: 'user', text: asked },
        ...Array.from({ length: results }, () => ({ role: 'tool', text: 'ok' })),
      ],
      tools: [],
      authorization: undefined,
    });
    expect(model(turn(0))).toEqual({
      calls: [
        { name: 'request_deploy', args: { target_id: 'ccsu-proof', version: sha, why: 'verify-self-update t2' } },
      ],
    });
    expect(model(turn(1))).toEqual({ text: 'asked; this turn ends now' });
  });
});
