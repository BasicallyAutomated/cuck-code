/**
 * Where a workflow's code runs (A4g.2): a sandbox on this machine, the project's folder at /work (./local-side.ts).
 * Each pass is one exec (`node -e <boot> <chunks>`, ../../../packages/agent-runtime/src/workflows/program.ts); a
 * `verify()` step is another exec in the same sandbox. Nothing here evaluates the script.
 *
 * A4g.12: the side is opened on a MACHINE the run's placement policy chose for the job; null is this one. A policy that
 * places a job on another machine is refused rather than quietly run here (L.6).
 */
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import type { VerifyNeed, VerifyStepResult, WorkflowCodeHost } from '@cuckcode/agent-runtime/workflows';
import { LOCAL_MACHINE, localSandboxSide } from './local-side.ts';

export interface SandboxSide {
  readonly code: WorkflowCodeHost;
  verify(need: VerifyNeed, signal: AbortSignal): Promise<VerifyStepResult>;
  /** Where it ran, for the record. */
  readonly sandboxId: () => string | null;
  /** Releases what the side holds (its /tmp) once the run is over. */
  readonly dispose?: () => void;
  /** The machine (runner id) it runs on. */
  readonly machine?: string;
  /** One command in the sandbox (the kits' files and the verifier's workspace). */
  readonly exec?: (
    argv: readonly string[],
    cwd: string,
    timeoutSeconds: number,
  ) => Promise<{
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly timedOut: boolean;
  }>;
}

export function sandboxSide(services: AppServices, project: OpenProject, machine: string | null = null): SandboxSide {
  if (machine !== null && machine !== LOCAL_MACHINE) {
    throw new HttpError('unavailable', `Workflow jobs run on this machine only in the app, not on ${machine}.`, {
      retryable: false,
    });
  }
  return localSandboxSide(services, project);
}
