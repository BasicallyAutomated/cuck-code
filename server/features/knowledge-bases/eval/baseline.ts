/**
 * TODAY's knowledge search, frozen for the eval's B0 and B1 rows (A5.40; DESIGN § 12.2). Lane A replaces these in
 * the app (`rankPassages` becomes a wrapper, the 2,000-file cap goes), so the eval keeps its own VERBATIM copies:
 * `passagesOf`, `rankPassages`, `isTextDocument` and `textOf` from ../indexing.ts at 135dc5bd, and the transfer's
 * file selection (`knowledgeFiles`, ../../claude-transfer/knowledge.ts) applied to a tree read at a commit.
 * `./baseline.test.ts` proves the copies rank exactly as the originals did.
 *
 *   B0  today: docs first, then source, text files of at most 256 KB, the first 2,000
 *   B1  today's algorithm with no file cap (how much the cap alone costs)
 */
import { bm25, cosine, tokenize } from '@cuckcode/memory';
import { blobsOf, type TreeFile } from './git-tree.ts';

// ── verbatim from ../indexing.ts (135dc5bd) ────────────────────────────────────────────────────────────────────────

export const PASSAGE_WORDS = 220;
const OVERLAP_WORDS = 40;
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const REPLY_PASSAGES = 4;

const TEXT_EXTENSIONS = new Set(
  (
    'txt md markdown mdx csv tsv json jsonl yaml yml toml xml html htm rst org log ini cfg conf ' +
    'ts tsx js jsx mjs cjs py rb go rs java kt swift c h cc cpp hpp cs php sh bash zsh sql css scss vue svelte'
  ).split(' '),
);

export function isTextDocument(mimeType: string, name: string): boolean {
  if (mimeType.startsWith('text/')) return true;
  if (/^application\/(json|x-ndjson|xml|x-yaml|yaml|toml|javascript|typescript|x-sh|sql|csv)\b/.test(mimeType)) {
    return true;
  }
  const dot = name.lastIndexOf('.');
  return dot >= 0 && TEXT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

export function textOf(bytes: Uint8Array): string | null {
  const head = bytes.subarray(0, Math.min(bytes.length, MAX_TEXT_BYTES));
  if (head.includes(0)) return null;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(head);
  const bad = (text.match(/�/g) ?? []).length;
  return bad > Math.max(8, text.length / 100) ? null : text;
}

export function passagesOf(text: string): string[] {
  const words = text.split(/\s+/).filter((word) => word !== '');
  const passages: string[] = [];
  for (let start = 0; start < words.length; start += PASSAGE_WORDS - OVERLAP_WORDS) {
    const passage = words.slice(start, start + PASSAGE_WORDS).join(' ');
    if (passage !== '') passages.push(passage);
    if (start + PASSAGE_WORDS >= words.length) break;
  }
  return passages;
}

export interface Passage {
  readonly id: string;
  readonly documentName: string;
  readonly text: string;
  readonly embedding: readonly number[] | null;
}

export function rankPassages(
  query: string,
  passages: readonly Passage[],
  queryVector: readonly number[] | null,
  limit = REPLY_PASSAGES,
): Passage[] {
  const words = bm25(
    tokenize(query),
    passages.map((passage) => ({ id: passage.id, tokens: tokenize(passage.text) })),
  );
  const meaning = new Map<string, number>();
  if (queryVector !== null) {
    for (const passage of passages) {
      if (passage.embedding?.length !== queryVector.length) continue;
      const score = cosine(queryVector, passage.embedding);
      if (score > 0.25) meaning.set(passage.id, score);
    }
  }
  const top = (scores: Map<string, number>) => Math.max(0, ...scores.values()) || 1;
  const wordsTop = top(words);
  const meaningTop = top(meaning);
  return passages
    .map((passage) => ({
      passage,
      score: (words.get(passage.id) ?? 0) / wordsTop + (meaning.get(passage.id) ?? 0) / meaningTop,
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((row) => row.passage);
}

// ── verbatim selection from ../../claude-transfer/knowledge.ts (135dc5bd), over a tree at a commit ─────────────────

export const TODAY_LIMITS = { maxFiles: 2_000, maxFileBytes: 256 * 1024 } as const;
const DOCS = /\.(md|mdx|markdown|rst|txt|org)$/i;
const SKIP = /(^|\/)(\.git\/|pnpm-lock\.yaml$|package-lock\.json$|yarn\.lock$|Cargo\.lock$)/;

/**
 * The files today's transfer indexes: docs first, then source, each at most `maxFileBytes`, at most `maxFiles`. The
 * app data folder (`.cuckcode/`) is skipped except its plans, as there. The order within docs and within source is
 * git's path order here (the live walk's order is the import's directory walk; both are deterministic).
 */
export function todayFiles(
  tree: readonly TreeFile[],
  limits: { readonly maxFiles: number; readonly maxFileBytes: number },
  dataFolder = '.cuckcode',
): TreeFile[] {
  const own = (name: string): boolean =>
    name.startsWith(`${dataFolder}/`) && !name.startsWith(`${dataFolder}/knowledge/claude/plans/`);
  const wanted = tree
    .filter((file) => file.mode !== '160000')
    .filter((file) => !SKIP.test(file.path) && !own(file.path))
    .filter((file) => file.bytes > 0 && file.bytes <= limits.maxFileBytes)
    .filter((file) => isTextDocument('', file.path));
  return [...wanted.filter((f) => DOCS.test(f.path)), ...wanted.filter((f) => !DOCS.test(f.path))].slice(
    0,
    limits.maxFiles,
  );
}

export interface BaselineCorpus {
  readonly files: number;
  readonly filesSkippedByCap: number;
  readonly passages: readonly Passage[];
}

/** Today's passages of a repository at a commit (no vectors: the eval says whether a run had them). */
export async function baselineCorpus(
  repo: string,
  tree: readonly TreeFile[],
  limits: { readonly maxFiles: number; readonly maxFileBytes: number },
): Promise<BaselineCorpus> {
  const all = todayFiles(tree, { maxFiles: Number.MAX_SAFE_INTEGER, maxFileBytes: limits.maxFileBytes });
  const files = all.slice(0, limits.maxFiles);
  const blobs = await blobsOf(
    repo,
    files.map((file) => file.blobSha),
  );
  const passages: Passage[] = [];
  files.forEach((file, i) => {
    const bytes = blobs[i];
    const text = bytes === undefined || bytes === null ? null : textOf(bytes);
    if (text === null) return;
    passagesOf(text).forEach((passage, position) => {
      passages.push({
        id: `${file.path}#${String(position)}`,
        documentName: file.path,
        text: passage,
        embedding: null,
      });
    });
  });
  return { files: files.length, filesSkippedByCap: all.length - files.length, passages };
}
