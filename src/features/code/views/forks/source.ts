/**
 * What the Forks panel needs from the server (A5.7, A5.13), as a port: the contract endpoints that serve it are the
 * integrator's (docs/openapi.json), so until they land the panel is dormant (./panel.tsx) and the views are proven
 * against a scripted source. The shapes mirror server/features/{presence,forks}.
 */
import { createContext, use } from 'react';

export type SourceMode = 'plan' | 'ask' | 'acceptEdits' | 'auto' | 'bypass';
export type SourceEffect = 'edit' | 'execute' | 'vcs' | 'network' | 'memory' | 'control';

export interface PresentPerson {
  readonly userId: string;
  readonly name: string;
  /** The file they are on, or null when they are in the session. */
  readonly file: string | null;
}

export interface Colleague {
  readonly userId: string;
  readonly name: string;
}

export interface IncomingOffer {
  readonly id: string;
  readonly fromName: string;
  readonly note: string;
  /** The session's mode now, and the mode it would run in for the receiver (their own ceiling). */
  readonly sessionMode: SourceMode;
  readonly receiverMode: SourceMode;
}

export interface TogetherView {
  readonly people: readonly PresentPerson[];
  readonly colleagues: readonly Colleague[];
  readonly incoming: IncomingOffer | null;
}

export interface ForkStep {
  readonly turnId: string;
  readonly turnLabel: string;
  readonly stepIndex: number;
  readonly tool: string;
  readonly effect: SourceEffect | null;
}

export interface ForkLink {
  readonly sessionId: string;
  readonly title: string;
  readonly fromStepIndex: number;
}

/** A replay made from this session (A5.13): the session it saved as, with the model and how the recording matched. */
export interface ReplayLink {
  readonly sessionId: string;
  readonly title: string;
  readonly modelName: string | null;
  readonly matched: { readonly exact: number; readonly sameTool: number; readonly unmatched: number } | null;
}

export interface ForksView {
  readonly steps: readonly ForkStep[];
  readonly forks: readonly ForkLink[];
  readonly replays: readonly ReplayLink[];
  readonly models: readonly { readonly id: string; readonly name: string }[];
}

export interface ReplayView {
  readonly modelName: string;
  readonly matched: { readonly exact: number; readonly sameTool: number; readonly unmatched: number };
  readonly writesAnswered: number;
  readonly stopped: boolean;
}

/** A refusal the server named (the reason keys of server/features/{presence,forks}); anything else is an error. */
export interface Refusal<R extends string> {
  readonly ok: false;
  readonly reason: R;
}

export interface WorkTogetherSource {
  together(sessionId: string): Promise<TogetherView>;
  offer(sessionId: string, toUserId: string, note: string): Promise<{ readonly ok: true } | Refusal<string>>;
  accept(offerId: string): Promise<{ readonly ok: true; readonly mode: SourceMode } | Refusal<string>>;
  decline(offerId: string): Promise<void>;
  forks(sessionId: string): Promise<ForksView>;
  fork(
    sessionId: string,
    turnId: string,
    stepIndex: number,
  ): Promise<{ readonly ok: true; readonly title: string } | Refusal<string>>;
  replay(sessionId: string, modelId: string, onUnmatched: 'gap' | 'stop'): Promise<ReplayView>;
}

export const WorkTogetherContext = createContext<WorkTogetherSource | null>(null);

export function useWorkTogether(): WorkTogetherSource {
  const source = use(WorkTogetherContext);
  if (source === null) throw new Error('useWorkTogether() outside a WorkTogetherContext');
  return source;
}
