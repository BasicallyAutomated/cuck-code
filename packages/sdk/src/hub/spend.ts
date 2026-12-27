/**
 * A `spend` row's payload (ledger P.8): one priced model call of an organisation mapped to a hub business, as the
 * server's AI ledger wrote it. The server keeps it in the outbox in the ledger write's own transaction (dedupe key
 * `ledger:<ledger row id>`), and the hub's plugin turns it into one `host.aiLedger.report` (basis
 * `reported_equivalent`, idempotent per the outbox row's id).
 *
 * Versioned: `version` is bumped on any change a reader must know about, and `parseHubSpendPayload` refuses a version
 * it does not know instead of guessing. Self-contained like the rest of ./hub (imports nothing outside it).
 *
 * Attribution is never guessed: `subject` is the hub person the billed user signed in as, and a user who never signed
 * in through the hub is `attribution: 'unattributed'` with a null subject.
 */

export const HUB_SPEND_SCHEMA = 'cuckcode.spend';
export const HUB_SPEND_VERSION = 1;

/**
 * How the cost was arrived at. `price-table`: the vendor's reported usage times the server's published price.
 * `engine-reported`: an outside engine (Claude Code, OpenCode) reported the figure itself.
 */
export const HUB_SPEND_COST_BASES = ['price-table', 'engine-reported'] as const;
export type HubSpendCostBasis = (typeof HUB_SPEND_COST_BASES)[number];

export interface HubSpendCost {
  /** US dollars, never a guessed zero: a call with no known price is not reported as spend. */
  readonly usd: number;
  readonly basis: HubSpendCostBasis;
  /** False on a subscription (the figure is the equivalent cost, not billed); absent when the server cannot tell. */
  readonly billed?: boolean;
}

export interface HubSpendPayload {
  readonly schema: typeof HUB_SPEND_SCHEMA;
  readonly version: typeof HUB_SPEND_VERSION;
  /** The server's ledger row: one ledger row is one spend row, ever. */
  readonly ledgerRowId: string;
  /** The vendor key (`anthropic`, `openai`, `fireworks`, …); null when the server cannot name it. */
  readonly vendor: string | null;
  /** The server's model id (`anthropic/claude-sonnet-5-5`); null when an engine did not name one. */
  readonly model: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cost: HubSpendCost;
  /** The ledger feature the call is filed under (`agent`, `engine.claude-code`, …). */
  readonly feature: string | null;
  /** The app's project and session the call was for, when it was for one. */
  readonly projectId: string | null;
  readonly sessionId: string | null;
  readonly taskId: string | null;
  /** The hub person billed (their OpenID Connect subject); null when unattributed. */
  readonly subject: string | null;
  readonly attribution: 'hub' | 'unattributed';
  /** The hub's Launch Site job the project is linked to; absent when the project has no link. */
  readonly launchSiteJobId?: string;
}

export class HubSpendPayloadError extends Error {
  override readonly name = 'HubSpendPayloadError';
}

type Fields = Readonly<Record<string, unknown>>;

function fail(why: string): never {
  throw new HubSpendPayloadError(`spend payload: ${why}`);
}

function text(value: unknown, name: string, nullable: boolean): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== 'string' || value.length === 0 || value.length > 300) fail(`${name} must be a non-empty string`);
  return value;
}

function count(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(`${name} must be a whole number`);
  return value;
}

function costOf(value: unknown): HubSpendCost {
  if (typeof value !== 'object' || value === null) fail('cost must be an object');
  const cost = value as Fields;
  const usd = cost['usd'];
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) fail('cost.usd must be a number from 0');
  const basis = cost['basis'];
  if (!HUB_SPEND_COST_BASES.some((known) => known === basis)) fail('cost.basis is not a known basis');
  const billed = cost['billed'];
  if (billed !== undefined && typeof billed !== 'boolean') fail('cost.billed must be true or false');
  return { usd, basis: basis as HubSpendCostBasis, ...(billed === undefined ? {} : { billed }) };
}

/** Checks a delivered row's payload; throws `HubSpendPayloadError` naming the first problem. */
export function parseHubSpendPayload(value: unknown): HubSpendPayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail('must be an object');
  const row = value as Fields;
  if (row['schema'] !== HUB_SPEND_SCHEMA) fail(`schema must be ${HUB_SPEND_SCHEMA}`);
  if (row['version'] !== HUB_SPEND_VERSION) {
    fail(
      `version ${JSON.stringify(row['version'])} is not one this reader knows (it reads ${String(HUB_SPEND_VERSION)})`,
    );
  }
  const attribution = row['attribution'];
  if (attribution !== 'hub' && attribution !== 'unattributed') fail('attribution must be hub or unattributed');
  const subject = text(row['subject'], 'subject', true);
  if ((attribution === 'hub') !== (subject !== null)) fail('a subject is present exactly when attribution is hub');
  const job = row['launchSiteJobId'];
  return {
    schema: HUB_SPEND_SCHEMA,
    version: HUB_SPEND_VERSION,
    ledgerRowId: text(row['ledgerRowId'], 'ledgerRowId', false) ?? fail('ledgerRowId is missing'),
    vendor: text(row['vendor'], 'vendor', true),
    model: text(row['model'], 'model', true),
    inputTokens: count(row['inputTokens'], 'inputTokens'),
    outputTokens: count(row['outputTokens'], 'outputTokens'),
    cost: costOf(row['cost']),
    feature: text(row['feature'], 'feature', true),
    projectId: text(row['projectId'], 'projectId', true),
    sessionId: text(row['sessionId'], 'sessionId', true),
    taskId: text(row['taskId'], 'taskId', true),
    subject,
    attribution,
    ...(job === undefined ? {} : { launchSiteJobId: text(job, 'launchSiteJobId', false) ?? fail('launchSiteJobId') }),
  };
}
