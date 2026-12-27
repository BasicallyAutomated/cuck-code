/**
 * The help center's content formats, parsed the same way by the app (its local files) and the mock backend (which
 * serves them as the CMS would): help articles (help/*.md, docs/recipes/write-help-articles-and-changelog.md) and
 * the release notes (CHANGELOG.md, written by `pnpm release:version`). Pure functions, no dependencies, never throw:
 * a malformed file is skipped (articles) or yields fewer releases (the changelog), and the content tests fail on it.
 *
 * An article:
 *
 *     ---
 *     title: Change the theme
 *     summary: Pick a theme for the whole app, in light and dark.
 *     category: appearance
 *     keywords: theme, colours, dark mode
 *     features: settings
 *     related: text-size, reduce-motion
 *     updated: 2026-10-16
 *     order: 2
 *     ---
 *     Markdown body…
 *
 * `title`, `summary` and `category` are required; lists are comma-separated; the id is the file name.
 */

export interface HelpArticleFields {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** A category id (config/help.ts › HELP_CATEGORIES). */
  readonly category: string;
  readonly keywords: readonly string[];
  /** Feature ids the article is about: it shows for their pages' "?" and only while one of them ships. */
  readonly features: readonly string[];
  readonly related: readonly string[];
  /** YYYY-MM-DD, or null. */
  readonly updated: string | null;
  /** Sort key within its category (lower first; default 100). */
  readonly order: number;
  /** The markdown body. */
  readonly body: string;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const ID = /^[a-z0-9][a-z0-9-]*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_ORDER = 100;

const list = (value: string | undefined): readonly string[] =>
  value === undefined
    ? []
    : value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '');

