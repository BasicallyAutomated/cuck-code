/**
 * What one lane of round two plugs into a session (docs/architecture/quality-program.md § The seams): each lane owns
 * ONE file here and returns its ports; ../wiring.ts merges them. Anything a lane leaves out is the runtime's stub.
 */
import type {
  ContextShapePort,
  FileStatePort,
  ReviewPort,
  StartContextSlot,
  StopGatePort,
  SyntaxGatePort,
  TestProtectPort,
} from '@cuckcode/agent-runtime/quality';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';

export interface QualityLaneWiring {
  readonly syntaxGate?: SyntaxGatePort;
  readonly testProtect?: TestProtectPort;
  /** The definition of done's stop gate (GATE). */
  readonly doneGate?: StopGatePort;
  readonly reviewer?: ReviewPort;
  /** More stop gates (the session's end), asked in the runtime's `STOP_GATE_ORDER`. */
  readonly stopGates?: readonly StopGatePort[];
  readonly fileState?: FileStatePort;
  readonly context?: ContextShapePort;
  /** Starting-context slots (smoke, plan, acceptance, handoff, file ledger, map), placed by the composer's order. */
  readonly startSlots?: readonly StartContextSlot[];
}

/** One lane's wiring for one person's sessions. */
export type QualityLane = (services: AppServices, principal: Principal) => QualityLaneWiring;

/** A lane that plugs in nothing yet: its stub. */
export const NOTHING: QualityLaneWiring = {};
