/**
 * `listChatHarnesses` (src/api/contract/chat-harnesses.ts): every harness of CHAT_HARNESS_IDS, in that order, for this
 * person. This app's agent and Claude Code are built in (their wiring predates the registry); every other id is its
 * registered `ChatHarnessRuntime`'s description, or `not-built` when this build has none.
 */
import {
  CHAT_HARNESS_IDS,
  CLAUDE_CODE_MODELS,
  type ChatHarness,
  type ChatHarnessAccount,
  type ChatHarnessAvailability,
  type ChatHarnessList,
  type RegisteredChatHarnessId,
} from '../../../src/api/contract/index.ts';
import { brand } from '../../../brand/brand.config.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { isOwnClaudeAccount } from '../accounts/claude.ts';
import { claudeSignInState } from '../accounts/claude-launch.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import { statusOf } from '../accounts/repo.ts';
import { usableAccounts } from '../accounts/service.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { claudeCodeInstall } from '../engines/claude-install.ts';
import { chatHarnessRuntime, type HarnessAsker } from './registry.ts';

/** Fixed names and lines of the harnesses with no registered runtime yet (as data). */
const NAMES: Readonly<Record<RegisteredChatHarnessId, { readonly name: string; readonly description: string }>> = {
  opencode: { name: 'OpenCode', description: 'OpenCode on your API keys or local models (never a subscription).' },
  codex: { name: 'Codex', description: 'OpenAI’s Codex CLI, on your ChatGPT plan or an OpenAI key.' },
};

export const askerOf = (services: AppServices, principal: Principal): HarnessAsker => ({
  services,
  env: { db: services.db, key: sealingKey(services), now: services.now },
  actor: actorOf(principal),
});

function cuckCode(): ChatHarness {
  return {
    id: 'cuck-code',
    name: brand.app.name,
    description: `${brand.app.name}’s own agent: any model, Auto routing, billed to your API pools.`,
    signIn: [{ kind: 'none' }],
    install: null,
    accounts: [],
    availability: { state: 'available' },
    models: [],
    carries: ['conversation', 'memory', 'files', 'tools'],
  };
}

async function claudeCode(asker: HarnessAsker): Promise<ChatHarness> {
  const { services, env, actor } = asker;
  const install = await claudeCodeInstall(services);
  const now = env.now();
  const rows = modulesRun(services, ['accounts'])
    ? (await usableAccounts(env, actor)).filter(
        (row) => isOwnClaudeAccount(row, actor) && statusOf(row, now).kind !== 'revoked',
      )
    : [];
  const accounts = await Promise.all(
    rows.map(async (row): Promise<ChatHarnessAccount> => {
      const base = { id: row.id, label: row.label, vendor: row.vendor, detail: null } as const;
      if (row.kind !== 'claude-subscription') return { ...base, signIn: 'api-key', state: 'ready' };
      if (!install.installed) return { ...base, signIn: 'terminal', state: 'unknown' };
      const state = await claudeSignInState(env, actor, row.id, {
        binary: services.config.CLAUDE_CODE_BINARY,
        root: enginesRoot(services),
      }).catch(() => null);
      return {
        ...base,
        signIn: 'terminal',
        state:
          state?.state === 'signed-in' ? 'signed-in' : state?.state === 'not-signed-in' ? 'not-signed-in' : 'unknown',
      };
    }),
  );
  const availability: ChatHarnessAvailability = !install.installed
    ? {
        state: 'unavailable',
        reason: 'not-installed',
        detail: 'Claude Code isn’t installed on this machine (the `claude` command was not found).',
      }
    : accounts.length === 0
      ? {
          state: 'unavailable',
          reason: 'no-account',
          detail:
            'Claude Code needs a Claude account: add your subscription or an Anthropic key in Settings › Harnesses.',
        }
      : !accounts.some((account) => account.state !== 'not-signed-in')
        ? {
            state: 'unavailable',
            reason: 'not-signed-in',
            detail: 'None of your Claude accounts is signed in here: sign one in under Settings › Harnesses.',
          }
        : { state: 'available' };
  return {
    id: 'claude-code',
    name: 'Claude Code',
    description: 'The real Claude Code, on your Claude subscription or an Anthropic key.',
    signIn: [
      { kind: 'terminal', accountKind: 'claude-subscription', vendor: 'anthropic' },
      { kind: 'api-key', vendors: ['anthropic'] },
    ],
    install: { installed: install.installed, version: install.version },
    accounts,
    availability,
    models: CLAUDE_CODE_MODELS.map((model) => ({
      id: model.id,
      name: model.name,
      ...(model.note === undefined ? {} : { note: model.note }),
    })),
    carries: ['conversation', 'memory', 'files', 'tools', 'resume'],
  };
}

/** A harness this build has no server side for: listed, never offered. */
function notBuilt(id: RegisteredChatHarnessId): ChatHarness {
  return {
    id,
    ...NAMES[id],
    signIn: [],
    install: null,
    accounts: [],
    availability: {
      state: 'unavailable',
      reason: 'not-built',
      detail: `${NAMES[id].name} support is not in this build yet.`,
    },
    models: [],
    carries: [],
  };
}

/** One registered harness's entry, or `not-built` / `off` when it cannot be described here. */
export async function registeredEntry(
  asker: HarnessAsker,
  id: RegisteredChatHarnessId,
  signal: AbortSignal,
): Promise<ChatHarness> {
  const runtime = chatHarnessRuntime(id);
  if (runtime === null) return notBuilt(id);
  const base = {
    id,
    name: runtime.name,
    description: runtime.description,
    signIn: runtime.signIn,
    carries: runtime.carries,
  } as const;
  if (!modulesRun(asker.services, ['accounts', 'engines']))
    return {
      ...base,
      install: null,
      accounts: [],
      models: [],
      availability: { state: 'unavailable', reason: 'off', detail: 'The accounts or engines module is off here.' },
    };
  return { ...base, ...(await runtime.describe(asker, signal)) };
}

export async function listChatHarnesses(
  services: AppServices,
  principal: Principal,
  signal: AbortSignal,
): Promise<ChatHarnessList> {
  const asker = askerOf(services, principal);
  const harnesses = await Promise.all(
    CHAT_HARNESS_IDS.map((id): Promise<ChatHarness> => {
      if (id === 'cuck-code') return Promise.resolve(cuckCode());
      if (id === 'claude-code') return claudeCode(asker);
      return registeredEntry(asker, id, signal);
    }),
  );
  return { harnesses };
}
