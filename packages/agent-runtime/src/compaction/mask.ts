/**
 * Masking old tool results (round two's `masking`, A5.47; docs/architecture/quality-program.md): what ONE model call
 * is sent, never what is saved. Results older than the last `keepRecent` are replaced by a one-line stub that says what
 * the call was, how big its answer was, and how to see it again (SWE-agent kept the last five observations whole:
 * 18.0% vs 15.0% with full history; arXiv 2508.21433 halved the cost at an equal solve rate).
 *
 * Three rules, each pinned by compaction/mask.test.ts:
 *
 *  - **Errors are never masked.** A failed call, a command that exited non-zero, failing tests: the model needs the
 *    trace to fix what broke (Manus: keep the wrong turns in context).
 *  - **The last `keepRecent` results stay whole, and so does the newest round.** Counted over every result the call
 *    is sent, this turn's and the history's alike (an old turn's file read is older than this turn's). The results
 *    of the newest round (the last assistant message's calls) are never masked however many there are, so every
 *    result reaches the model whole at least once: ten parallel reads are all seen before any is stubbed.
 *  - **The prefix is cache-stable.** Results are masked in fixed blocks of `chunk` from the oldest, so the boundary
 *    moves once every `chunk` results, never at every step; a masked result's stub depends only on its own call and
 *    answer, so once masked it is sent the same bytes every later call. Between two boundary moves each call's
 *    messages start with the previous call's, byte for byte (a vendor's prompt cache keeps hitting).
 *
 * Small results (under `minChars`) are kept: their stub would save nothing. And nothing is masked while the call is
 * small for its model (`MaskBudget`, `maskStartTokens`): a share of the context window, so a 256K local model keeps
 * its results whole well past 48k tokens. Pure and deterministic.
 */
import type { Termination, TestRunStatus } from '@cuckcode/tool-host/protocol';
import type { ModelContent, ModelMessage } from '../ports.ts';

export interface MaskPolicy {
  /** The newest results always sent whole. */
  readonly keepRecent: number;
  /** Older results are masked in blocks of this many (the boundary's step: larger keeps the cache longer). */
  readonly chunk: number;
  /** A result shorter than this is never masked. */
  readonly minChars: number;
}

/**
 * Only RESULTS are ever masked, never the model's own calls (2026-11-26, Cuck Code vs OpenCode test 4): stubbing an
 * old `write_file`'s content showed the model its own calls with "[cleared to save context …]" as their input, and the
 * local Qwen copied it, writing that line as five files' whole content and once running it as a command. A model never
 * writes a tool result, so a result's stub is never copied; its own calls are examples it follows. Long turns that
 * outgrow the window are summarised instead (./turn.ts): prose in the turn's opening, no altered call left in view.
 */
export const DEFAULT_MASK: MaskPolicy = { keepRecent: 5, chunk: 5, minChars: 800 };

/**
 * A window this large keeps more of the newest results whole (2026-11-28). The quality-on refactor run (Cuck Code vs OpenCode, test 5d, Qwen3.8 27B, 262,144 tokens) kept only the
 * last five and re-read files it had just read: 335 of its 420 file reads were of a file unchanged since its last
 * read, 196 of them 6-20 results later, and in its own words. Twenty more results cost about 25k tokens of such a window. The boundary
 * moves in blocks of twenty, so the history changes a quarter as often: each change makes a local server read the
 * prompt again from there (Qwen3.8 resumes only from a checkpoint before it). Windows under this keep `DEFAULT_MASK`.
 */
export const LARGE_WINDOW_TOKENS = 256_000;
export const LARGE_WINDOW_MASK: MaskPolicy = { keepRecent: 20, chunk: 20, minChars: 800 };

/** The policy a call gets for its model's window: `policy`, widened to `LARGE_WINDOW_MASK` on a large window. */
export function policyForWindow(policy: MaskPolicy, contextWindowTokens: number | null): MaskPolicy {
  if (contextWindowTokens === null || contextWindowTokens < LARGE_WINDOW_TOKENS) return policy;
  return {
    keepRecent: Math.max(policy.keepRecent, LARGE_WINDOW_MASK.keepRecent),
    chunk: Math.max(policy.chunk, LARGE_WINDOW_MASK.chunk),
    minChars: policy.minChars,
  };
}

