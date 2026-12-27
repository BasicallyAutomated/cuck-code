/**
 * The server's side of an engine run's account (A4e.5): which account a run is for, and its sign-in.
 *
 *  - Claude Code runs as the project's assigned Claude account for this person, and ONLY that one
 *    (`claudeAccountFor`): an unassigned project is refused, never given another account or an API key.
 *  - OpenCode runs on the API-key account the project's pool bills right now ("Billed to"), never a subscription.
 *  - Codex runs as the account the caller picked for it (a ChatGPT plan of the person's own, or an OpenAI key it may
 *    use: ../accounts/codex.ts), else the OpenAI key the project's pool bills; anything else is refused.
 *  - A subscription's sign-in is its own folders under the engines root (owner-only, one per account); a key is
 *    opened from the vault for that run only.
 */
import { resolve } from 'node:path';
import type { ExternalEngineKind } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { ClaudeAccountRefused, claudeAssignmentFor } from '../accounts/claude.ts';
import { accountsDb, statusOf } from '../accounts/repo.ts';
import { billedTo, loadRules, usableBy, vaultOf, type AccountsEnv, type Actor } from '../accounts/service.ts';
import { refOfAccount } from '../accounts/vault.ts';
import { Secret } from '../../core/secrets/index.ts';
import { envAccountRowsFor } from '../accounts/env-accounts.ts';
import { CodexAccountRefused, codexAccountFor } from '../accounts/codex.ts';
import {
  EngineRefused,
  ensureAccountFolders,
  KEYLESS_VENDORS,
  type EngineKeyVendor,
  type EngineSignIn,
  type EngineSignInPort,
} from './sign-in.ts';

/** Where subscription folders live: beside the projects root, never inside a project. */
export const enginesRoot = (services: Pick<AppServices, 'config'>): string =>
  resolve(services.config.PROJECTS_ROOT, '..', 'engine-accounts');

const KEY_VENDORS = {
  'claude-code': ['anthropic'],
  // OpenCode on any OpenAI-shaped server too: the person's own (a local Qwen) needs no key (`KEYLESS_VENDORS`).
  opencode: ['anthropic', 'openai-compatible', 'fireworks', 'local', 'ollama'],
  // Codex on an OpenAI key (a ChatGPT plan is its own kind, signed in through Codex).
  codex: ['openai-compatible'],
} as const satisfies Readonly<Record<ExternalEngineKind, readonly EngineKeyVendor[]>>;

/** The key vendors OpenCode runs on (Settings › Harnesses lists the person's accounts of these). */
export const OPENCODE_KEY_VENDORS: readonly EngineKeyVendor[] = KEY_VENDORS.opencode;

/** The account a run of `engine` in `projectId` is for. Throws `EngineRefused('no-account')`: no fallback. */
export async function engineAccountFor(
  env: AccountsEnv,
  actor: Actor,
  engine: ExternalEngineKind,
  projectId: string,
): Promise<{ readonly accountId: string; readonly billed: boolean }> {
  if (engine === 'claude-code') {
    try {
      // A subscription is a flat price ("equivalent cost, not billed"); the person's own key is billed.
      const assignment = await claudeAssignmentFor(env, actor, projectId);
      return { accountId: assignment.accountId, billed: assignment.kind === 'api-key' };
    } catch (error) {
      if (error instanceof ClaudeAccountRefused) throw new EngineRefused('no-account');
      throw error;
    }
  }
  if (engine === 'codex') {
    try {
      const account = await codexAccountFor(env, actor, projectId);
      return { accountId: account.id, billed: account.kind === 'api-key' };
    } catch (error) {
      if (error instanceof CodexAccountRefused) throw new EngineRefused('no-account');
      throw error;
    }
  }
  // OpenCode on a key is an API call: a subscription at the pool's head is passed over, never handed its empty key.
  const billing = await billedTo(env, actor, { projectId }, { apiCallsOnly: true });
  if (billing.state !== 'billing' || billing.account === null) throw new EngineRefused('no-account');
  return { accountId: billing.account.id, billed: true };
}

/** The sign-in port for one actor's runs, resolving through their row-level-security view of the accounts. */
export function accountSignIns(env: AccountsEnv, actor: Actor, root: string): EngineSignInPort {
  return {
    async signIn(accountId: string, engine: ExternalEngineKind): Promise<EngineSignIn> {
      const db = accountsDb(env.db);
      // A saved account, or one of the environment's keys (held in memory, the person's own: ../accounts/env-accounts.ts).
      const row =
        (await db.selectFrom('ai_accounts').selectAll().where('id', '=', accountId).executeTakeFirst()) ??
        envAccountRowsFor(env.key).find((entry) => entry.id === accountId && entry.owner_user_id === actor.userId);
      if (row === undefined || statusOf(row, env.now()).kind === 'revoked') throw new EngineRefused('no-account');
      if (row.kind === 'claude-subscription') {
        // Only the unmodified `claude` binary may use a subscription, and only its own person's (A0.7).
        if (engine !== 'claude-code') throw new EngineRefused('wrong-kind');
        if (row.scope !== 'person' || row.owner_user_id !== actor.userId) throw new EngineRefused('no-account');
        const folders = await ensureAccountFolders(root, actor.orgId, row.id);
        return { kind: 'claude-config', accountId: row.id, configDir: folders.config, homeDir: folders.home };
      }
      if (row.kind === 'chatgpt-subscription') {
        // A ChatGPT plan is the unmodified `codex` binary's alone, signed in in its own CODEX_HOME by its own person.
        if (engine !== 'codex') throw new EngineRefused('wrong-kind');
        if (row.scope !== 'person' || row.owner_user_id !== actor.userId) throw new EngineRefused('no-account');
        const folders = await ensureAccountFolders(root, actor.orgId, row.id);
        return { kind: 'codex-home', accountId: row.id, codexHome: folders.config, homeDir: folders.home };
      }
      const vendors: readonly string[] = KEY_VENDORS[engine];
      if (!vendors.includes(row.vendor)) throw new EngineRefused('wrong-kind');
      if (row.scope === 'organization' && !actor.manager) {
        const rules = await loadRules(db, [row.id]);
        if (!usableBy(rules.get(row.id) ?? [], actor)) throw new EngineRefused('no-account');
      }
      const vendor = row.vendor as EngineKeyVendor;
      const stored = await vaultOf(env, db, actor.orgId).get(refOfAccount(row.id));
      // The person's own model server may take no key: it signs in with none (its base URL is what names it).
      const secret = stored ?? (KEYLESS_VENDORS.has(vendor) ? new Secret('') : null);
      if (secret === null) throw new EngineRefused('not-signed-in');
      // Claude Code on a key gets the account's own folders too: never the host's `~/.claude` (A4e.5).
      if (engine === 'claude-code') {
        const claudeFolders = await ensureAccountFolders(root, actor.orgId, row.id);
        return { kind: 'api-key', accountId: row.id, vendor, secret, claudeFolders };
      }
      // Codex on a key too: its own CODEX_HOME (its sessions live there), never the host's ~/.codex.
      if (engine === 'codex') {
        const folders = await ensureAccountFolders(root, actor.orgId, row.id);
        return {
          kind: 'api-key',
          accountId: row.id,
          vendor,
          secret,
          codexFolders: { codexHome: folders.config, home: folders.home },
          baseUrl: row.base_url,
        };
      }
      return { kind: 'api-key', accountId: row.id, vendor, secret, baseUrl: row.base_url };
    },
  };
}
