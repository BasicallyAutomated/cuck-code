/**
 * The `co-edit` folder (A4g.9): agents editing ONE file together through its shared live copy, over the host's
 * co-editing service (server/features/co-editing on the hub), attached as `CO_EDIT`.
 *
 *   open_shared_file   join the copy: its text and revision, who is on it, their claims, the last checks
 *   claim_region       claim the characters you will change (an excerpt, or a range of a revision you read)
 *   edit_shared        change text inside your own claim; the typecheck and affected tests re-run for everyone
 *   release_shared     give claims back, and write the copy to disk or commit it (the only way while shared)
 *
 * Every answer carries `events`: what the other agents did and every check result since your last call.
 */
import { defineTool, defineToolSet, type AgentToolResult } from '../types.ts';
import { hostExtension, hostExtensionOf } from '../agents/extension.ts';
import {
  claimInput,
  editInput,
  openInput,
  releaseInput,
  type CoEditClaimArgs,
  type CoEditEditArgs,
  type CoEditReleaseArgs,
} from './inputs.ts';

export type { CoEditClaimArgs, CoEditEditArgs, CoEditReleaseArgs } from './inputs.ts';

/** A claim as the model reads it: character offsets, with lines for orientation only. */
export interface CoEditClaimListing {
  readonly id: string;
  readonly agent: string;
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly expiresAt: string;
  readonly mine: boolean;
}

/** Something that happened on the file since the agent's last call, in words (checks with their status). */
export interface CoEditEventListing {
  readonly kind: string;
  readonly by: string | null;
  readonly text: string;
}

export interface CoEditFileListing {
  readonly path: string;
  readonly revision: number;
  readonly text: string;
  readonly agents: readonly string[];
  readonly claims: readonly CoEditClaimListing[];
  readonly lastCheck: string | null;
  readonly events: readonly CoEditEventListing[];
}

export interface CoEditPort {
  open(sessionId: string, path: string): Promise<CoEditFileListing>;
  claim(
    sessionId: string,
    args: CoEditClaimArgs,
  ): Promise<{ readonly claim: CoEditClaimListing; readonly events: readonly CoEditEventListing[] }>;
  edit(
    sessionId: string,
    args: CoEditEditArgs,
  ): Promise<{
    readonly revision: number;
    readonly claim: CoEditClaimListing;
    readonly events: readonly CoEditEventListing[];
  }>;
  release(
    sessionId: string,
    args: CoEditReleaseArgs,
  ): Promise<{
    readonly released: number;
    readonly written: number | null;
    readonly commit: string | null;
    /** Where the write landed: the file in the agent's own tree (its lane's worktree, else the project's folder). */
    readonly wroteTo?: string | null;
    readonly events: readonly CoEditEventListing[];
  }>;
}

/** A refusal the port throws: its `code` reaches the model with the message. */
export class CoEditRefused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CoEditRefused';
    this.code = code;
  }
}

export const CO_EDIT = hostExtension<CoEditPort>('coEdit');

async function answer<T>(work: () => Promise<T>): Promise<AgentToolResult<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof CoEditRefused)
      return { ok: false, reason: 'refused', message: `${error.code}: ${error.message}` };
    return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}

export const toolset = defineToolSet('co-edit', (context) => {
  const port = hostExtensionOf(context.ports, CO_EDIT);
  if (port === null) return [];
  return [
    defineTool({
      name: 'open_shared_file',
      description:
        'Joins the shared live copy of a file that you edit together with other agents of the same feature (at most three on one file). Answers its text, its revision, the agents on it, every live claim (character offsets; lines only to orient you) and the last typecheck and test result. While a file is shared, write_file, edit_file and commits of it are refused: change it with claim_region and edit_shared, and write or commit it with release_shared.',
      input: openInput.schema,
      inputJsonSchema: openInput.json,
      readOnly: true,
      effect: 'edit',
      tier: 1,
      target: (args) => args.path,
      execute: (run, args) => answer(() => port.open(run.session.id, args.path)),
    }),
    defineTool({
      name: 'claim_region',
      description:
        'Claims the characters you are about to change in a shared file, so no other agent edits them meanwhile. Give an excerpt that occurs once in the text, or start and end offsets of the revision you read. A claim lasts ttlSeconds (default 120, at most 900) after it was taken or last used, then expires and another agent may take it. Refused while another agent’s live claim overlaps (the answer says until when). On an empty file give an empty excerpt (or start 0, end 0): it claims the whole, empty file. The claim follows its text: edits above it move its offsets, never its content.',
      input: claimInput.schema,
      inputJsonSchema: claimInput.json,
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (args) => `${args.path} (claim)`,
      execute: (run, args) => answer(() => port.claim(run.session.id, args)),
    }),
    defineTool({
      name: 'edit_shared',
      description:
        'Changes a shared file inside one of your own live claims: oldText (once inside the claim) becomes newText, or, on an empty file, oldText "" becomes newText (its first content), or the range from–to of the revision you read becomes insert (rebased onto the text as it is now). The project’s typecheck and the tests this file reaches run again after every change, and every agent on the file gets the result in its events. It does not write the disk: release_shared with then "write" or "commit" does.',
      input: editInput.schema,
      inputJsonSchema: editInput.json,
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (args) => args.path,
      execute: (run, args) => answer(() => port.edit(run.session.id, args)),
    }),
    defineTool({
      name: 'release_shared',
      description:
        'Gives back one claim (claimId) or all of yours on a shared file. With then "write" the shared copy is written to disk in your own working tree (your lane’s worktree, else the project’s folder; missing folders are made, and wroteTo names the file); with "commit" it is written and committed (exactly this file, a Conventional Commit message) on your branch; "leave" also takes you off the file (the last one off writes what is unwritten, and the file is no longer shared). This is the only way a shared file reaches the disk or git. Your place on a file ends when your run ends, or after 10 minutes without a call on it and no live claim.',
      input: releaseInput.schema,
      inputJsonSchema: releaseInput.json,
      readOnly: false,
      effect: 'vcs',
      tier: 1,
      target: (args) => `${args.path} (${args.then ?? 'keep'})`,
      execute: (run, args) => answer(() => port.release(run.session.id, args)),
    }),
  ];
});
