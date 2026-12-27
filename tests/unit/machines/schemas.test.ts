/** Paired machines: each HTTP schema infers exactly its contract interface, and the mock data passes them. */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  MachineEntry,
  MachineKillResult,
  MachinePairingCode,
  MachinesData,
  UpdateMachineRequest,
} from '../../../src/api/contract/index.ts';
import {
  machineEntrySchema,
  machineKillResultSchema,
  machinePairingCodeSchema,
  machinesDataSchema,
  updateMachineRequestSchema,
} from '../../../src/api/worker/http/machines.ts';
import { createMachinesMocks, generateMachines } from '../../../src/mocks/machines.mock.ts';
import { PAIRING_CODE_ALPHABET } from '../../../packages/tool-host/src/wire/worker-auth.ts';

describe('machines schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof machinesDataSchema>>().toEqualTypeOf<MachinesData>();
    expectTypeOf<z.infer<typeof machineEntrySchema>>().toEqualTypeOf<MachineEntry>();
    expectTypeOf<z.infer<typeof machinePairingCodeSchema>>().toEqualTypeOf<MachinePairingCode>();
    expectTypeOf<z.infer<typeof updateMachineRequestSchema>>().toEqualTypeOf<UpdateMachineRequest>();
    expectTypeOf<z.infer<typeof machineKillResultSchema>>().toEqualTypeOf<MachineKillResult>();
  });

  it('the mock data passes its own schemas', () => {
    machinesDataSchema.parse(generateMachines());
    machinePairingCodeSchema.parse(createMachinesMocks().createMachinePairingCode.success);
  });

  it('the code schema accepts exactly the pairing alphabet', () => {
    for (const letter of PAIRING_CODE_ALPHABET)
      expect(() =>
        machinePairingCodeSchema.parse({ code: letter.repeat(8), expiresAt: '2026-01-01T00:00:00Z' }),
      ).not.toThrow();
    for (const letter of 'ILOU')
      expect(() =>
        machinePairingCodeSchema.parse({ code: letter.repeat(8), expiresAt: '2026-01-01T00:00:00Z' }),
      ).toThrow();
  });
});
