/**
 * Per-hunk review of the agent's edits (A2.3): in Manual (`ask`) a server-hosted session does not ask "allow this
 * write?" — it shows the edit as a `file_edit` card, hunk by hunk, and writes ONLY the hunks the person accepted
 * (`decideCodeEdit`). The wrapper sits on the session's tool host: an `fs.write` or `fs.edit` call is read against the
 * file as it is, turned into hunks (`diffHunks`), parked until the person decides, then written whole through
 * `fs.write` with the etag it was computed against (a file changed meanwhile is a `conflict`, never overwritten). The
 * host's own permission prompt for that one write is answered here (the person just decided it); every other request
 * goes to the runtime as before. When the person did not accept it whole, or noted a hunk, the write's answer tells
 * the agent which hunks were left out, where, and the person's notes (`review`, ./review-feedback.ts). In any other
 * mode, and for anything it cannot turn into hunks (a binary file, an edit that does not apply), the call goes to the
 * host unchanged and the host decides.
 */
import type { CheckpointPort, Mode, ToolHostPort } from '@cuckcode/agent-runtime';
import type { FileEditHunk, FileEditPart } from '../../../src/api/contract/index.ts';
import { applyHunks, diffHunks, parseHunks } from '../../../packages/tool-host/src/lib/diff.ts';
import type {
  DiffHunk,
  FsEditInput,
  ToolInput,
  ToolName,
  ToolResult,
} from '../../../packages/tool-host/src/protocol/tools.ts';
import { reviewFeedback } from './review-feedback.ts';

/** One call as a discriminated union over the tool name (so `fs.write`'s input narrows to its own). */
type ToolCall = { [N in ToolName]: { readonly tool: N; readonly input: ToolInput<N> } }[ToolName];

/** How the person decided a pending edit: the hunks accepted (by index) and their notes on any hunk (by index). */
export interface EditDecision {
  readonly accepted: ReadonlySet<number>;
  readonly notes: ReadonlyMap<number, string>;
}

export interface EditReviewDeps {
  /** The session's mode now (review applies in Manual only; a switch mid-turn takes effect at the next write). */
  readonly modeNow: () => Promise<Mode>;
  /** Shows the pending card and waits for the decision: the indexes of the accepted hunks, and the person's notes. */
  readonly propose: (part: FileEditPart, signal: AbortSignal) => Promise<EditDecision>;
  /** The card again, decided (applied or rejected), updated in place. */
  readonly update: (part: FileEditPart) => void;
  readonly newId: () => string;
}

/** The new text of `before` after `input`'s edits, or null when they do not apply (the host then says why). */
function edited(before: string, input: FsEditInput): string | null {
  if (input.patch !== undefined) {
    const hunks = parseHunks(input.patch);
    return hunks === null ? null : applyHunks(before, hunks);
  }
  let text = before;
  for (const edit of input.edits ?? []) {
    const count = edit.oldText === '' ? 0 : text.split(edit.oldText).length - 1;
    if (count === 0 || (count > 1 && edit.replaceAll !== true)) return null;
    text =
      edit.replaceAll === true
        ? text.split(edit.oldText).join(edit.newText)
        : text.replace(edit.oldText, () => edit.newText);
  }
  return text;
}

const decoder = new TextDecoder('utf-8', { fatal: true });

/** The file as `\n` text with its etag; null when it does not exist; 'skip' when it cannot be reviewed as text. */
async function readWhole(
  host: ToolHostPort,
  path: string,
  signal: AbortSignal,
): Promise<{ readonly text: string; readonly etag: string } | null | 'skip'> {
  const read = await host.call({ tool: 'fs.read', input: { path, encoding: 'base64' } }, { signal });
  if (!read.ok) return read.error.code === 'not_found' ? null : 'skip';
  try {
    const text = decoder.decode(Buffer.from(read.output.content, 'base64')).replace(/\r\n/g, '\n');
    return text.includes('\0') ? 'skip' : { text, etag: read.output.etag };
  } catch {
    return 'skip';
  }
}

