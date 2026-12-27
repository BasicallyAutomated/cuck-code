/**
 * The agent's `co-edit` folder over the co-editing service (packages/agent-runtime/src/tools/co-edit). A session is
 * an agent on the file; every answer drains its inbox into `events`, so what the others did and every check result
 * reach it at its next step.
 *
 * Wired by the sessions host (../sessions/co-edit-wiring.ts): `attachHostExtension(ports, CO_EDIT, coEditToolPort(
 * coEdit, { projectId, agentOf }))` beside the lanes extension, `co-edit` in the code profile's folders, and each
 * turn's tool host wrapped with `guardToolHost` (./guard.ts).
 */
import {
  CoEditRefused,
  type CoEditClaimListing,
  type CoEditEventListing,
  type CoEditFileListing,
  type CoEditPort,
} from '@cuckcode/agent-runtime/tools';
import { MAIN_SPACE, type CoEditService, type CoEditAgent } from './service.ts';
import type { SharedFile } from './shared-file.ts';
import { CoEditError, type ClaimView, type CoEditEvent } from './types.ts';
import type { CoEditCheckResult } from './checks.ts';

export interface CoEditToolPortOptions {
  readonly projectId: string;
  /** The session as an agent: its directory name and the feature it works on (its lane's, else the project's). */
  readonly agentOf: (sessionId: string) => CoEditAgent | Promise<CoEditAgent>;
  /**
   * The tree the session's files are in, as a co-editing space (./service.ts › MAIN_SPACE, the project's folder, by
   * default): its copies are opened from, written to and committed in that tree only. Asked at every call, so a
   * session that takes its own lane mid-turn edits its lane's copies from then on.
   */
  readonly spaceOf?: (sessionId: string) => string | Promise<string>;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export function checkLine(result: CoEditCheckResult): string {
  const tests =
    result.tests.status === 'none'
      ? 'no test reaches it'
      : `tests ${result.tests.status}${result.tests.files === null ? ' (all)' : ` (${String(result.tests.files.length)} files)`}`;
  return `revision ${String(result.revision)}: typecheck ${result.typecheck.status}, ${tests}`;
}

export function eventListing(event: CoEditEvent, names: (agentId: string) => string): CoEditEventListing {
  switch (event.kind) {
    case 'checked':
      return { kind: 'checked', by: null, text: checkLine(event.result) };
    case 'claimed':
      return {
        kind: 'claimed',
        by: names(event.claim.agentId),
        text: `claimed lines ${String(event.claim.startLine)}–${String(event.claim.endLine)} until ${iso(event.claim.expiresAt)}`,
      };
    case 'edited':
      return {
        kind: 'edited',
        by: names(event.agentId),
        text: `edited at ${String(event.from)} → revision ${String(event.revision)}`,
      };
    case 'committed':
      return {
        kind: 'committed',
        by: names(event.agentId),
        text: `committed revision ${String(event.revision)} as ${event.sha.slice(0, 12)}`,
      };
    case 'written':
      return { kind: 'written', by: names(event.agentId), text: `wrote revision ${String(event.revision)} to disk` };
    case 'joined':
      return { kind: 'joined', by: event.name, text: 'joined the file' };
    case 'left':
    case 'released':
    case 'expired':
      return {
        kind: event.kind,
        by: names(event.agentId),
        text: event.kind === 'expired' ? 'a claim expired' : event.kind,
      };
  }
}

export function coEditToolPort(service: CoEditService, options: CoEditToolPortOptions): CoEditPort {
  const projectId = options.projectId;
  const spaceOf = async (sessionId: string): Promise<string> => (await options.spaceOf?.(sessionId)) ?? MAIN_SPACE;
  const shared = async (sessionId: string, path: string): Promise<SharedFile> => {
    const file = service.get(projectId, path, await spaceOf(sessionId));
    if (file === null) throw new CoEditRefused('not_shared', 'open the shared file first (open_shared_file)');
    return file;
  };
  const names = (file: SharedFile) => (agentId: string) =>
    file.view().participants.find((p) => p.agentId === agentId)?.name ??
    file.people().find((person) => person.id === agentId)?.name ??
    agentId;
  const claimListing = (file: SharedFile, sessionId: string, claim: ClaimView): CoEditClaimListing => ({
    id: claim.id,
    agent: names(file)(claim.agentId),
    start: claim.start,
    end: claim.end,
    startLine: claim.startLine,
    endLine: claim.endLine,
    expiresAt: iso(claim.expiresAt),
    mine: claim.agentId === sessionId,
  });
  const events = (file: SharedFile, sessionId: string) =>
    file.drain(sessionId).map((e) => eventListing(e, names(file)));
  const run = async <T>(work: () => Promise<T> | T): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof CoEditError) throw new CoEditRefused(error.code, error.message);
      throw error;
    }
  };
  return {
    open: (sessionId, path) =>
      run(async (): Promise<CoEditFileListing> => {
        const file = await service.open(projectId, path, await options.agentOf(sessionId), await spaceOf(sessionId));
        const view = file.view();
        return {
          path: view.path,
          revision: view.revision,
          text: view.text,
          agents: view.participants.map((p) => p.name),
          claims: view.claims.map((claim) => claimListing(file, sessionId, claim)),
          lastCheck: view.lastCheck === null ? null : checkLine(view.lastCheck),
          events: events(file, sessionId),
        };
      }),
    claim: (sessionId, args) =>
      run(async () => {
        const file = await shared(sessionId, args.path);
        const input =
          args.excerpt !== undefined
            ? { excerpt: args.excerpt }
            : { revision: args.revision ?? 0, start: args.start ?? 0, end: args.end ?? 0 };
        const claim = file.claim(sessionId, input, (args.ttlSeconds ?? 120) * 1000, args.note ?? '');
        return { claim: claimListing(file, sessionId, claim), events: events(file, sessionId) };
      }),
    edit: (sessionId, args) =>
      run(async () => {
        const file = await shared(sessionId, args.path);
        const input =
          args.claimId !== undefined
            ? { claimId: args.claimId, oldText: args.oldText ?? '', newText: args.newText ?? '' }
            : { revision: args.revision ?? 0, from: args.from ?? 0, to: args.to ?? 0, insert: args.insert ?? '' };
        const done = file.edit(sessionId, input);
        return {
          revision: done.revision,
          claim: claimListing(file, sessionId, done.claim),
          events: events(file, sessionId),
        };
      }),
    release: (sessionId, args) =>
      run(async () => {
        const space = await spaceOf(sessionId);
        const file = await shared(sessionId, args.path);
        const released = file.release(sessionId, args.claimId ?? null);
        const before = file.view().writtenRevision;
        let written: number | null = null;
        let commit: string | null = null;
        if (args.then === 'write') written = await file.write(sessionId);
        if (args.then === 'commit') {
          commit = await file.commit(sessionId, args.message ?? '');
          written = file.view().writtenRevision;
        }
        const drained = events(file, sessionId);
        // The last one out ends the copy, writing what was not written yet.
        if (args.then === 'leave') await service.leave(projectId, args.path, sessionId, space);
        const after = file.view().writtenRevision;
        if (written === null && after !== before) written = after;
        return { released, written, commit, wroteTo: written === null ? null : file.diskPath, events: drained };
      }),
  };
}
