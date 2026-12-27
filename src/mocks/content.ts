/**
 * Mock text and markdown builders shared by the stub-data files. Pure functions of an Rng: the same
 * draws always yield the same text. The output is deliberately varied — short and long paragraphs,
 * nested and task lists, aligned tables, fenced code in many languages, links, footnotes, quotes,
 * headings and Greek / Cyrillic / Vietnamese text (font coverage) — because the chat timeline must be
 * exercised against realistic row heights and markdown, not lorem ipsum.
 *
 * Text may contain `{appName}`; the backend resolves it from the brand (./placeholders.ts).
 */
import type { Rng } from './random.ts';

// ── vocabulary ────────────────────────────────────────────────────────────────────────────────────

const NOUNS = [
  'cache',
  'request',
  'response',
  'query',
  'index',
  'worker',
  'thread',
  'component',
  'layout',
  'schema',
  'migration',
  'deployment',
  'pipeline',
  'session',
  'token',
  'buffer',
  'stream',
  'parser',
  'renderer',
  'scheduler',
  'queue',
  'snapshot',
  'release',
  'branch',
  'endpoint',
  'payload',
  'cursor',
  'viewport',
  'timeline',
  'dashboard',
  'report',
  'benchmark',
  'fixture',
  'test suite',
  'config file',
  'build step',
  'dependency',
  'manifest',
  'event loop',
  'state machine',
] as const;

/** [base form, third person] — e.g. 'let the cache {verbBase}' vs 'the cache {verb}'. */
const VERBS = [
  ['read', 'reads'],
  ['write', 'writes'],
  ['validate', 'validates'],
  ['cache', 'caches'],
  ['render', 'renders'],
  ['schedule', 'schedules'],
  ['batch', 'batches'],
  ['retry', 'retries'],
  ['measure', 'measures'],
  ['serialize', 'serializes'],
  ['invalidate', 'invalidates'],
  ['stream', 'streams'],
  ['compress', 'compresses'],
  ['index', 'indexes'],
  ['normalize', 'normalizes'],
  ['debounce', 'debounces'],
  ['prefetch', 'prefetches'],
  ['paginate', 'paginates'],
  ['log', 'logs'],
  ['replay', 'replays'],
] as const;

const ADJECTIVES = [
  'stable',
  'incremental',
  'lazy',
  'deterministic',
  'idempotent',
  'cold',
  'warm',
  'stale',
  'virtualized',
  'sorted',
  'bounded',
  'shared',
  'immutable',
  'asynchronous',
  'nested',
  'partial',
  'typed',
  'cached',
  'accessible',
  'responsive',
] as const;

const ADVERBS = [
  'quickly',
  'carefully',
  'eventually',
  'lazily',
  'only once',
  'in the background',
  'on demand',
  'off the main thread',
  'without blocking',
  'in small batches',
] as const;

const TOPICS = [
  'pagination',
  'accessibility',
  'caching',
  'error handling',
  'streaming responses',
  'keyboard navigation',
  'dark mode',
  'database indexes',
  'release notes',
  'unit tests',
  'deployment checklists',
  'performance budgets',
  'CSS layout',
  'time zones',
  'retry policies',
  'feature flags',
  'onboarding',
  'search ranking',
  'data export',
  'rate limits',
] as const;

