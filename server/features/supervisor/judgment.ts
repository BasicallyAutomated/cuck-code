/**
 * The cheap model's judgment (DESIGN § The supervisor: "a short judgment by a cheap model runs every 10–15 minutes
 * per session"): the recent trail measured against the goal, answered as on track, drifting or stuck. It runs on the
 * Fast tier and its calls go on the ledger under the feature key `supervisor` (the ledger has no `supervisor`
 * CONTEXT kind yet: the call is filed under the session's context, its `feature` column says `supervisor`).
 *
 * The port is injectable: verify-supervisor answers with a scripted stand-in (no vendor key), the server with a
 * billed model port in the session person's organisation.
 */
import type { LedgerContext, Mode, ModelPort } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import type { AppServices } from '../../core/module.ts';
import { sealingKey } from '../accounts/context.ts';
import { billedStream, ParkedError } from '../accounts/billing.ts';
import { billedModelPort } from '../engine/model-port.ts';
import { sessionChoiceOf } from '../sessions/choice.ts';
import { asOwner } from '../sessions/store.ts';
import { AUTO_MODEL_ID } from '../../../src/api/contract/index.ts';

export const SUPERVISOR_FEATURE_KEY = 'supervisor';

/**
 * The judgment's output cap. It was 200, and every one of the review's six answered supervisor calls (2026-11-25,
 * on HY4 Flash and Haiku) came back at exactly 200 tokens: the Fast tier's models reason before they answer, so the
 * cap ran out inside the reasoning and the one-line verdict never came (read as on track). The verdict is one line;
 * the room is for the reasoning. At HY4 Flash's $0.281 per million output tokens a full 2,048 is $0.0006 a check.
 */
export const SUPERVISOR_MAX_OUTPUT_TOKENS = 2_048;

export type Verdict = 'on_track' | 'drifting' | 'stuck';

export interface JudgmentRequest {
  readonly goal: string;
  /** One line per recent step, oldest first (tool names and outcomes, never file contents). */
  readonly trail: readonly string[];
  /** The session's mode: in `plan` writing files is off, so its progress is reading and the plan, never code. */
  readonly mode?: Mode | null;
  readonly ledger: LedgerContext;
  readonly owner: { readonly userId: string; readonly orgId: string | null };
}

export interface Judgment {
  readonly verdict: Verdict;
  readonly reason: string;
}

export interface JudgmentPort {
  judge(request: JudgmentRequest, signal: AbortSignal): Promise<Judgment>;
}

const SYSTEM = [
  'You check whether a coding agent is making progress on its goal.',
  'Read the goal and the recent trail of its steps.',
  'Answer with ONE line: "on_track: <why>", "drifting: <why>" or "stuck: <why>". Nothing else.',
].join(' ');

/**
 * Plan mode's own measure (2026-12-01, "SlingShot Example": a Plan-mode chat was judged "only a todo list was
 * written; no actual code has been implemented", and the nudge pushed it toward code it may not write).
 */
export const PLAN_MODE_JUDGMENT = [
  'The agent is in Plan mode: writing files is off, and it cannot change code.',
  'Its progress is reading what it needs and putting the change in front of the person with submit_plan.',
  'Never call it stuck or drifting for not writing code; call it stuck when it repeats itself without submitting a plan.',
].join(' ');

/** The judgment's instructions for a session in `mode`. */
export const judgmentSystem = (mode: Mode | null | undefined): string =>
  mode === 'plan' ? `${SYSTEM} ${PLAN_MODE_JUDGMENT}` : SYSTEM;

/**
 * Reads the model's one line; anything unreadable is treated as on track (a judgment never blocks work by itself).
 * `cutOff`: the answer stopped at its output cap, which the reason then says (a cap too low reads as this, never as
 * silence).
 */
export function parseVerdict(text: string, cutOff = false): Judgment {
  const line = text.trim().split('\n')[0] ?? '';
  const match = /^(on_track|drifting|stuck)\s*[:-]\s*(.*)$/i.exec(line);
  if (match === null)
    return {
      verdict: 'on_track',
      reason: cutOff ? 'the judgment was cut off at its output limit' : 'the judgment was unreadable',
    };
  const verdict = (match[1] ?? 'on_track').toLowerCase() as Verdict;
  return { verdict, reason: (match[2] ?? '').slice(0, 200) };
}

