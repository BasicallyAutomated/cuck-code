/**
 * A chat on a registered harness (../chat-harnesses/registry.ts: OpenCode, and Codex from its lane): which one the
 * chat runs on (`agent_sessions.harness`, migration 0022), the person's switch to it (refused, saying why, when it
 * cannot answer here now), its "Runs on" answer and the turn's account. Claude Code keeps its own switch
 * (`claude_code`, ./on-claude-code.ts); one harness answers a chat: setting one clears the other.
 */
import type { AgentSession } from '@cuckcode/agent-runtime';
import {
  REGISTERED_CHAT_HARNESS_IDS,
  type ChatHarnessId,
  type CodeSessionEngine,
  type RegisteredChatHarnessId,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import type { Actor } from '../accounts/service.ts';
import {
  chatHarnessRuntime,
  isRefusal,
  type ChatHarnessRuntime,
  type HarnessAccountPicks,
  type HarnessAsker,
  type HarnessTurnAccount,
} from '../chat-harnesses/registry.ts';
import { sessionAccountPicksOf } from './account-pick-store.ts';
import { harnessReportedModelOf } from './harness-sessions.ts';
import { asOwner, type SessionOwner } from './store.ts';

const isRegistered = (value: string | null | undefined): value is RegisteredChatHarnessId =>
  value !== null && value !== undefined && (REGISTERED_CHAT_HARNESS_IDS as readonly string[]).includes(value);

const askerFor = (services: AppServices, actor: Actor): HarnessAsker => ({
  services,
  env: { db: services.db, key: sealingKey(services), now: services.now },
  actor,
});

/** The actor of a session's owner (only `userId` and `orgId` decide an account), as ./on-claude-code.ts reads it. */
const actorOfOwner = (owner: SessionOwner): Actor | null =>
  owner.orgId === null ? null : { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: 'member' };

/** The chat's registered harness, or null (this app's agent, or Claude Code). */
export async function sessionHarnessOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<RegisteredChatHarnessId | null> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('harness').where('id', '=', sessionId).executeTakeFirst(),
  );
  return isRegistered(row?.harness) ? row.harness : null;
}

/** The chat's harness by id, as the runs-on answer names it. */
export async function harnessIdOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<ChatHarnessId> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select(['harness', 'claude_code']).where('id', '=', sessionId).executeTakeFirst(),
  );
  if (isRegistered(row?.harness)) return row.harness;
  return row?.claude_code === 1 ? 'claude-code' : 'cuck-code';
}

/**
 * The columns a pick of `harness` writes, checked first: a registered harness must be in this build and able to
 * answer this person here (its own refusal is said as it is: "OpenCode needs an API-key …").
 */
export async function harnessColumnsFor(
  services: AppServices,
  principal: Principal,
  harness: ChatHarnessId,
): Promise<{ readonly claude_code: 0 | 1; readonly harness: RegisteredChatHarnessId | null }> {
  if (harness === 'cuck-code') return { claude_code: 0, harness: null };
  if (harness === 'claude-code') return { claude_code: 1, harness: null };
  const runtime = chatHarnessRuntime(harness);
  if (runtime === null)
    throw validation(`${harness === 'codex' ? 'Codex' : harness} support is not in this build yet.`);
  if (!modulesRun(services, ['accounts', 'engines']))
    throw validation(`${runtime.name} needs the accounts and engines modules.`);
  const described = await runtime.describe(askerFor(services, actorOf(principal)), AbortSignal.timeout(30_000));
  if (described.availability.state === 'unavailable') throw validation(described.availability.detail);
  return { claude_code: 0, harness };
}

/** The "Runs on" answer of a chat on `harness`: as its account now, or refused saying why. */
export async function harnessEngineView(
  services: AppServices,
  owner: SessionOwner,
  projectId: string,
  sessionId: string,
  harness: RegisteredChatHarnessId,
  modelId: string | null,
): Promise<CodeSessionEngine> {
  const runtime = chatHarnessRuntime(harness);
  const actor = actorOfOwner(owner);
  if (runtime === null || actor === null)
    return {
      kind: 'refused',
      harness,
      reason: `${harness === 'codex' ? 'Codex' : harness} support is not in this build.`,
    };
  const asker = askerFor(services, actor);
  const picks = await harnessPicksOf(services, owner, sessionId, harness);
  const [account, described] = await Promise.all([
    runtime.accountFor(asker, owner, projectId, modelId, picks),
    runtime.describe(asker, AbortSignal.timeout(30_000), picks),
  ]);
  if (isRefusal(account)) return { kind: 'refused', harness, reason: account.refused };
  const reported = await harnessReportedModelOf(services, owner, sessionId, harness).catch(() => null);
  return {
    kind: 'harness',
    harness,
    account: { id: account.accountId, label: account.label },
    models: described.models,
    ...(reported === null ? {} : { reportedModel: reported }),
  };
}

/** The chat's own accounts for `harness` (./account-picks.ts): OpenCode's and Codex's; another takes none. */
const harnessPicksOf = async (
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  harness: RegisteredChatHarnessId,
): Promise<HarnessAccountPicks> => (await sessionAccountPicksOf(services, owner, sessionId))[harness] ?? {};

/** The runtime and account a turn of the chat on `harness` runs as (its own picks, when it has any), or why not. */
export async function harnessTurnOf(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'projectId'>,
  harness: RegisteredChatHarnessId,
  modelId: string | null,
): Promise<
  { readonly runtime: ChatHarnessRuntime; readonly account: HarnessTurnAccount } | { readonly refused: string }
> {
  const runtime = chatHarnessRuntime(harness);
  if (runtime === null)
    return { refused: `${harness} support is not in this build: convert the chat to another harness.` };
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const picks = await harnessPicksOf(services, owner, session.id, harness);
  const asker = askerFor(services, actorOf(principal));
  const account = await runtime.accountFor(asker, owner, session.projectId, modelId, picks);
  return isRefusal(account) ? account : { runtime, account };
}