const SENTENCE_TEMPLATES = [
  'The {noun} {verb} the {adj} {noun2} {adverb}.',
  'A {adj} {noun} keeps the {noun2} predictable.',
  'If the {noun} is {adj}, the {noun2} {verb} it {adverb}.',
  'Most of the time the {noun} only {verb} what changed.',
  'You can keep the {noun} {adj} by moving the {noun2} behind a single owner.',
  'This is why the {noun} {verb} the {noun2} before the next step runs.',
  'In practice, a {adj} {noun} is easier to test than a clever one.',
  'Measure the {noun} first; then decide whether the {noun2} needs to change.',
  'The trade-off is that the {noun} {verb} more often, but each pass is cheaper.',
  'Nothing here depends on the {noun} being {adj}.',
  'When the {noun2} grows, the {noun} still {verb} in constant time.',
  'Keep an eye on how the {noun} behaves under load.',
  'One option is to let the {noun} {verbBase} the {noun2} {adverb}.',
  'That way the {noun2} never sees a {adj} {noun}.',
  'Treat the {noun} as the source of truth and derive everything else from it.',
  'It helps to write down which {noun} owns the {noun2}.',
  'With {appName}, the {noun} {verb} the {noun2} {adverb}.',
  'Edge cases usually show up when the {noun} is {adj} and the {noun2} is not.',
  'Does the {noun} need to be {adj}, or is a {adj2} {noun2} enough?',
  'Start small: one {noun}, one {noun2}, and a test that proves they agree.',
] as const;

const QUESTION_TEMPLATES = [
  'How should I structure the {noun} so the {noun2} stays {adj}?',
  'Why does the {noun} {verbBase} the {noun2} twice?',
  'Can you explain {topic} with a short example?',
  'What is a good way to test {topic}?',
  'Is it worth making the {noun} {adj}?',
  'Could you compare two approaches to {topic}?',
  'What changes if the {noun2} becomes {adj}?',
  'Summarize the trade-offs of {topic} in a table, please.',
  'Show me a {lang} snippet that {verb} a {noun}.',
  'Does {appName} handle {topic} differently from other tools?',
] as const;

/** Real sentences in non-Latin scripts (font fallback and shaping coverage). */
const MULTILINGUAL = [
  'Μπορώ να φάω σπασμένα γυαλιά χωρίς να πάθω τίποτα.',
  'Η διεπαφή χρησιμοποιεί την ίδια γραμματοσειρά για όλες τις γλώσσες.',
  'Я могу есть стекло, оно мне не вредит.',
  'Съешь же ещё этих мягких французских булок, да выпей чаю.',
  'Tôi có thể ăn thủy tinh mà không hại gì.',
  'Chúc bạn một ngày làm việc hiệu quả và vui vẻ.',
] as const;

const LINK_TARGETS = [
  ['the guide', 'https://example.com/docs/guide'],
  ['the reference', 'https://example.com/docs/reference'],
  ['this article', 'https://example.org/articles/streaming'],
  ['the changelog', 'https://example.com/changelog'],
  ['the spec', 'https://example.org/spec/section-4'],
  ['an issue tracker', 'https://example.com/issues/1234'],
] as const;

const TABLE_HEADERS = [
  ['Option', 'Latency', 'Memory', 'Notes'],
  ['Approach', 'Pros', 'Cons'],
  ['Step', 'Owner', 'Status'],
  ['Engine', 'Version', 'Supported'],
  ['Metric', 'Before', 'After', 'Change'],
] as const;

export const CODE_LANGUAGES = [
  'typescript',
  'tsx',
  'python',
  'rust',
  'go',
  'bash',
  'json',
  'sql',
  'css',
  'yaml',
] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

const IDENTIFIERS = [
  'items',
  'rows',
  'cache',
  'queue',
  'pages',
  'events',
  'users',
  'records',
  'tasks',
  'chunks',
] as const;

