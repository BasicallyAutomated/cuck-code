/**
 * 2026-12-21: the self-update of cc-a2ff70474e68 was refused "request.plan.dataMigrations[0]: not a valid value". The
 * plan names a schema the code makes at boot (SCHEMA_IN_CODE) as `${OUTSIDE_PREFIX}<path>` (self-plan.ts, the ONE
 * derivation the app and the runner share), but the runner's request reader held every data-migration name to the
 * post-push step pattern (no spaces, at most 80 characters): a plan that touched one of those files could never be sent.
 * The reader now takes exactly what the derivation writes, and still refuses anything else.
 */
import { describe, expect, it } from 'vitest';
import { RequestError } from '../../../runner/src/strict.ts';
import { parsePlan } from '../../../deploy-runner/src/request.ts';
import { OUTSIDE_PREFIX, SCHEMA_IN_CODE } from '../../../deploy-runner/src/self-plan.ts';

describe("the runner reads the derivation's own data-migration names", () => {
  it('takes the plan the app sent for cc-a2ff70474e68', () => {
    const names = [
      `${OUTSIDE_PREFIX}packages/agent-runtime/src/journal/sqlite.ts`,
      `${OUTSIDE_PREFIX}server/features/engine/local.ts`,
    ];
    expect(parsePlan({ dataMigrations: names }, 'request.plan')).toEqual({ dataMigrations: names });
  });

  it('takes every file the derivation can name', () => {
    const names = SCHEMA_IN_CODE.map((path) => `${OUTSIDE_PREFIX}${path}`);
    expect(parsePlan({ dataMigrations: names }, 'request.plan').dataMigrations).toEqual(names);
  });

  it('still takes a plain step-like name', () => {
    expect(parsePlan({ dataMigrations: ['backfill_owner_ids'] }, 'p').dataMigrations).toEqual(['backfill_owner_ids']);
  });

  it.each([
    ['other words with spaces', 'drop every table now'],
    ['the prefix with no path', OUTSIDE_PREFIX],
    ['the prefix with a path that climbs out', `${OUTSIDE_PREFIX}../etc/passwd`],
    ['the prefix with a shell metacharacter', `${OUTSIDE_PREFIX}a.ts; rm -rf /`],
    ['the prefix with a newline', `${OUTSIDE_PREFIX}a.ts\nb.ts`],
    ['a path past 200 characters', `${OUTSIDE_PREFIX}${'a/'.repeat(101)}x.ts`],
  ])('refuses %s', (_name, value) => {
    expect(() => parsePlan({ dataMigrations: [value] }, 'p')).toThrow(RequestError);
  });
});
