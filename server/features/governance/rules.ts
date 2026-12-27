/**
 * The pure rules of governance (A4b.1, A4b.4): what a block covers, what the AI policy allows, and the words a
 * refusal is said in. No I/O: ./blocks.ts and ./policy.ts load the rows, every gate asks these.
 *
 * A block only ever narrows, and an organisation's apply to every project of it. A domain block covers the domain and
 * every name below it, for page reads AND the sandbox's egress proxy; it also covers a git remote or a registry on
 * that domain (a remote is a host like any other).
 */
import type {
  AiPolicy,
  GovernanceBlockKind,
  GovernanceBlockScope,
  ModelTier,
} from '../../../src/api/contract/index.ts';

export interface AppliedBlock {
  readonly kind: GovernanceBlockKind;
  readonly value: string;
  readonly scope: GovernanceBlockScope;
}

/** Where a piece of work wants to send something. */
export type BlockDestination =
  | { readonly kind: 'ai-vendor'; readonly vendor: string }
  | { readonly kind: 'web-search' }
  | { readonly kind: 'web-page'; readonly host: string }
  | { readonly kind: 'git-remote'; readonly host: string }
  | { readonly kind: 'package-registry'; readonly host: string }
  | { readonly kind: 'mcp-connector' }
  | { readonly kind: 'claude-code' };

const normal = (host: string): string => host.trim().toLowerCase().replace(/\.$/, '');

/** Whether `host` is `domain` or a name below it. */
export function hostMatches(domain: string, host: string): boolean {
  const d = normal(domain);
  const h = normal(host);
  return d !== '' && (h === d || h.endsWith(`.${d}`));
}

/** The block that keeps information from `destination`, or null. A project's block is reported before its org's. */
export function blockFor(blocks: readonly AppliedBlock[], destination: BlockDestination): AppliedBlock | null {
  const ordered = [...blocks.filter((b) => b.scope === 'project'), ...blocks.filter((b) => b.scope === 'org')];
  for (const block of ordered) {
    if (covers(block, destination)) return block;
  }
  return null;
}

function covers(block: AppliedBlock, destination: BlockDestination): boolean {
  switch (destination.kind) {
    case 'ai-vendor':
      return block.kind === 'ai-vendor' && block.value === destination.vendor;
    case 'web-search':
      return block.kind === 'web-search';
    case 'web-page':
      return block.kind === 'domain' && hostMatches(block.value, destination.host);
    case 'git-remote':
    case 'package-registry':
      if (block.kind === 'domain') return hostMatches(block.value, destination.host);
      return block.kind === destination.kind && (block.value === '' || hostMatches(block.value, destination.host));
    case 'mcp-connector':
    case 'claude-code':
      return block.kind === destination.kind;
  }
}

const WHAT: Readonly<Record<BlockDestination['kind'], (d: BlockDestination) => string>> = {
  'ai-vendor': (d) => (d.kind === 'ai-vendor' ? d.vendor : 'that AI vendor'),
  'web-search': () => 'Web search',
  'web-page': (d) => (d.kind === 'web-page' ? d.host : 'that page'),
  'git-remote': (d) => (d.kind === 'git-remote' ? `Pushing to ${d.host}` : 'That remote'),
  'package-registry': (d) => (d.kind === 'package-registry' ? d.host : 'That registry'),
  'mcp-connector': () => 'The MCP connector',
  'claude-code': () => 'The Claude Code engine',
};

/** The one sentence a refusal is said in (to the agent, on the trail, in a hop). */
export function blockWords(block: AppliedBlock, destination: BlockDestination): string {
  const where = block.scope === 'project' ? 'this project' : 'this organisation';
  return `${WHAT[destination.kind](destination)} is blocked for ${where}.`;
}

/** `blockFor`, said: the refusal sentence, or null when nothing blocks it. */
export function blockRefusal(blocks: readonly AppliedBlock[], destination: BlockDestination): string | null {
  const block = blockFor(blocks, destination);
  return block === null ? null : blockWords(block, destination);
}

/**
 * What the sandbox's egress proxy is told (runner/src/egress/policy.ts): every domain, remote and registry host block
 * as `host` + `*.host`, and whether the registries stay on (a block on every registry turns them off).
 */
export function proxyBlocks(blocks: readonly AppliedBlock[]): {
  readonly hosts: readonly string[];
  readonly registriesOff: boolean;
} {
  const hosts = new Set<string>();
  let registriesOff = false;
  for (const block of blocks) {
    if (block.kind === 'package-registry' && block.value === '') registriesOff = true;
    if (block.value === '') continue;
    if (block.kind === 'domain' || block.kind === 'git-remote' || block.kind === 'package-registry') {
      hosts.add(block.value);
      hosts.add(`*.${block.value}`);
    }
  }
  return { hosts: [...hosts], registriesOff };
}

// ── the AI policy ─────────────────────────────────────────────────────────────────────────────────────────────

export const OPEN_POLICY: AiPolicy = {
  allowedVendors: null,
  allowedModels: null,
  maxTier: null,
  monthlyUsdCeiling: null,
};

const TIER_RANK: Readonly<Record<ModelTier, number>> = { fast: 0, standard: 1, strong: 2, frontier: 3 };

/** Why the policy keeps work from `model`, or null when it may use it. */
export function policyRefusal(
  policy: AiPolicy,
  model: { readonly id: string; readonly vendor: string; readonly tier: ModelTier | null },
): string | null {
  if (policy.allowedVendors !== null && !(policy.allowedVendors as readonly string[]).includes(model.vendor))
    return `${model.vendor} is not allowed by this organisation's AI policy.`;
  if (policy.allowedModels !== null && !policy.allowedModels.includes(model.id))
    return `${model.id} is not allowed by this organisation's AI policy.`;
  if (policy.maxTier !== null && model.tier !== null && TIER_RANK[model.tier] > TIER_RANK[policy.maxTier])
    return `${model.id} is above the ${policy.maxTier} tier this organisation's AI policy allows.`;
  return null;
}

/** Why the policy refuses every call now (its monthly ceiling reached), or null. */
export function ceilingRefusal(policy: AiPolicy, monthSpendUsd: number): string | null {
  if (policy.monthlyUsdCeiling === null || monthSpendUsd < policy.monthlyUsdCeiling) return null;
  return `This organisation's AI spend this month ($${monthSpendUsd.toFixed(2)}) has reached its ceiling of $${policy.monthlyUsdCeiling.toFixed(2)}.`;
}