/** Code snippet templates: `{id}` = identifier, `{Id}` = capitalized, `{n}` = small number. */
const SNIPPETS: Readonly<Record<CodeLanguage, readonly string[]>> = {
  typescript: [
    `interface {Id}Page {
  readonly data: readonly string[];
  readonly nextCursor: string | null;
}

export async function load{Id}(cursor?: string): Promise<{Id}Page> {
  const response = await api.list{Id}({ limit: {n}, after: cursor });
  return { data: response.data, nextCursor: response.nextCursor };
}`,
    `export function groupBy<T, K extends PropertyKey>(values: readonly T[], key: (value: T) => K) {
  const groups = new Map<K, T[]>();
  for (const value of values) {
    const bucket = groups.get(key(value)) ?? [];
    bucket.push(value);
    groups.set(key(value), bucket);
  }
  return groups;
}

const {id} = groupBy(input, (entry) => entry.kind);`,
  ],
  tsx: [
    `export function {Id}List({ {id} }: { readonly {id}: readonly string[] }) {
  return (
    <ul>
      {{id}.map((entry) => (
        <li key={entry}>{entry}</li>
      ))}
    </ul>
  );
}`,
  ],
  python: [
    `from dataclasses import dataclass


@dataclass(frozen=True)
class {Id}:
    name: str
    size: int = {n}


def largest({id}: list[{Id}]) -> {Id} | None:
    return max({id}, key=lambda item: item.size, default=None)`,
    `def chunked({id}, size={n}):
    """Yield fixed-size chunks; the last one may be shorter."""
    for start in range(0, len({id}), size):
        yield {id}[start : start + size]`,
  ],
  rust: [
    `#[derive(Debug, Clone, PartialEq)]
pub struct {Id} {
    pub id: u64,
    pub label: String,
}

pub fn find(list: &[{Id}], id: u64) -> Option<&{Id}> {
    list.iter().find(|entry| entry.id == id)
}`,
  ],
  go: [
    `func Merge{Id}(a, b []int) []int {
	out := make([]int, 0, len(a)+len(b))
	i, j := 0, 0
	for i < len(a) && j < len(b) {
		if a[i] <= b[j] {
			out = append(out, a[i])
			i++
		} else {
			out = append(out, b[j])
			j++
		}
	}
	return append(append(out, a[i:]...), b[j:]...)
}`,
  ],
  bash: [
    `set -euo pipefail

for file in ./{id}/*.json; do
  echo "checking $file"
  jq -e '.version >= {n}' "$file" > /dev/null
done`,
    `pnpm install --frozen-lockfile
pnpm test -- --reporter=dot
pnpm build`,
  ],
  json: [
    `{
  "name": "{id}",
  "limit": {n},
  "retry": { "attempts": 3, "backoffMs": 250 },
  "tags": ["alpha", "beta"]
}`,
  ],
  sql: [
    `SELECT id, title, updated_at
FROM {id}
WHERE updated_at < $1
ORDER BY updated_at DESC
LIMIT {n};`,
    `CREATE INDEX IF NOT EXISTS {id}_updated_idx
  ON {id} (updated_at DESC, id);`,
  ],
  css: [
    `.{id} {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
  gap: var(--space-3);
}`,
  ],
  yaml: [
    `jobs:
  test:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      - run: pnpm test
    timeout-minutes: {n}`,
  ],
};

// ── text ──────────────────────────────────────────────────────────────────────────────────────────

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function fill(template: string, rng: Rng): string {
  const noun = rng.pick(NOUNS);
  let noun2 = rng.pick(NOUNS);
  if (noun2 === noun) noun2 = rng.pick(NOUNS);
  const adjective = rng.pick(ADJECTIVES);
  const [verbBase, verb] = rng.pick(VERBS);
  return (
    template
      .replaceAll('{noun}', noun)
      .replaceAll('{noun2}', noun2)
      .replaceAll('{adj}', adjective)
      .replaceAll('{adj2}', rng.pick(ADJECTIVES))
      .replaceAll('{verb}', verb)
      .replaceAll('{verbBase}', verbBase)
      .replaceAll('{adverb}', rng.pick(ADVERBS))
      .replaceAll('{topic}', rng.pick(TOPICS))
      .replaceAll('{lang}', rng.pick(CODE_LANGUAGES))
      // "a idempotent …" → "an idempotent …"
      .replace(/\b([Aa]) ([aeiou])/g, '$1n $2')
  );
}

const PLAIN_WORD = /^\p{L}+$/u;

