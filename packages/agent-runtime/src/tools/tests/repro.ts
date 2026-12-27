/**
 * The reproduction-first tools (round two, lane TESTS; A5.45; ../../modes/repro-first.ts): `submit_repro` runs the
 * agent's repro on the code AS IT WAS (the pre-fix tree, the negative control) and accepts it only when it fails there;
 * `could_not_reproduce` is the escape, which leaves the fix labelled unproven; `get_repro` reads where the fix stands.
 * Offered by the host with its world (the pre-fix tree, the test runs): `createReproToolSet(access)`.
 */
import type { ReproProof, ReproRecord } from '../../modes/repro-first.ts';
import type { AgentSession } from '../../types.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { QUALITY_TOOL_FOLDER } from './propose-change.ts';

export const SUBMIT_REPRO = 'submit_repro';
export const COULD_NOT_REPRODUCE = 'could_not_reproduce';

/** Where a bug fix stands, as the tools answer it. */
export interface ReproListing {
  readonly phase: ReproRecord['phase'] | null;
  readonly proof: ReproProof | null;
  readonly reproFiles: readonly string[];
  /** The repro's run on the pre-fix tree (the negative control), one line per file. */
  readonly preFix: readonly string[];
  /** What to do next, in one line. */
  readonly next: string;
}

export type ReproAnswer =
  | { readonly ok: true; readonly repro: ReproListing }
  | { readonly ok: false; readonly reason: string; readonly repro: ReproListing | null };

export interface ReproAccess {
  /** Runs `files` (the current content) on the pre-fix tree; accepted only when they fail there. */
  submit(session: AgentSession, files: readonly string[], signal: AbortSignal): Promise<ReproAnswer>;
  couldNotReproduce(session: AgentSession, tried: string, signal: AbortSignal): Promise<ReproAnswer>;
  status(session: AgentSession, signal: AbortSignal): Promise<ReproListing | null>;
}

const submitInput = object({
  paths: f.strings('The test file(s) that reproduce the bug (root-relative).', 10),
});
const triedInput = object({
  tried: f.string('What you tried to reproduce it: the inputs, the tests you wrote, what happened.', {
    min: 15,
    max: 2000,
  }),
});
const statusInput = object({});

const answered = (answer: ReproAnswer): AgentToolResult<ReproListing> =>
  answer.ok
    ? { ok: true, value: answer.repro }
    : {
        ok: false,
        reason: 'refused',
        message: answer.repro === null ? answer.reason : `${answer.reason}\nNext: ${answer.repro.next}`,
      };

export function createReproToolSet(access: ReproAccess): ToolSet {
  return defineToolSet(QUALITY_TOOL_FOLDER, () => [
    defineTool({
      name: SUBMIT_REPRO,
      description:
        'For a BUG FIX under repro first: runs your repro test(s) on the code as it was before your edits (the pre-fix ' +
        'tree) and accepts them only if they FAIL there, which proves they show the bug. A repro that passes there, or ' +
        'cannot load there, is refused with why. Accepted, code edits are open: fix the bug; when you end your turn the ' +
        'repro and the tests near your change run on the fix. It waits for the run (it may take a while).',
      input: submitInput.schema,
      inputJsonSchema: submitInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 1,
      target: (input) => `repro: ${input.paths.join(', ')}`.slice(0, 300),
      async execute(context, input): Promise<AgentToolResult<ReproListing>> {
        const paths = [...new Set(input.paths.map((path) => path.trim()).filter((path) => path !== ''))];
        if (paths.length === 0) return { ok: false, reason: 'invalid', message: 'name the repro test file(s)' };
        return answered(await access.submit(context.session, paths, context.signal));
      },
    }),
    defineTool({
      name: COULD_NOT_REPRODUCE,
      description:
        'For a BUG FIX under repro first, when you could not write a test that fails on the code as it was: says what ' +
        'you tried. Code edits are then open, and the fix is labelled UNPROVEN (never passed): say so when you report it.',
      input: triedInput.schema,
      inputJsonSchema: triedInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: () => 'could not reproduce',
      async execute(context, input): Promise<AgentToolResult<ReproListing>> {
        return answered(await access.couldNotReproduce(context.session, input.tried, context.signal));
      },
    }),
    defineTool({
      name: 'get_repro',
      description:
        'Reads where this session’s bug fix stands under repro first: the phase (reproducing, fixing, verified, ' +
        'unreproduced), how it is proven, the repro files and their run on the pre-fix tree. Reading changes nothing.',
      input: statusInput.schema,
      inputJsonSchema: statusInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: () => 'repro',
      async execute(context): Promise<AgentToolResult<ReproListing>> {
        const status = await access.status(context.session, context.signal);
        return status === null
          ? { ok: false, reason: 'gap', message: 'repro first is not running for this session (not a bug fix, or off)' }
          : { ok: true, value: status };
      },
    }),
  ]);
}
