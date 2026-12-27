/**
 * A publish refused with `reason: choose-organization` reaches the session as the choice it is, with the
 * organizations to name (./gaps.ts; 2026-11-26: it read "unauthorized: …" and the agent had to call another tool to
 * learn the organizations).
 */
import { describe, expect, it } from 'vitest';
import { AppLinkError } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { gapOf } from './gaps.ts';

const ORGS = [
  { id: 'b1', name: 'Basically Automated' },
  { id: 'default-business', name: 'Homelab Household' },
];

describe('gapOf', () => {
  it('a choose-organization refusal under `unauthorized` is read as that choice, with its organizations', () => {
    const gap = gapOf(
      new AppLinkError(409, 'unauthorized', 'you are in several organizations', {
        reason: 'choose-organization',
        organizations: ORGS,
      }),
    );
    expect(gap).toMatchObject({ gap: 'refused', code: 'choose-organization', organizations: ORGS });
  });

  it('negative control: another unauthorized refusal keeps its own code', () => {
    const gap = gapOf(new AppLinkError(403, 'unauthorized', 'not a member', { reason: 'not-a-member' }));
    expect(gap).toMatchObject({ gap: 'refused', code: 'unauthorized' });
  });
});