/** Adds occasional inline markdown: bold or emphasis on a plain word, an inline-code aside. */
function decorate(text: string, rng: Rng): string {
  const words = text.split(' ');
  const plain = words.flatMap((word, index) => (index > 0 && PLAIN_WORD.test(word) ? [index] : []));
  if (plain.length > 0 && rng.chance(0.25)) {
    const at = rng.pick(plain);
    words[at] = `**${words[at] ?? ''}**`;
  } else if (plain.length > 0 && rng.chance(0.2)) {
    const at = rng.pick(plain);
    words[at] = `_${words[at] ?? ''}_`;
  }
  const decorated = words.join(' ');
  return rng.chance(0.15) ? decorated.replace(/([.!?])$/, ` (see \`${rng.pick(IDENTIFIERS)}\`)$1`) : decorated;
}

export function sentence(rng: Rng): string {
  return capitalize(fill(rng.pick(SENTENCE_TEMPLATES), rng));
}

export function paragraph(rng: Rng, min = 2, max = 5): string {
  const count = rng.int(min, max);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) parts.push(decorate(sentence(rng), rng));
  if (rng.chance(0.12)) {
    const [label, href] = rng.pick(LINK_TARGETS);
    parts.push(`See [${label}](${href}) for details.`);
  }
  return parts.join(' ');
}

export function question(rng: Rng): string {
  return capitalize(fill(rng.pick(QUESTION_TEMPLATES), rng));
}

export function title(rng: Rng): string {
  const topic = rng.pick(TOPICS);
  return rng.weighted<string>([
    [capitalize(topic), 3],
    [`${capitalize(topic)} questions`, 1],
    [`Notes on ${topic}`, 2],
    [`${capitalize(rng.pick(ADJECTIVES))} ${rng.pick(NOUNS)} ideas`, 2],
    [`Help with the ${rng.pick(NOUNS)}`, 2],
  ]);
}

export function multilingual(rng: Rng): string {
  return rng.sample(MULTILINGUAL, 2).join(' ');
}

// ── blocks ────────────────────────────────────────────────────────────────────────────────────────

export function heading(rng: Rng): string {
  return `${rng.pick(['##', '###'])} ${capitalize(rng.pick(TOPICS))}`;
}

export function list(rng: Rng): string {
  const kind = rng.weighted<'bullet' | 'ordered' | 'task' | 'nested'>([
    ['bullet', 4],
    ['ordered', 3],
    ['task', 1],
    ['nested', 2],
  ]);
  const count = rng.int(3, 6);
  const lines: string[] = [];
  for (let i = 1; i <= count; i++) {
    const text = decorate(capitalize(fill(rng.pick(SENTENCE_TEMPLATES), rng)), rng);
    if (kind === 'ordered') lines.push(`${String(i)}. ${text}`);
    else if (kind === 'task') lines.push(`- [${rng.chance(0.5) ? 'x' : ' '}] ${text}`);
    else lines.push(`- ${text}`);
    if (kind === 'nested' && rng.chance(0.4)) {
      lines.push(`  - ${sentence(rng)}`, `  - ${sentence(rng)}`);
    }
  }
  return lines.join('\n');
}

