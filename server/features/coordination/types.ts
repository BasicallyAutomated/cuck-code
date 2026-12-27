/** Agents talking: the shapes (./service.ts re-exports them). */
export interface AgentEntry {
  readonly sessionId: string;
  /** Unique within what a caller can see: `auth-refactor`, `tests-writer`. */
  readonly name: string;
  readonly projectId: string;
  readonly laneId: string | null;
  readonly machineId: string | null;
  readonly doingNow: string | null;
  /** The person the agent works for. */
  readonly personId: string;
}

export interface Visibility {
  /** Whether `personId` may see `projectId` (the projects' own scope rule). */
  canSee(personId: string, projectId: string): Promise<boolean>;
}

export type InboxItem =
  | {
      readonly kind: 'peer';
      readonly id: string;
      readonly from: { readonly sessionId: string; readonly name: string; readonly personId: string };
      readonly text: string;
      readonly at: number;
      /** The sending chat's title and its project's name, when it is one of the person's sessions (./session-inbox.ts). */
      readonly chat?: string;
      readonly project?: string | null;
    }
  | {
      readonly kind: 'event';
      readonly id: string;
      readonly source: 'tests' | 'lanes' | 'queue';
      readonly laneId: string | null;
      readonly text: string;
      readonly at: number;
    };

export type LogKind =
  'claim' | 'overlap' | 'edit_in_claim' | 'main_moved' | 'notice' | 'question' | 'message' | 'chatter';

export interface LogEntry {
  readonly id: string;
  readonly projectId: string;
  readonly at: number;
  readonly kind: LogKind;
  /** The agent's name, or `system`. */
  readonly from: string;
  /** The lanes it concerns (an agent sees the entries for its lane and the ones for none). */
  readonly laneIds: readonly string[];
  readonly text: string;
  /** For a message: the two people who see it (everyone on the project sees the rest). */
  readonly people: readonly string[];
}

export type Actor =
  | { readonly kind: 'person'; readonly personId: string; readonly admin: boolean }
  | { readonly kind: 'agent'; readonly sessionId: string };

export type SessionAction = 'answer_prompt' | 'raise_mode' | 'stop_session';

export class CoordinationError extends Error {
  readonly code: 'not_found' | 'ambiguous' | 'forbidden' | 'invalid' | 'chatter' | 'peers_inform_only';
  constructor(code: CoordinationError['code'], message: string) {
    super(message);
    this.name = 'CoordinationError';
    this.code = code;
  }
}

export interface CoordinationOptions {
  readonly visibility: Visibility;
  readonly now?: () => number;
  readonly chatter?: { readonly maxExchanges: number };
  /** The supervisor hears a tripped guard. */
  readonly onChatter?: (event: { readonly a: string; readonly b: string; readonly exchanges: number }) => void;
  readonly maxMessageChars?: number;
}
