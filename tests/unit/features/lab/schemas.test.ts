/**
 * The Lab schemas (src/api/worker/http/lab.ts) infer exactly the contract interfaces (compile time). Their mock
 * variants are validated by the generic per-endpoint test in tests/unit/api/schemas.test.ts.
 */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  LabExperiment,
  LabExperimentPatch,
  LabRun,
  LabSnapshot,
  LabSuite,
  LabTrace,
} from '../../../../src/api/contract/index.ts';
import {
  labExperimentPatchSchema,
  labExperimentSchema,
  labRunSchema,
  labSnapshotSchema,
  labSuiteSchema,
  labTraceSchema,
} from '../../../../src/api/worker/http/lab.ts';

describe('lab schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof labTraceSchema>>().toEqualTypeOf<LabTrace>();
    expectTypeOf<z.infer<typeof labExperimentSchema>>().toEqualTypeOf<LabExperiment>();
    expectTypeOf<z.infer<typeof labExperimentPatchSchema>>().toEqualTypeOf<LabExperimentPatch>();
    expectTypeOf<z.infer<typeof labRunSchema>>().toEqualTypeOf<LabRun>();
    expectTypeOf<z.infer<typeof labSuiteSchema>>().toEqualTypeOf<LabSuite>();
    expectTypeOf<z.infer<typeof labSnapshotSchema>>().toEqualTypeOf<LabSnapshot>();
    // @gen:schema-types
  });
});