export function table(rng: Rng): string {
  const header = rng.pick(TABLE_HEADERS);
  const align = header.map((_, i) => (i === 0 ? ':---' : rng.pick(['---', ':---:', '---:'])));
  const rows = rng.int(3, 7);
  const lines = [`| ${header.join(' | ')} |`, `| ${align.join(' | ')} |`];
  for (let r = 0; r < rows; r++) {
    const cells = header.map((_, c) =>
      c === 0
        ? capitalize(rng.pick(NOUNS))
        : rng.weighted<string>([
            [`${String(rng.int(1, 999))} ms`, 2],
            [`${String(rng.int(1, 64))} MB`, 1],
            [rng.pick(ADJECTIVES), 2],
            [rng.pick(['yes', 'no', 'partial']), 1],
            [`\`${rng.pick(IDENTIFIERS)}\``, 1],
          ]),
    );
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

export function quote(rng: Rng): string {
  const lines: string[] = [];
  for (let i = rng.int(1, 3); i > 0; i--) lines.push(`> ${decorate(sentence(rng), rng)}`);
  return lines.join('\n');
}

function instantiate(template: string, rng: Rng): string {
  const id = rng.pick(IDENTIFIERS);
  return template
    .replaceAll('{Id}', capitalize(id))
    .replaceAll('{id}', id)
    .replaceAll('{n}', String(rng.int(2, 50)));
}

/** A fenced code block; `minLines` repeats snippets (separated by a blank line) to reach the length. */
export function codeFence(rng: Rng, language: CodeLanguage = rng.pick(CODE_LANGUAGES), minLines = 0): string {
  const parts = [instantiate(rng.pick(SNIPPETS[language]), rng)];
  let lines = parts[0]?.split('\n').length ?? 0;
  while (lines < minLines) {
    const next = instantiate(rng.pick(SNIPPETS[language]), rng);
    parts.push(next);
    lines += next.split('\n').length + 1;
  }
  return `\`\`\`${language}\n${parts.join('\n\n')}\n\`\`\``;
}

/** Paragraphs that reference footnotes, followed by their definitions (definitions come last). */
export function footnoted(rng: Rng): string {
  const count = rng.int(1, 3);
  const paragraphs: string[] = [];
  const notes: string[] = [];
  for (let n = 1; n <= count; n++) {
    paragraphs.push(`${sentence(rng)}[^${String(n)}] ${sentence(rng)}`);
    notes.push(`[^${String(n)}]: ${sentence(rng)}`);
  }
  return [...paragraphs, notes.join('\n')].join('\n\n');
}

// ── messages ──────────────────────────────────────────────────────────────────────────────────────

export type AssistantShape = 'short' | 'explain' | 'code' | 'table' | 'footnotes' | 'mixed' | 'multilingual' | 'long';

export function userMarkdown(rng: Rng): string {
  const shape = rng.weighted<'question' | 'context' | 'snippet'>([
    ['question', 6],
    ['context', 3],
    ['snippet', 1],
  ]);
  if (shape === 'question') return question(rng);
  if (shape === 'context') return `${paragraph(rng, 1, 3)}\n\n${question(rng)}`;
  return `${question(rng)}\n\n${codeFence(rng)}`;
}

export function assistantMarkdown(rng: Rng, shape: AssistantShape): string {
  switch (shape) {
    case 'short':
      return paragraph(rng, 1, 3);
    case 'explain':
      return [paragraph(rng), list(rng), paragraph(rng, 1, 3)].join('\n\n');
    case 'code':
      return [paragraph(rng, 1, 2), codeFence(rng), paragraph(rng, 1, 3)].join('\n\n');
    case 'table':
      return [paragraph(rng, 1, 2), table(rng), paragraph(rng, 1, 2)].join('\n\n');
    case 'footnotes':
      return footnoted(rng);
    case 'multilingual':
      return [paragraph(rng, 1, 2), multilingual(rng), list(rng)].join('\n\n');
    case 'mixed':
      return [heading(rng), paragraph(rng), list(rng), codeFence(rng), quote(rng), paragraph(rng, 1, 2)].join('\n\n');
    case 'long': {
      // The "very long message" case: many blocks and one tall code block (row-height and show-more paths).
      const blocks: string[] = [heading(rng), paragraph(rng, 4, 7)];
      const sections = rng.int(8, 14);
      for (let i = 0; i < sections; i++) {
        blocks.push(
          rng.weighted<string>([
            [paragraph(rng, 3, 7), 4],
            [list(rng), 2],
            [table(rng), 1],
            [codeFence(rng), 2],
            [quote(rng), 1],
            [heading(rng), 1],
          ]),
        );
      }
      blocks.push(codeFence(rng, rng.pick(CODE_LANGUAGES), 120), footnoted(rng));
      return blocks.join('\n\n');
    }
  }
}

export function pickAssistantShape(rng: Rng): AssistantShape {
  return rng.weighted<AssistantShape>([
    ['short', 5],
    ['explain', 5],
    ['code', 4],
    ['table', 2],
    ['footnotes', 2],
    ['mixed', 2],
    ['multilingual', 1],
    ['long', 0.4],
  ]);
}

// ── derived text ──────────────────────────────────────────────────────────────────────────────────

/**
 * Splits text into token-sized pieces (≈ 1–6 characters, like a BPE tokenizer's output): a word keeps
 * its leading space, long words split into sub-word pieces, punctuation and newlines stand alone. A
 * `{placeholder}` is always one token so it can be resolved per delta. `tokenize(t).join('') === t`.
 */
const PLACEHOLDER_TOKEN = /^ ?\{\w+\}$/;

export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  // A placeholder (with its leading space) comes first, so `[^\s\p{L}…]` can never take its `{` alone.
  const pattern = / ?\{\w+\}| ?[\p{L}\p{M}]+| ?\p{N}+| ?[^\s\p{L}\p{M}\p{N}]|\s+/gu;
  for (const [token] of text.matchAll(pattern)) {
    const points = Array.from(token);
    if (points.length <= 7 || PLACEHOLDER_TOKEN.test(token)) {
      tokens.push(token);
      continue;
    }
    // Sub-word pieces of 3–5 code points, split deterministically by length (never inside a surrogate pair).
    for (let start = 0; start < points.length;) {
      const size = 3 + ((start + points.length) % 3);
      tokens.push(points.slice(start, start + size).join(''));
      start += size;
    }
  }
  return tokens;
}

/**
 * The excerpt passes. They run on user-typed text inside api.worker, so every pattern is linear in its
 * input: no two adjacent quantifiers can match the same characters, and line-anchored patterns stay on
 * their line (`[ \t]`, never `\s`). An earlier version backtracked cubically on long runs of blank lines.
 */
const EXCERPT = {
  /** A fenced code block, closed or running to the end of the text (one lazy scan per fence). */
  codeFence: /```[\s\S]*?(?:```|$)/g,
  /** Horizontal whitespace runs (incl. `\r`, tabs, no-break spaces); newlines are kept for line rules. */
  horizontalSpace: /[^\S\n]+/g,
  /** Runs of blank lines (after `horizontalSpace`, a blank line is at most one space). */
  blankLines: /\n(?: ?\n)+/g,
  /** Links and images keep their text. Labels exclude `[`, so each scan stops at the next bracket. */
  link: /!?\[([^[\]]*)\]\([^()]*\)/g,
  footnoteDefinition: /^\[\^[^[\]\s]+\]:.*$/gm,
  footnoteReference: /\[\^[^[\]\s]+\]/g,
  /** Table delimiter rows and thematic breaks. The second space run only follows a literal pipe. */
  delimiterRow: /^[ \t]*(?:\|[ \t]*)?:?-{3,}.*$/gm,
  markup: /[#>*_`|~]/g,
  listMarker: /^[ \t]*(?:[-+]|\d+\.)[ \t]+(?:\[[ xX]\][ \t]+)?/gm,
  whitespace: /\s+/g,
} as const;

/**
 * Source characters examined per excerpt character once code and links are gone. The remaining passes
 * only remove line-local markup, so a window this wide still fills the excerpt, and a pasted
 * megabyte costs no more than a short message.
 */
const EXCERPT_WINDOW_FACTOR = 8;

/** Server-style plain-text excerpt of markdown (conversation previews, derived titles). */
export function plainExcerpt(markdown: string, maxLength = 120): string {
  const text = markdown
    .replace(EXCERPT.codeFence, ' ')
    .replace(EXCERPT.horizontalSpace, ' ')
    .replace(EXCERPT.blankLines, '\n')
    // Links can span lines, so they go before the window is cut.
    .replace(EXCERPT.link, '$1')
    .slice(0, maxLength * EXCERPT_WINDOW_FACTOR)
    .replace(EXCERPT.footnoteDefinition, ' ')
    .replace(EXCERPT.footnoteReference, '')
    .replace(EXCERPT.delimiterRow, ' ')
    .replace(EXCERPT.markup, ' ')
    .replace(EXCERPT.listMarker, '')
    .replace(EXCERPT.whitespace, ' ')
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > maxLength / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
