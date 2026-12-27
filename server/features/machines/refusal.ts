/**
 * The machines feature's refusals (re-exported by ./service.ts, where callers import them from). `MachineCallEnded`
 * is the one a call on a machine answers when it stopped before the machine answered it: the person stopped the
 * turn, the lease ended under it, or the machine never answered. Each is said in plain words the model reads
 * (./call-deadline.ts), never a bare `failed` it would retry around or report as a hang.
 */

export class MachineRefusal extends Error {
  override readonly name: string = 'MachineRefusal';
  readonly code: 'not_found' | 'forbidden' | 'level' | 'offline' | 'unsupported' | 'unavailable';
  constructor(code: MachineRefusal['code'], message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Why a call on a machine stopped before it answered:
 *  - `cancelled_by_person`: the person stopped it (the turn's Stop, a cancel);
 *  - `lease_ended`: its lease ended under it (a person ended it, the kill switch, a revoke, AutoHUB closed it);
 *  - `machine_not_answering`: the machine's worker did not answer in time (no hello, no result, no connection);
 *  - `still_running_no_output`: the command printed nothing and had not ended by its quiet deadline (it was stopped).
 */
export type MachineCallEndReason =
  'cancelled_by_person' | 'lease_ended' | 'machine_not_answering' | 'still_running_no_output';

export class MachineCallEnded extends MachineRefusal {
  override readonly name = 'MachineCallEnded';
  readonly reason: MachineCallEndReason;
  constructor(reason: MachineCallEndReason, message: string) {
    super('unavailable', message);
    this.reason = reason;
  }
}