/**
 * When masking starts (HW §4; the Sample site review: Qwen's results were cleared at 48.7k tokens of a 256K window,
 * and it then reasoned "from memory" and miscounted the machines): only once a call is this big, a share of the model's
 * context window, capped so a 1M-token model does not carry every result to 350k tokens on a paid account. Below it
 * every result is sent whole. A call whose window is not known (no `MaskBudget`) masks by count alone, as before.
 */
export const MASK_START_SHARE = 0.35;
export const MASK_START_CAP_TOKENS = 96_000;

/** What one call's size is judged against: its model's context window and what the call carries besides messages. */
export interface MaskBudget {
  /** The model's context window in tokens; null when not known (the default window is assumed). */
  readonly contextWindowTokens: number | null;
  /** The system prompt and tool list's characters (they count toward the call's size). */
  readonly fixedChars?: number;
}

/** The window assumed when the model's is not known (the instruction budget's default: ../tools/instructions). */
const DEFAULT_WINDOW_TOKENS = 200_000;

/** The call size, in tokens, below which nothing is masked. */
export function maskStartTokens(contextWindowTokens: number | null): number {
  const window = contextWindowTokens !== null && contextWindowTokens > 0 ? contextWindowTokens : DEFAULT_WINDOW_TOKENS;
  return Math.min(MASK_START_CAP_TOKENS, Math.floor(window * MASK_START_SHARE));
}

/** A call's messages in tokens, four characters a token (the estimate ./index.ts › estimateTokens uses). */
export function messageTokens(messages: readonly ModelMessage[], fixedChars = 0): number {
  let chars = fixedChars;
  for (const message of messages)
    for (const block of message.content) {
      if (block.type === 'text') chars += block.text.length;
      else if (block.type === 'tool_result') chars += block.content.length;
      else if (block.type === 'tool_use') chars += block.name.length + JSON.stringify(block.input ?? {}).length;
      else chars += block.data.length;
    }
  return Math.ceil(chars / 4);
}

/** Every stub starts with this (a test and a reader can tell a stub from a result). */
export const MASK_STUB_PREFIX = '[cleared to save context: ';

/**
 * How many of `results` (oldest first) are past the boundary: a multiple of `chunk`, leaving whole at least
 * `keepRecent` and the `newest` results of the last round. Never moves back: each round adds its own results, so
 * `results - max(keepRecent, newest)` only grows from one call to the next (a masked result stays masked).
 */
export function maskBoundary(results: number, policy: MaskPolicy = DEFAULT_MASK, newest = 0): number {
  const old = results - Math.max(0, policy.keepRecent, newest);
  if (old <= 0) return 0;
  const chunk = Math.max(1, Math.floor(policy.chunk));
  return Math.floor(old / chunk) * chunk;
}

/**
 * How a shell command ended (tool-host `Termination`): anything but `exit` means the host stopped it, so its output
 * is a failure's (a timed-out `pnpm test` with a trace in stderr). Typed against the protocol so a new value fails
 * the typecheck here instead of being masked silently.
 */
const STOPPED: Readonly<Record<Termination, boolean>> = {
  exit: false,
  timeout: true,
  cancelled: true,
  output_limit: true,
};

/** A test run's status (tool-host `TestRunStatus`): every one but `passed` is a failure. */
const TEST_FAILED: Readonly<Record<TestRunStatus, boolean>> = {
  passed: false,
  failed: true,
  error: true,
  cancelled: true,
  timed_out: true,
};

/** Statuses other tools answer with (installs, deploys, jobs) that report a failure. */
const OTHER_FAILED = new Set(['fail', 'errored', 'timeout', 'killed', 'refused', 'aborted', 'denied', 'crashed']);

const failedStatus = (status: string): boolean =>
  (Object.hasOwn(TEST_FAILED, status) && TEST_FAILED[status as TestRunStatus]) || OTHER_FAILED.has(status);

/**
 * An answer that reports a failure: a non-zero `exitCode`, a command killed by a signal (`exitCode: null` with a
 * `signal`), a `termination` other than `exit`, `failed > 0`, `ok: false` or `passed: false`, or a failed
 * `status`/`state` (every tool-host test status but `passed`, plus `refused`, `fail`, `killed` and the like).
 */
