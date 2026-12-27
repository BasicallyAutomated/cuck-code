/**
 * The server's memory extractor (A1b.4, A4b.2): the small model that extracts and consolidates, called through the
 * billed model port (../../accounts/billing.ts › `billedStream`) as the source's person, so it is paid by their
 * organisation's pools (the project's first, when the source is a session), walks the `extractor` role's chain (or
 * the `memory` feature's own), and lands on the ledger under the feature `memory`.
 *
 * Every call goes through governance's `trailedExtractor` (../../governance/gates.ts), which asks the vendor's blocks
 * (the organisation's and the project's) and the AI policy first, writes a `blocked` trail row and sends NOTHING when
 * they refuse, and otherwise writes a `sent` (or `failed`) row under the surface `memory`. The vendor it names is the
 * one the call is kept to: the first entry of the chain that is allowed and has an account the person may use (else
 * the first refused one, so the refusal is said; else the chain's first, so the park is said).
 */
import { vendorOfModel } from '@cuckcode/model-routing';
import type { ExtractorModel } from '@cuckcode/memory';
import type { LedgerContext } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import type { AppServices } from '../../../core/module.ts';
import { billedStream, type BillingDeps } from '../../accounts/billing.ts';
import { sealingKey } from '../../accounts/context.ts';
import { usableAccounts, type Actor } from '../../accounts/service.ts';
import { trailedExtractor } from '../../governance/gates.ts';
import { modelRefusalFor } from '../../governance/model-gate.ts';
import { chainInForce, chainsInForce } from '../../models/defaults.ts';
import { readAs } from './read-as.ts';

/** The ledger feature memory's calls are filed under (and the feature key a chain of its own would carry). */
export const MEMORY_FEATURE_KEY = 'memory';

/** Enough for a JSON array of short notes, or one consolidation decision. */
const MAX_OUTPUT_TOKENS = 2_000;

export interface ExtractorWork {
  /** The project a session works in (its pools and blocks apply), or null. */
  readonly projectId: string | null;
  /** The session the source is, or null (its ledger rows roll up to it). */
  readonly sessionId: string | null;
}

export interface ServerExtractorOptions {
  /** The vendor adapter (a test's stand-in vendor); default: the real one per account. */
  readonly providerFor?: BillingDeps['providerFor'];
}

/** The vendor the call is kept to (see the file header). */
async function pickVendor(
  db: Kysely<CoreTables>,
  actor: Actor,
  key: Buffer,
  now: () => Date,
  projectId: string | null,
): Promise<string> {
  const inForce = await chainsInForce(db, { db, key, now }, actor);
  const chain = chainInForce(inForce, 'extractor', MEMORY_FEATURE_KEY);
  const models = (chain?.entries ?? []).map((entry) => entry.modelId);
  const refusal = await modelRefusalFor(db, { orgId: actor.orgId, projectId });
  const vendors = new Set((await usableAccounts({ db, key, now }, actor)).map((row) => row.vendor as string));
  const refusedFor = (id: string): string | null => (refusal === null ? null : refusal(id));
  const allowed = models.find((id) => refusedFor(id) === null && vendors.has(vendorOfModel(id)));
  const refused = models.find((id) => refusedFor(id) !== null);
  return vendorOfModel(allowed ?? refused ?? models[0] ?? 'none');
}

/** One billed call, inside the person's tenant transaction, kept to `vendor`; answers the text. */
async function billedCall(
  services: AppServices,
  actor: Actor,
  work: ExtractorWork,
  vendor: string,
  options: ServerExtractorOptions,
  request: { readonly system: string; readonly prompt: string },
  signal: AbortSignal | undefined,
): Promise<string> {
  const context: LedgerContext | null =
    work.projectId !== null && work.sessionId !== null
      ? { kind: 'session', projectId: work.projectId, sessionId: work.sessionId }
      : null;
  return readAs(services, { userId: actor.userId, orgId: actor.orgId }, async (db) => {
    const refusal = await modelRefusalFor(db, { orgId: actor.orgId, projectId: work.projectId });
    let text = '';
    for await (const event of billedStream(
      {
        env: { db, key: sealingKey(services), now: services.now },
        actor,
        ...(options.providerFor === undefined ? {} : { providerFor: options.providerFor }),
      },
      {
        role: 'extractor',
        featureKey: MEMORY_FEATURE_KEY,
        projectId: work.projectId,
        system: request.system,
        messages: [{ role: 'user', content: [{ type: 'text', text: request.prompt }] }],
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        context,
        blocked: (modelId) =>
          vendorOfModel(modelId) !== vendor
            ? `memory extraction is kept to ${vendor}, the vendor its trail row names`
            : (refusal?.(modelId) ?? null),
        signal: signal ?? new AbortController().signal,
      },
    )) {
      if (event.type === 'text') text += event.text;
    }
    return text;
  });
}

/**
 * The extractor of one job, as `actor` (the source's person, in its organisation): every `complete` picks its vendor,
 * then runs through the trail wrapper.
 */
export function serverExtractor(
  services: AppServices,
  actor: Actor,
  /** Read at each call: a job learns the session's project only once its loader has read the session. */
  workOf: () => ExtractorWork,
  options: ServerExtractorOptions = {},
): ExtractorModel {
  return {
    async complete(request, signal) {
      const work = workOf();
      const key = sealingKey(services);
      const vendor = await readAs(services, { userId: actor.userId, orgId: actor.orgId }, (db) =>
        pickVendor(db, actor, key, services.now, work.projectId),
      );
      const inner: ExtractorModel = {
        complete: (req, sig) => billedCall(services, actor, work, vendor, options, req, sig),
      };
      return trailedExtractor(
        inner,
        services.db,
        { orgId: actor.orgId, userId: actor.userId },
        vendor,
        services.now,
        work,
      ).complete(request, signal);
    },
  };
}
