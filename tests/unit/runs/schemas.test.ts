/**
 * The runs contract (src/api/contract/runs.ts) and its zod schemas (src/api/worker/http/runs.ts) cannot drift: each
 * schema infers exactly its interface (compile time), and the server's request schema refuses what the contract
 * does not allow (run time). The mock variants against the route schemas are tests/unit/api/schemas.test.ts's.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type { Run, RunArtifactContent, RunsList, StartRunRequest } from '../../../src/api/contract/runs.ts';
import {
  runArtifactContentSchema,
  runSchema,
  runsListSchema,
  startRunRequestSchema,
} from '../../../src/api/worker/http/runs.ts';
import { THREE_ROLES } from './fakes.ts';

describe('the runs schemas', () => {
  it('infer exactly their interfaces', () => {
    expectTypeOf<z.infer<typeof runSchema>>().toEqualTypeOf<Run>();
    expectTypeOf<z.infer<typeof runsListSchema>>().toEqualTypeOf<RunsList>();
    expectTypeOf<z.infer<typeof runArtifactContentSchema>>().toEqualTypeOf<RunArtifactContent>();
    expectTypeOf<z.infer<typeof startRunRequestSchema>>().toEqualTypeOf<StartRunRequest>();
  });

  it('the request schema takes the proof’s run and refuses what the contract does not allow', () => {
    expect(startRunRequestSchema.safeParse(THREE_ROLES).success).toBe(true);
    const role = THREE_ROLES.roles[0];
    for (const bad of [
      { ...THREE_ROLES, roles: [] },
      { ...THREE_ROLES, timeoutSeconds: 4 },
      { ...THREE_ROLES, roles: [{ ...role, name: 'Server' }] },
      { ...THREE_ROLES, roles: [{ ...role, port: 80 }] },
      { ...THREE_ROLES, roles: [{ ...role, readiness: { kind: 'log', pattern: 'x' } }] },
    ]) {
      expect(startRunRequestSchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);
    }
  });
});