export function isFailureValue(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Readonly<Record<string, unknown>>;
  const exit = 'exitCode' in record ? record['exitCode'] : record['exit'];
  if (typeof exit === 'number' && exit !== 0) return true;
  const signal = record['signal'];
  if (exit === null && typeof signal === 'string' && signal !== '') return true;
  const termination = record['termination'];
  if (typeof termination === 'string')
    if (!Object.hasOwn(STOPPED, termination) || STOPPED[termination as Termination]) return true;
  if (typeof record['failed'] === 'number' && record['failed'] > 0) return true;
  if (record['ok'] === false || record['passed'] === false) return true;
  for (const key of ['status', 'state'] as const) {
    const status = record[key];
    if (typeof status === 'string' && failedStatus(status)) return true;
  }
  return false;
}

/** A result the model must keep seeing: the call failed (`isError`), or its answer reports a failure. */
export function isErrorResult(block: Extract<ModelContent, { type: 'tool_result' }>): boolean {
  if (block.isError) return true;
  try {
    return isFailureValue(JSON.parse(block.content) as unknown);
  } catch {
    return false;
  }
}

/** Tools whose answer can be had again by calling them again (reads); anything else may have effects. */
const REREADABLE = /^(read_|get_|list_|lsp_|find_|search_|ssh_read$|grep$|glob$|todo_read$|web_search$|repo_impact$)/;
/**
 * Reads that CONSUME what they read, so calling again does not give the same answer: `read_process_output` reads a
 * ring buffer from an offset (and reports what was dropped). Their stubs never promise the output can be had again.
 */
const CONSUMING = new Set(['read_process_output']);

/** Whether calling `name` again gives the masked answer back (a stub promises it only then). */
export const rereadable = (name: string): boolean => REREADABLE.test(name) && !CONSUMING.has(name);

const clip = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

