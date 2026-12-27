/** machines, accounts phase 5: the assignment schemas infer exactly their contract interfaces (compile-time equality). */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  AssignMachineRequest,
  MachineHolders,
  MachineLevelReason,
  PersonMachines,
} from '../../../../src/api/contract/index.ts';
import {
  assignMachineRequestSchema,
  machineHoldersSchema,
  machineLevelReasonSchema,
  personMachinesSchema,
} from '../../../../src/api/worker/http/machines.ts';

describe('machine assignment schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof machineHoldersSchema>>().toEqualTypeOf<MachineHolders>();
    expectTypeOf<z.infer<typeof assignMachineRequestSchema>>().toEqualTypeOf<AssignMachineRequest>();
    expectTypeOf<z.infer<typeof personMachinesSchema>>().toEqualTypeOf<PersonMachines>();
    expectTypeOf<z.infer<typeof machineLevelReasonSchema>>().toEqualTypeOf<MachineLevelReason>();
  });

  it('an assignment names a person and nothing else', () => {
    expect(assignMachineRequestSchema.safeParse({ userId: 'u-1' }).success).toBe(true);
    expect(assignMachineRequestSchema.safeParse({ userId: 'u-1', origin: 'stockyard' }).success).toBe(false);
    expect(assignMachineRequestSchema.safeParse({}).success).toBe(false);
    expect(machineLevelReasonSchema.parse('unassigned')).toBe('unassigned');
  });
});
