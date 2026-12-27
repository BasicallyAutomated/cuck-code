/** machines: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  AddMachineDeviceRouteRequest,
  CreateMachineDeviceRequest,
  MachineDevice,
  MachineHardware,
  MachineHardwareInput,
  DeleteMachineDeviceResult,
  DeviceInputSource,
  DeviceInputSources,
  MeasureMachineDeviceRequest,
  SetDeviceInputSourceRequest,
  MachinePairingCode,
  RunMachineCommandRequest,
  RunMachineCommandResult,
  UpdateMachineDeviceRequest,
  UpdateWorkerGatewayRequest,
  WorkerGateway,
  CreateWorkingTreeRequest,
  DeviceWorktrees,
  ProjectWorktrees,
  PushWorkingTreeRequest,
  PushWorkingTreeResult,
  SyncWorkingTreeRequest,
  SyncWorkingTreeResult,
  UpdateWorktreeInputsRequest,
  WipeTreeAnswer,
  WipeWorkingTreesAnswer,
  WipeWorkingTreesRequest,
  WorkingTree,
  WorktreeInputs,
} from '../../../../src/api/contract/index.ts';
import {
  addMachineDeviceRouteRequestSchema,
  createMachineDeviceRequestSchema,
  machineDeviceSchema,
  machineHardwareInputSchema,
  machineHardwareSchema,
  deleteMachineDeviceResultSchema,
  machinePairingCodeSchema,
  measureMachineDeviceRequestSchema,
  runMachineCommandRequestSchema,
  runMachineCommandResultSchema,
  updateMachineDeviceRequestSchema,
  updateWorkerGatewayRequestSchema,
  workerGatewaySchema,
} from '../../../../src/api/worker/http/machines.ts';
import {
  createWorkingTreeRequestSchema,
  deviceInputSourceSchema,
  deviceInputSourcesSchema,
  setDeviceInputSourceRequestSchema,
  deviceWorktreesSchema,
  projectWorktreesSchema,
  pushWorkingTreeRequestSchema,
  pushWorkingTreeResultSchema,
  syncWorkingTreeRequestSchema,
  syncWorkingTreeResultSchema,
  updateWorktreeInputsRequestSchema,
  wipeTreeAnswerSchema,
  wipeWorkingTreesAnswerSchema,
  wipeWorkingTreesRequestSchema,
  workingTreeSchema,
  worktreeInputsSchema,
} from '../../../../src/api/worker/http/worktrees.ts';

describe('machines schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof workerGatewaySchema>>().toEqualTypeOf<WorkerGateway>();
    expectTypeOf<z.infer<typeof updateWorkerGatewayRequestSchema>>().toEqualTypeOf<UpdateWorkerGatewayRequest>();
    expectTypeOf<z.infer<typeof machinePairingCodeSchema>>().toEqualTypeOf<MachinePairingCode>();
    expectTypeOf<z.infer<typeof runMachineCommandResultSchema>>().toEqualTypeOf<RunMachineCommandResult>();
    expectTypeOf<z.infer<typeof runMachineCommandRequestSchema>>().toEqualTypeOf<RunMachineCommandRequest>();
    expectTypeOf<z.infer<typeof workingTreeSchema>>().toEqualTypeOf<WorkingTree>();
    expectTypeOf<z.infer<typeof projectWorktreesSchema>>().toEqualTypeOf<ProjectWorktrees>();
    expectTypeOf<z.infer<typeof deviceWorktreesSchema>>().toEqualTypeOf<DeviceWorktrees>();
    expectTypeOf<z.infer<typeof createWorkingTreeRequestSchema>>().toEqualTypeOf<CreateWorkingTreeRequest>();
    expectTypeOf<z.infer<typeof syncWorkingTreeRequestSchema>>().toEqualTypeOf<SyncWorkingTreeRequest>();
    expectTypeOf<z.infer<typeof syncWorkingTreeResultSchema>>().toEqualTypeOf<SyncWorkingTreeResult>();
    expectTypeOf<z.infer<typeof pushWorkingTreeRequestSchema>>().toEqualTypeOf<PushWorkingTreeRequest>();
    expectTypeOf<z.infer<typeof pushWorkingTreeResultSchema>>().toEqualTypeOf<PushWorkingTreeResult>();
    expectTypeOf<z.infer<typeof wipeWorkingTreesRequestSchema>>().toEqualTypeOf<WipeWorkingTreesRequest>();
    expectTypeOf<z.infer<typeof wipeTreeAnswerSchema>>().toEqualTypeOf<WipeTreeAnswer>();
    expectTypeOf<z.infer<typeof wipeWorkingTreesAnswerSchema>>().toEqualTypeOf<WipeWorkingTreesAnswer>();
    expectTypeOf<z.infer<typeof worktreeInputsSchema>>().toEqualTypeOf<WorktreeInputs>();
    expectTypeOf<z.infer<typeof updateWorktreeInputsRequestSchema>>().toEqualTypeOf<UpdateWorktreeInputsRequest>();
    expectTypeOf<z.infer<typeof deviceInputSourceSchema>>().toEqualTypeOf<DeviceInputSource>();
    expectTypeOf<z.infer<typeof deviceInputSourcesSchema>>().toEqualTypeOf<DeviceInputSources>();
    expectTypeOf<z.infer<typeof setDeviceInputSourceRequestSchema>>().toEqualTypeOf<SetDeviceInputSourceRequest>();
    expectTypeOf<z.infer<typeof machineDeviceSchema>>().toEqualTypeOf<MachineDevice>();
    expectTypeOf<z.infer<typeof machineHardwareSchema>>().toEqualTypeOf<MachineHardware>();
    expectTypeOf<z.infer<typeof machineHardwareInputSchema>>().toEqualTypeOf<MachineHardwareInput>();
    expectTypeOf<z.infer<typeof createMachineDeviceRequestSchema>>().toEqualTypeOf<CreateMachineDeviceRequest>();
    expectTypeOf<z.infer<typeof updateMachineDeviceRequestSchema>>().toEqualTypeOf<UpdateMachineDeviceRequest>();
    expectTypeOf<z.infer<typeof deleteMachineDeviceResultSchema>>().toEqualTypeOf<DeleteMachineDeviceResult>();
    expectTypeOf<z.infer<typeof addMachineDeviceRouteRequestSchema>>().toEqualTypeOf<AddMachineDeviceRouteRequest>();
    expectTypeOf<z.infer<typeof measureMachineDeviceRequestSchema>>().toEqualTypeOf<MeasureMachineDeviceRequest>();
    // @gen:schema-types
  });
});
