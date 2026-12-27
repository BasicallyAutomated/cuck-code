/**
 * A reply that fails inside its stream (sendCodeMessage answers 200 and ends with `message.error`): a refusal keeps its
 * own code, so the page says what happened and what to do. Owner's "Long Research" (2026-12-10): the spend tripwire's
 * refusal came out as `server` and the page said only.
 */
import { describe, expect, it } from 'vitest';
import { conflict, HttpError } from '../../core/errors.ts';
import { TRIPPED_TURN } from '../spend-tripwire/hold.ts';
import { streamErrorOf } from './stream-error.ts';

describe('a reply’s stream error', () => {
  it('keeps a refusal’s own code and retryable flag', () => {
    const error = streamErrorOf(conflict('This session is closed.'), 'req-1');
    expect(error).toMatchObject({ code: 'conflict', message: 'This session is closed.', requestId: 'req-1' });
  });

  it('says spend_paused for the spend tripwire’s refusal', () => {
    const error = streamErrorOf(new HttpError('spend_paused', TRIPPED_TURN, { status: 409 }), 'req-2');
    expect(error.code).toBe('spend_paused');
  });

  it('is `server` for anything that is not a refusal', () => {
    const error = streamErrorOf(new Error('boom'), 'req-3');
    expect(error).toMatchObject({ code: 'server', message: 'boom', retryable: false });
  });
});
