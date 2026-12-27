/**
 * The copy as a person's browser reads it (A4g.10): the answer of `sync`. Positions are characters, never lines.
 * `text` is set when the browser must start over from the whole text (`since` was null or no longer replayable);
 * otherwise `ops` are the edits since the revision it held, oldest first, its own included.
 */
import type { CoEditCheckResult } from './checks.ts';
import type { ClaimView, Participant } from './types.ts';
import type { SharedFile } from './shared-file.ts';
import type { AppliedOp } from './text.ts';
import type { PersonRecord } from './people.ts';

export type CheckView = CoEditCheckResult;

export interface PeopleSync {
  readonly revision: number;
  readonly writtenRevision: number;
  readonly text: string | null;
  readonly ops: readonly AppliedOp[];
  readonly you: string;
  readonly people: readonly PersonRecord[];
  readonly agents: readonly Participant[];
  readonly claims: readonly ClaimView[];
  readonly checking: boolean;
  readonly lastCheck: CoEditCheckResult | null;
}

export function peopleSyncOf(file: SharedFile, you: string, ops: readonly AppliedOp[] | null): PeopleSync {
  const view = file.view();
  return {
    revision: view.revision,
    writtenRevision: view.writtenRevision,
    text: ops === null ? view.text : null,
    ops: ops ?? [],
    you,
    people: file.people(),
    agents: view.participants,
    claims: view.claims,
    checking: view.checking,
    lastCheck: view.lastCheck,
  };
}