/** `key: value` lines of a front-matter block (no nesting, no quotes needed; `#` lines are comments). */
export function parseFrontMatter(block: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  for (const line of block.split(/\r?\n/)) {
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line.trim());
    if (match?.[1] === undefined || line.trim().startsWith('#')) continue;
    const raw = (match[2] ?? '').trim();
    fields.set(match[1], raw.replace(/^(['"])(.*)\1$/, '$2'));
  }
  return fields;
}

/** The article in `text` (a help/*.md file named `id`), or null when it is not a valid article. */
export function parseHelpArticle(id: string, text: string): HelpArticleFields | null {
  if (!ID.test(id)) return null;
  const match = FRONT_MATTER.exec(text);
  if (match === null) return null;
  const fields = parseFrontMatter(match[1] ?? '');
  const title = fields.get('title');
  const summary = fields.get('summary');
  const category = fields.get('category');
  if (title === undefined || title === '' || summary === undefined || category === undefined || category === '')
    return null;
  const updated = fields.get('updated');
  const order = Number(fields.get('order'));
  return {
    id,
    title,
    summary,
    category,
    keywords: list(fields.get('keywords')),
    features: list(fields.get('features')),
    related: list(fields.get('related')).filter((related) => related !== id),
    updated: updated !== undefined && DATE.test(updated) ? updated : null,
    order: Number.isFinite(order) && fields.has('order') ? order : DEFAULT_ORDER,
    body: (match[2] ?? '').trim(),
  };
}

/** `help/<id>.md` (any directory prefix) → `<id>`. */
export const articleIdOf = (path: string): string => path.replace(/^.*\//, '').replace(/\.md$/, '');

// ── Search ───────────────────────────────────────────────────────────────────────────────────────

const WORD = /[\p{L}\p{N}]+/gu;
const words = (text: string): string[] => (text.toLocaleLowerCase().match(WORD) ?? []).filter((w) => w.length > 1);

/**
 * Articles matching `query`, best first: every word of the query must appear (as a word start) in the title,
 * summary, keywords or body; title and keyword hits weigh most. Empty for a blank query.
 */
export function searchArticles<A extends Omit<HelpArticleFields, 'body'> & { readonly body?: string }>(
  articles: readonly A[],
  query: string,
): A[] {
  const terms = words(query);
  if (terms.length === 0) return [];
  const scored: { article: A; score: number }[] = [];
  for (const article of articles) {
    const fields = [
      { words: words(article.title), weight: 6 },
      { words: article.keywords.flatMap(words), weight: 5 },
      { words: words(article.summary), weight: 3 },
      { words: words(article.body ?? ''), weight: 1 },
    ];
    let score = 0;
    let all = true;
    for (const term of terms) {
      const hit = fields.reduce(
        (best, field) => Math.max(best, field.words.some((word) => word.startsWith(term)) ? field.weight : 0),
        0,
      );
      if (hit === 0) {
        all = false;
        break;
      }
      score += hit;
    }
    if (all) scored.push({ article, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.article.order - b.article.order).map((entry) => entry.article);
}

// ── The changelog ────────────────────────────────────────────────────────────────────────────────

export interface ReleaseNotes {
  readonly version: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  readonly sections: readonly { readonly title: string; readonly items: readonly string[] }[];
  /** The first picture of the section (`![alt](path)` on its own line), relative to the site root. */
  readonly image: { readonly src: string; readonly alt: string } | null;
}

const RELEASE_HEADING = /^##\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s+[—–-]\s+(\d{4}-\d{2}-\d{2})\s*$/;
const SECTION_HEADING = /^###\s+(.+?)\s*$/;
const ITEM = /^[-*]\s+(.+)$/;
const IMAGE = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

/** Markdown emphasis and code marks out of a highlight line (the notes are shown as plain text). */
const plain = (text: string): string =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .trim();

/**
 * Releases from CHANGELOG.md, newest first as written: `## 1.4.0 — 2026-10-16`, then `### <section>` headings with
 * `- item` lines (an item may continue on indented lines), and optionally one `![alt](path)` picture line.
 */
export function parseChangelog(text: string): ReleaseNotes[] {
  const releases: {
    version: string;
    date: string;
    sections: { title: string; items: string[] }[];
    image: ReleaseNotes['image'];
  }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const release = RELEASE_HEADING.exec(line);
    if (release !== null) {
      releases.push({ version: release[1] ?? '', date: release[2] ?? '', sections: [], image: null });
      continue;
    }
    const current = releases[releases.length - 1];
    if (current === undefined) continue;
    if (/^##\s/.test(line)) {
      // Another level-2 heading (not a release) ends the release above it.
      releases.push({ version: '', date: '', sections: [], image: null });
      continue;
    }
    const section = SECTION_HEADING.exec(line);
    if (section !== null) {
      current.sections.push({ title: plain(section[1] ?? ''), items: [] });
      continue;
    }
    const image = IMAGE.exec(line.trim());
    if (image !== null && current.image === null) {
      current.image = { alt: image[1] ?? '', src: image[2] ?? '' };
      continue;
    }
    const open = current.sections[current.sections.length - 1];
    const item = ITEM.exec(line);
    if (item !== null && open !== undefined) {
      open.items.push(plain(item[1] ?? ''));
      continue;
    }
    const last = open?.items.length === undefined ? -1 : open.items.length - 1;
    if (open !== undefined && last >= 0 && /^\s{2,}\S/.test(line)) {
      open.items[last] = `${open.items[last] ?? ''} ${plain(line)}`;
    }
  }
  return releases
    .filter((release) => release.version !== '')
    .map((release) => ({ ...release, sections: release.sections.filter((section) => section.items.length > 0) }));
}

/** The newer of two versions, either of which may be missing (What's new's records never move backwards). */
export function newerVersion(held: string | null, sent: string | null | undefined): string | null {
  if (sent === null || sent === undefined) return held;
  return held === null || compareVersions(sent, held) > 0 ? sent : held;
}

/** Semver order of `x.y.z` (a pre-release sorts before its release); NaN-safe. */
export function compareVersions(a: string, b: string): number {
  const parse = (version: string) => {
    const [core = '', pre] = version.split('-', 2);
    return { parts: core.split('.').map((part) => Number(part) || 0), pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < 3; index++) {
    const difference = (left.parts[index] ?? 0) - (right.parts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === undefined) return 1;
  if (right.pre === undefined) return -1;
  return left.pre < right.pre ? -1 : 1;
}
