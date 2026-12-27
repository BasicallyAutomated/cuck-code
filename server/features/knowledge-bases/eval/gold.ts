/**
 * The eval's gold set (A5.40; DESIGN § 12.4): questions in a person's words, each with the files (and symbols) that
 * answer it at a PINNED commit, and the system scope a person would name. `./verify-gold.ts` re-checks every item
 * against the commit before a run and refuses a stale one.
 */
import { readFileSync } from 'node:fs';

export interface GoldTarget {
  readonly path: string;
  /** A word that must appear in the file (a function, a class, a constant). */
  readonly symbol?: string;
}

export interface GoldItem {
  readonly id: string;
  readonly question: string;
  /** The same question without the identifiers, so words alone cannot carry it (DESIGN § 12.4). */
  readonly paraphrase?: string;
  /** Every listed file counts (a multi-relevant item). */
  readonly gold: readonly GoldTarget[];
  readonly scope: { readonly systems: readonly string[]; readonly match: 'any' | 'all' };
  /** A file that must NOT outrank the gold under the item's scope. */
  readonly hardNegative?: GoldTarget & { readonly note: string };
  /** `doc-statement`: generated from a CLAUDE.md sentence (./verify-gold.ts `--write-doc-items`). */
  readonly kind?: 'doc-statement';
}

export interface GoldSet {
  readonly repo: string;
  readonly commit: string;
  readonly items: readonly GoldItem[];
}

export const GOLD_FILES: Readonly<Record<string, URL>> = {
  autohub: new URL('./gold/autohub.json', import.meta.url),
  sampleshop: new URL('./gold/sampleshop.json', import.meta.url),
};

export function loadGold(name: string): GoldSet {
  const file = GOLD_FILES[name];
  if (file === undefined) throw new Error(`no gold set named ${name}`);
  return JSON.parse(readFileSync(file, 'utf8')) as GoldSet;
}

/** The question as asked in a run: the original, or its identifier-free paraphrase. */
export type QuestionForm = 'original' | 'paraphrase';

export interface AskedQuestion {
  readonly item: GoldItem;
  readonly form: QuestionForm;
  readonly text: string;
}

/** Every question of a set, each original and, where it has one, its paraphrase. */
export function questionsOf(set: GoldSet): AskedQuestion[] {
  return set.items.flatMap((item): AskedQuestion[] => [
    { item, form: 'original', text: item.question },
    ...(item.paraphrase === undefined ? [] : [{ item, form: 'paraphrase' as const, text: item.paraphrase }]),
  ]);
}