/** What a call was, in a few words: its path and lines, its pattern or its command; else its input, clipped. */
export function callTarget(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Readonly<Record<string, unknown>>;
  const str = (key: string): string | null => {
    const value = record[key];
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const num = (key: string): number | null => {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const path = str('path') ?? str('file') ?? str('url');
  const pattern = str('pattern') ?? str('query');
  const command = str('command');
  const parts: string[] = [];
  if (command !== null) parts.push(`\`${clip(command, 80)}\``);
  if (pattern !== null) parts.push(`"${clip(pattern, 60)}"`);
  if (path !== null) {
    const offset = num('offset') ?? num('start') ?? num('startLine');
    const limit = num('limit');
    const end = num('end') ?? num('endLine') ?? (offset !== null && limit !== null ? offset + limit - 1 : null);
    const lines = offset === null ? '' : ` ${String(offset)}-${end === null ? '' : String(end)}`;
    parts.push(`${clip(path, 120)}${lines}`);
  }
  if (parts.length > 0) return parts.join(' in ');
  const json = JSON.stringify(input);
  return json === '{}' ? '' : clip(json, 80);
}

/** The size of an answer as the stub says it: four characters a token, the estimate ./index.ts › estimateTokens uses. */
const tokensLabel = (chars: number): string => {
  const tokens = Math.ceil(chars / 4);
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k tokens` : `${String(tokens)} tokens`;
};

/**
 * The stub a masked result is sent as. Depends only on the call and the answer's size: the same bytes every call.
 * `outcome`: whether the call worked, said in the stub (a compaction's stand-ins, ./keep.ts, which also stand in for a
 * failure); absent, nothing is said (masking never masks a failure).
 */
export function maskStub(
  name: string,
  input: unknown,
  chars: number,
  images: number,
  superseded = false,
  outcome?: 'ok' | 'failed',
): string {
  const target = callTarget(input);
  const size = `${outcome === undefined ? '' : `${outcome} · `}${tokensLabel(chars)}${images === 0 ? '' : ` and ${String(images)} image${images === 1 ? '' : 's'}`}`;
  const again = superseded
    ? 'the same call was made again later: its newer answer is shown there'
    : rereadable(name)
      ? `call ${name} again to see it`
      : 'it is no longer shown; run it again only if you need it and it is safe to repeat';
  return `${MASK_STUB_PREFIX}${name}${target === '' ? '' : ` ${target}`} · ${size} · ${again}]`;
}

/**
 * The newest round's call ids: the last assistant message's calls, and every result sent after it. The model has not
 * seen these answers yet, so the boundary leaves all of them whole (they are always the last results sent).
 */
export function newestRound(messages: readonly ModelMessage[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message === undefined) continue;
    for (const block of message.content) {
      if (message.role === 'assistant' && block.type === 'tool_use') ids.add(block.id);
      if (message.role === 'user' && block.type === 'tool_result') ids.add(block.toolUseId);
    }
    if (message.role === 'assistant') break;
  }
  return ids;
}

interface Called {
  readonly name: string;
  readonly input: unknown;
}

/**
 * Results the same call answered again later (a file read twice, the same search twice), past the boundary but
 * before `cut` = boundary + keepRecent: the older answer is cleared, the newer stays whole (2026-11-28, test 5d:
 * the 262K Qwen re-read unchanged files 335 times). Only a re-readable call counts (its answer is the same thing
 * asked again), never the newest round, never an error (`maskMessages` keeps those). Cache-stable: `cut` moves only
 * with the boundary, so between two boundary moves the set is the same, and it only grows.
 */
function supersededResults(
  messages: readonly ModelMessage[],
  calls: ReadonlyMap<string, Called>,
  fresh: ReadonlySet<string>,
  boundary: number,
  cut: number,
): ReadonlySet<number> {
  const keys: (string | null)[] = [];
  const ids: string[] = [];
  for (const message of messages)
    for (const block of message.content) {
      if (block.type !== 'tool_result') continue;
      const call = calls.get(block.toolUseId);
      keys.push(
        call !== undefined && rereadable(call.name) ? `${call.name}\u0000${JSON.stringify(call.input ?? null)}` : null,
      );
      ids.push(block.toolUseId);
    }
  const end = Math.min(cut, keys.length);
  const out = new Set<number>();
  for (let at = boundary; at < end; at += 1) {
    const key = keys[at];
    if (key === null || key === undefined || fresh.has(ids[at] ?? '')) continue;
    for (let later = at + 1; later < end; later += 1)
      if (keys[later] === key) {
        out.add(at);
        break;
      }
  }
  return out;
}

/**
 * The messages one model call is sent, with results older than the boundary stubbed (errors and small results
 * kept, an image that came with a masked result dropped with it). Nothing to mask: `messages` itself.
 */
export function maskMessages(
  messages: readonly ModelMessage[],
  policy: MaskPolicy = DEFAULT_MASK,
  /** The call's model window: under `maskStartTokens` of it nothing is masked (absent: by count alone). */
  budget?: MaskBudget,
): readonly ModelMessage[] {
  if (
    budget !== undefined &&
    messageTokens(messages, budget.fixedChars ?? 0) < maskStartTokens(budget.contextWindowTokens)
  )
    return messages;
  // A large window keeps more of the newest results whole (`policyForWindow`); a call with no window, by count alone.
  const effective = budget === undefined ? policy : policyForWindow(policy, budget.contextWindowTokens);
  const calls = new Map<string, Called>();
  let results = 0;
  for (const message of messages)
    for (const block of message.content) {
      if (block.type === 'tool_use') calls.set(block.id, { name: block.name, input: block.input });
      if (block.type === 'tool_result') results += 1;
    }
  const fresh = newestRound(messages);
  const boundary = maskBoundary(results, effective, fresh.size);
  if (boundary === 0) return messages;
  const superseded = supersededResults(messages, calls, fresh, boundary, boundary + effective.keepRecent);
  const maskedEnd = Math.max(boundary, ...[...superseded].map((at) => at + 1));
  let ordinal = 0;
  let changed = false;
  const out: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role !== 'user' || ordinal >= maskedEnd) {
      for (const block of message.content) if (block.type === 'tool_result') ordinal += 1;
      out.push(message);
      continue;
    }
    const content: ModelContent[] = [];
    let touched = false;
    for (let at = 0; at < message.content.length; at += 1) {
      const block = message.content[at];
      if (block === undefined) continue;
      if (block.type !== 'tool_result') {
        content.push(block);
        continue;
      }
      const repeated = superseded.has(ordinal);
      const old = ordinal < boundary || repeated;
      ordinal += 1;
      // The pictures that came with this result (they follow it in the same message).
      let images = 0;
      let chars = block.content.length;
      while (message.content[at + 1 + images]?.type === 'image') {
        const image = message.content[at + 1 + images];
        if (image?.type === 'image') chars += image.data.length;
        images += 1;
      }
      const keep = !old || isErrorResult(block) || chars < effective.minChars;
      if (keep) {
        content.push(block);
        continue;
      }
      const call = calls.get(block.toolUseId) ?? { name: 'a tool', input: null };
      content.push({ ...block, content: maskStub(call.name, call.input, chars, images, repeated) });
      at += images;
      touched = true;
    }
    if (touched) changed = true;
    out.push(touched ? { role: message.role, content } : message);
  }
  return changed ? out : messages;
}