export function reviewingToolHost<H extends ToolHostPort & { readonly checkpoints: CheckpointPort }>(
  inner: H,
  deps: EditReviewDeps,
): H {
  /** Writes the person just decided: the host's prompt for each is answered `allow_once` here, once. */
  const decided = new Set<string>();

  /** The write as decided, and the hunks it wrote; the agent is told what was left out (./review-feedback.ts). */
  async function review(
    path: string,
    after: (before: string) => string | null,
    signal: AbortSignal,
  ): Promise<{ readonly result: ToolResult<'fs.write'>; readonly written: readonly DiffHunk[] } | 'unreviewed'> {
    const file = await readWhole(inner, path, signal);
    if (file === 'skip') return 'unreviewed';
    const before = file?.text ?? '';
    const next = after(before);
    if (next === null) return 'unreviewed';
    const hunks = diffHunks(before, next);
    if (hunks.length === 0) return 'unreviewed';
    const pending: FileEditPart = {
      type: 'file_edit',
      id: deps.newId(),
      path,
      action: file === null ? 'create' : 'modify',
      baseHash: file?.etag ?? null,
      hunks: hunks.map((hunk, index): FileEditHunk => ({ ...hunk, index, decision: 'pending' })),
      status: 'pending',
      summary: `${String(hunks.length)} change${hunks.length === 1 ? '' : 's'} to ${path}`,
      resultHash: null,
    };
    const { accepted, notes } = await deps.propose(pending, signal);
    const decide = (hunk: FileEditHunk): FileEditHunk => ({
      ...hunk,
      decision: accepted.has(hunk.index) ? 'accepted' : 'rejected',
    });
    const rejected: FileEditPart = { ...pending, status: 'rejected', hunks: pending.hunks.map(decide) };
    // A stopped turn decided nothing: only the person's own decision is told as theirs.
    const feedback = signal.aborted ? null : reviewFeedback(path, rejected.hunks, notes);
    if (accepted.size === 0) {
      deps.update(rejected);
      return {
        result: {
          ok: false,
          error: {
            code: 'permission_denied',
            message: feedback ?? 'the person rejected this edit',
            details: { reason: 'user' },
          },
        },
        written: [],
      };
    }
    const content =
      accepted.size === hunks.length
        ? next
        : applyHunks(
            before,
            hunks.filter((_hunk, index) => accepted.has(index)),
          );
    if (content === null) {
      deps.update(rejected);
      return {
        result: { ok: false, error: { code: 'conflict', message: 'the accepted changes no longer apply' } },
        written: [],
      };
    }
    const key = `fs.write ${path}`;
    decided.add(key);
    let written: ToolResult<'fs.write'>;
    try {
      written = await inner.call(
        { tool: 'fs.write', input: { path, content, baseEtag: file?.etag ?? null } },
        { signal },
      );
    } finally {
      decided.delete(key);
    }
    deps.update(
      written.ok
        ? { ...pending, status: 'applied', hunks: pending.hunks.map(decide), resultHash: written.output.etag }
        : rejected,
    );
    if (!written.ok) return { result: written, written: [] };
    return {
      result: feedback === null ? written : { ok: true, output: { ...written.output, review: feedback } },
      written: accepted.size === hunks.length ? hunks : diffHunks(before, content),
    };
  }

  async function call<T extends ToolName>(
    request: { readonly tool: T; readonly input: ToolInput<T> },
    options: Parameters<ToolHostPort['call']>[1],
  ): Promise<ToolResult<T>> {
    // Narrowed through the union: the same value, typed for the tool that was asked for.
    const as = (result: ToolResult): ToolResult<T> => result;
    const asked = request as ToolCall;
    if ((asked.tool !== 'fs.write' && asked.tool !== 'fs.edit') || (await deps.modeNow()) !== 'ask')
      return inner.call(request, options);
    if (asked.tool === 'fs.write') {
      const { path, content } = asked.input;
      const outcome = await review(path, () => content.replace(/\r\n/g, '\n'), options.signal);
      return outcome === 'unreviewed' ? inner.call(request, options) : as(outcome.result);
    }
    const input = asked.input;
    const outcome = await review(input.path, (before) => edited(before, input), options.signal);
    if (outcome === 'unreviewed') return inner.call(request, options);
    const { result, written } = outcome;
    if (!result.ok) return as(result);
    const { path, etag, size, review: told } = result.output;
    // What was written, as hunks (it answered none before, so edit_file counted 0 changed lines after any review).
    return as({
      ok: true,
      output: { path, etag, size, hunks: written, ...(told === undefined ? {} : { review: told }) },
    } satisfies ToolResult<'fs.edit'>);
  }

  return {
    ...inner,
    call,
    onPermissionRequest(handler) {
      return inner.onPermissionRequest((request, signal) =>
        decided.has(`${request.tool} ${request.target}`) ? Promise.resolve('allow_once') : handler(request, signal),
      );
    },
  };
}