/** The judgment over any model port: one Fast-tier call, no tools, the answer parsed. */
export function modelJudgment(portFor: (owner: JudgmentRequest['owner']) => ModelPort): JudgmentPort {
  return {
    async judge(request, signal) {
      try {
        return await judgeAt(portFor, request, signal, 'fast');
      } catch (error) {
        // No Fast-tier model here (an app that pins its models, say): the check runs on whatever the router picks,
        // rather than failing every tick (overnight 2026-11-19).
        if (!(error instanceof ParkedError) || error.why !== 'no-capable-model') throw error;
        return judgeAt(portFor, request, signal, null);
      }
    },
  };
}

async function judgeAt(
  portFor: (owner: JudgmentRequest['owner']) => ModelPort,
  request: JudgmentRequest,
  signal: AbortSignal,
  tier: 'fast' | null,
): Promise<Judgment> {
  const port = portFor(request.owner);
  let text = '';
  let cutOff = false;
  for await (const event of port.stream({
    ledger: request.ledger,
    tier: tier === null ? null : { tier, reason: 'the supervisor checks progress on the Fast tier' },
    modelId: null,
    system: judgmentSystem(request.mode),
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Goal: ${request.goal.slice(0, 2_000)}\n\nRecent steps:\n${request.trail.slice(-40).join('\n')}`,
          },
        ],
      },
    ],
    tools: [],
    signal,
  })) {
    if (event.type === 'text.delta') text += event.text;
    if (event.type === 'done' && event.stopReason === 'max_tokens') cutOff = true;
  }
  return parseVerdict(text, cutOff);
}

/** The model a session's person picked (never `auto`), or null: the supervisor's check of it runs on that model. */
async function sessionPickOf(
  services: AppServices,
  owner: { readonly userId: string; readonly orgId: string | null },
  ledger: LedgerContext,
): Promise<string | null> {
  if (!('sessionId' in ledger)) return null;
  const choice = await asOwner(services, owner, (db) => sessionChoiceOf(db, ledger.sessionId)).catch(() => null);
  const modelId = choice?.modelId ?? null;
  return modelId === null || modelId === AUTO_MODEL_ID ? null : modelId;
}

/**
 * The server's judgment: billed through the person's own pools, filed under `supervisor`, on the watched session's
 * picked model when it has one (`sessionPickOf`). `makePort`, `maxOutputTokens` and `stream` are seams for the proofs
 * (judgment-cap.test.ts, judgment-pick.test.ts); the server passes none.
 */
export function serverJudgment(
  services: AppServices,
  makePort: typeof billedModelPort = billedModelPort,
  maxOutputTokens: number = SUPERVISOR_MAX_OUTPUT_TOKENS,
  stream: typeof billedStream = billedStream,
): JudgmentPort {
  return modelJudgment((owner) => ({
    async *stream(request) {
      const orgId = owner.orgId;
      if (orgId === null) return;
      // No transaction is held across a model call (L.6: SQLite has one connection, and the call's own writes would
      // wait on it for ever).
      // The watched session's own picked model, when it has one: the check runs on it, never routed elsewhere
      // (2026-11-27: one working model). Auto or no pick: the Fast tier's chain, as before.
      const pinned = await sessionPickOf(services, owner, request.ledger);
      const call = async (db: Kysely<CoreTables>) => {
        const port = makePort({
          billing: {
            env: { db, key: sealingKey(services), now: services.now },
            actor: { userId: owner.userId, orgId, manager: false, roleId: '' },
          },
          featureKey: SUPERVISOR_FEATURE_KEY,
          maxOutputTokens,
          stream:
            pinned === null
              ? stream
              : (billing, billed) => stream(billing, { ...billed, model: pinned, personPicked: true }),
          // An app without the governance module has no AI policy or blocks to load.
          ...(moduleRuns(services, 'governance') ? {} : { governance: null }),
        });
        const out = [];
        for await (const event of port.stream(request)) out.push(event);
        return out;
      };
      const collected = await call(services.db);
      yield* collected;
    },
  }));
}
