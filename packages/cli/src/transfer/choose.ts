/**
 * Choosing what goes (D11; src/api/contract/claude-transfer.ts › "Choosing what goes"): the export's one place that
 * decides whether an item is packed. `--exclude <glob>` (repeatable) matches an item's full id (a memory file's or
 * plan's name, a transcript's session id, a workflow run's id, `ledger`, `inherited-<depth>`) or its short id
 * (`claudeTransferShortId`); `--no-plans` / `--no-ledger` turn a part off. Every item left out is recorded once, with
 * why, so the summary and the manifest's `excluded` can say so.
 */
import {
  claudeTransferShortId,
  type ClaudeTransferExclusion,
  type ClaudeTransferExclusionReason,
  type ClaudeTransferItemKind,
} from '../../../../src/api/contract/index.ts';

/** A glob as a whole-string pattern: `*` any run of characters, `?` one character, everything else literal. */
export function globPattern(glob: string): RegExp {
  let source = '';
  for (const char of glob) {
    if (char === '*') source += '.*';
    else if (char === '?') source += '.';
    else source += char.replace(/[.+^${}()|[\]\\/]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

export interface ChooserOptions {
  readonly exclude?: readonly string[];
  readonly plans?: boolean;
  readonly ledger?: boolean;
}

export class ItemChooser {
  readonly patterns: readonly { readonly glob: string; readonly pattern: RegExp }[];
  readonly plans: boolean;
  readonly ledger: boolean;
  readonly #excluded = new Map<string, ClaudeTransferExclusion>();

  constructor(options: ChooserOptions = {}) {
    this.patterns = (options.exclude ?? []).map((glob) => ({ glob, pattern: globPattern(glob) }));
    this.plans = options.plans ?? true;
    this.ledger = options.ledger ?? true;
  }

  /** The `--exclude` pattern that matches the item (its id or short id), or null. */
  matching(kind: ClaudeTransferItemKind, id: string): string | null {
    const short = claudeTransferShortId(kind, id);
    return this.patterns.find(({ pattern }) => pattern.test(id) || pattern.test(short))?.glob ?? null;
  }

  /** Whether the item goes; one that does not is recorded (by pattern, or its part being off). */
  keeps(kind: ClaudeTransferItemKind, id: string, sourceSlug: string | null = null): boolean {
    if ((kind === 'plan' && !this.plans) || (kind === 'ledger' && !this.ledger)) {
      this.leaveOut(kind, id, 'part_off', null, sourceSlug);
      return false;
    }
    const pattern = this.matching(kind, id);
    if (pattern === null) return true;
    this.leaveOut(kind, id, 'pattern', pattern, sourceSlug);
    return false;
  }

  leaveOut(
    kind: ClaudeTransferItemKind,
    id: string,
    reason: ClaudeTransferExclusionReason,
    pattern: string | null,
    sourceSlug: string | null,
  ): void {
    const key = `${kind}\u0000${id}\u0000${sourceSlug ?? ''}`;
    if (!this.#excluded.has(key)) this.#excluded.set(key, { kind, id, reason, pattern, sourceSlug });
  }

  excluded(): readonly ClaudeTransferExclusion[] {
    return [...this.#excluded.values()];
  }
}
