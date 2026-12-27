/**
 * The AI accounts' keys as model-list sources for the live catalogue (../../core/llm/live-catalogue.ts): each saved
 * API-key account of Fireworks or Anthropic, pointed at its vendor's own API, asks that vendor which models it can use,
 * so an install with its keys in Settings › My AI accounts and none in its environment lists every serverless model,
 * not only the shipped ones (2026-12-03: the picker showed the 8 shipped Fireworks models).
 *
 * The catalogue is the process's, so every organisation's accounts ask; whether a person may USE a listed model is
 * still their own accounts' answer (models/service.ts › `catalogue`). An OpenAI-compatible account does not ask: its
 * list would mark the whole `openai-compatible` vendor as listed and hide the shipped modes of the person's own
 * llama.cpp servers, which share that vendor. Each key is opened from the vault for its request only, sent in the
 * request header and nowhere else (never logged, never answered).
 */
import { anthropicSource, openAiCompatibleSource, type VendorSource } from '../../core/llm/live-catalogue.ts';
import type { AppServices } from '../../core/module.ts';
import { sealingKey } from './context.ts';
import { accountsDb, statusOf, type AccountRow } from './repo.ts';
import { vaultOf } from './service.ts';
import { refOfAccount } from './vault.ts';

const trim = (url: string): string => url.replace(/\/+$/, '');

/** The vendor's own API base for an account of it, or null when the account is aimed elsewhere (a proxy, a stand-in). */
function officialBase(services: AppServices, row: AccountRow): string | null {
  const base =
    row.vendor === 'fireworks'
      ? services.config.FIREWORKS_BASE_URL
      : row.vendor === 'anthropic'
        ? services.config.ANTHROPIC_BASE_URL
        : null;
  if (base === null) return null;
  return row.base_url === null || trim(row.base_url) === trim(base) ? base : null;
}

/** Reads the saved accounts now and answers one source per account that may ask (see the module comment). */
export function accountModelSources(services: AppServices): () => Promise<readonly VendorSource[]> {
  return async () => {
    const db = accountsDb(services.db);
    const env = { db: services.db, key: sealingKey(services), now: services.now };
    const now = services.now();
    const rows = await db.selectFrom('ai_accounts').selectAll().where('kind', '=', 'api-key').execute();
    const sources: VendorSource[] = [];
    for (const row of rows) {
      const status = statusOf(row, now);
      if (status.kind === 'revoked' || (status.kind === 'limited' && status.reason === 'key-rejected')) continue;
      const base = officialBase(services, row);
      if (base === null) continue;
      const secret = await vaultOf(env, db, row.org_id).get(refOfAccount(row.id));
      const apiKey = secret?.reveal().trim() ?? '';
      if (apiKey === '') continue;
      const source =
        row.vendor === 'anthropic'
          ? anthropicSource(base, apiKey)
          : openAiCompatibleSource('fireworks', 'fireworks', base, apiKey);
      sources.push({ ...source, key: `account:${row.id}`, label: row.label });
    }
    return sources;
  };
}
