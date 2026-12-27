/** Machines: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  FleetData,
  FleetMachine,
  FleetReservation,
  SetFleetReservationRequest,
} from '../../../../src/api/contract/index.ts';
import {
  fleetDataSchema,
  fleetMachineSchema,
  fleetReservationSchema,
  setFleetReservationRequestSchema,
} from '../../../../src/api/worker/http/fleet.ts';
import { generateFleet, HUB_MACHINE } from '../../../../src/mocks/fleet.mock.ts';

describe('fleet schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof fleetMachineSchema>>().toEqualTypeOf<FleetMachine>();
    expectTypeOf<z.infer<typeof fleetDataSchema>>().toEqualTypeOf<FleetData>();
    expectTypeOf<z.infer<typeof fleetReservationSchema>>().toEqualTypeOf<FleetReservation>();
    expectTypeOf<z.infer<typeof setFleetReservationRequestSchema>>().toEqualTypeOf<SetFleetReservationRequest>();
    // @gen:schema-types
  });

  it('the mock board passes its own schema', () => {
    fleetDataSchema.parse(generateFleet());
    fleetMachineSchema.parse(HUB_MACHINE);
  });
});
