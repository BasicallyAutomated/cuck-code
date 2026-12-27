/**
 * The import form's blocks (A2d.3): what the person chose in ./BlocksStep.tsx, and the list of blocks it becomes —
 * the project blocks' own kinds and grammar (`isGovernanceBlockValue`), so the server's check agrees with the form's.
 * One choice for every project of the import; each project keeps it as its own blocks.
 */
import {
  AI_VENDOR_IDS,
  isGovernanceBlockValue,
  MAX_GOVERNANCE_BLOCKS,
  type AiVendorId,
  type GovernanceBlockInput,
} from '../../../../api/contract/index.ts';
import type { CopyText, t as translate } from '../../../../copy/index.ts';

export interface BlocksDraft {
  readonly vendors: readonly AiVendorId[];
  readonly webSearch: boolean;
  /** Domains as typed: separated by spaces or commas. */
  readonly domains: string;
  readonly everyRegistry: boolean;
  /** Registry hosts as typed (ignored while `everyRegistry`). */
  readonly registries: string;
}

export const emptyBlocks: BlocksDraft = {
  vendors: [],
  webSearch: false,
  domains: '',
  everyRegistry: false,
  registries: '',
};

const words = (typed: string): string[] =>
  typed
    .split(/[\s,]+/)
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word !== '');

export interface BlocksOutcome {
  readonly blocks: readonly GovernanceBlockInput[];
  /** The first typed domain that is not one, or null. */
  readonly badDomain: string | null;
  /** The first typed registry host that is not one, or null. */
  readonly badRegistry: string | null;
  readonly tooMany: boolean;
}

/** The blocks a draft chooses, each once, and what in it cannot be sent. */
export function blocksOf(draft: BlocksDraft): BlocksOutcome {
  const blocks: GovernanceBlockInput[] = [];
  const seen = new Set<string>();
  const add = (block: GovernanceBlockInput) => {
    const key = `${block.kind}:${block.value}`;
    if (seen.has(key)) return;
    seen.add(key);
    blocks.push(block);
  };
  for (const vendor of AI_VENDOR_IDS) if (draft.vendors.includes(vendor)) add({ kind: 'ai-vendor', value: vendor });
  if (draft.webSearch) add({ kind: 'web-search', value: '' });
  const domains = words(draft.domains);
  for (const domain of domains) if (isGovernanceBlockValue('domain', domain)) add({ kind: 'domain', value: domain });
  const registries = draft.everyRegistry ? [''] : words(draft.registries);
  for (const host of registries) {
    if (isGovernanceBlockValue('package-registry', host)) add({ kind: 'package-registry', value: host });
  }
  return {
    blocks,
    badDomain: domains.find((domain) => !isGovernanceBlockValue('domain', domain)) ?? null,
    badRegistry: registries.find((host) => !isGovernanceBlockValue('package-registry', host)) ?? null,
    tooMany: blocks.length > MAX_GOVERNANCE_BLOCKS,
  };
}

/** Whether the draft can be sent. */
export const blocksReady = (outcome: BlocksOutcome): boolean =>
  outcome.badDomain === null && outcome.badRegistry === null && !outcome.tooMany;

/** A block in a few words ("AI vendor: Anthropic", "Package registry: every registry"). */
export function blockName(t: typeof translate, block: GovernanceBlockInput): CopyText {
  const kind = t(`code.dataTrail.kinds.${block.kind}`);
  const vendor = AI_VENDOR_IDS.find((id) => id === block.value);
  if (block.kind === 'ai-vendor' && vendor !== undefined) {
    return t('code.dataTrail.blockLabel', { kind, value: t(`code.dataTrail.vendors.${vendor}`) });
  }
  if (block.value !== '') return t('code.dataTrail.blockLabel', { kind, value: block.value });
  if (block.kind === 'package-registry') {
    return t('code.dataTrail.blockLabel', { kind, value: t('code.dataTrail.everyRegistry') });
  }
  if (block.kind === 'git-remote')
    return t('code.dataTrail.blockLabel', { kind, value: t('code.dataTrail.everyRemote') });
  return kind;
}
