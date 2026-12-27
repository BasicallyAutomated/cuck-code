/**
 * Where help content comes from: a folder of markdown articles and a CHANGELOG.md, read from disk and parsed with the
 * same pure functions the app uses for its own bundled copies (src/lib/help-content.ts), so a file means the same thing
 * in both. The folder is the "CMS": a team edits files (or mounts its own folder with `HELP_CONTENT_DIR`) and the
 * server serves them; the app falls back to its bundled files when the server cannot answer.
 *
 *   help/<id>.md            the article in the default language
 *   help/<locale>/<id>.md   the same article translated (`fr`, `pt-BR`): tried first for the asked locale, then its
 *                           language (`pt-BR` → `pt`), then the default
 *
 * A file that is not a valid article is skipped. Files are cached and re-read when their modification time changes.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  articleIdOf,
  parseChangelog,
  parseHelpArticle,
  type HelpArticleFields,
  type ReleaseNotes,
} from '../../../src/lib/help-content.ts';
import type { ServerConfig } from '../../core/config.ts';

/** A BCP-47 tag, strictly: it becomes a folder name, so nothing else may through. */
export const LOCALE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

const DEFAULT_DIR = fileURLToPath(new URL('../../../help/', import.meta.url));
const DEFAULT_CHANGELOG = fileURLToPath(new URL('../../../CHANGELOG.md', import.meta.url));

interface Cached<T> {
  readonly signature: string;
  readonly value: T;
}

const cache = new Map<string, Cached<unknown>>();

/** Reads `file` through the cache: re-read only when its modification time or size changed. */
async function cachedFile<T>(file: string, parse: (text: string) => T): Promise<T | null> {
  let info;
  try {
    info = await stat(file);
  } catch {
    return null;
  }
  if (!info.isFile()) return null;
  const signature = `${String(info.mtimeMs)}:${String(info.size)}`;
  const hit = cache.get(file) as Cached<T> | undefined;
  if (hit?.signature === signature) return hit.value;
  const value = parse(await readFile(file, 'utf8'));
  cache.set(file, { signature, value });
  return value;
}

/** `{appName}` in a file is the product's name (the app's local loader fills it the same way). */
const fill = (text: string, appName: string): string => text.replaceAll('{appName}', appName);

async function articlesIn(dir: string): Promise<Map<string, HelpArticleFields>> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return new Map();
  }
  const found = new Map<string, HelpArticleFields>();
  for (const name of names) {
    const article = await cachedFile(join(dir, name), (text) => parseHelpArticle(articleIdOf(name), text));
    if (article !== null) found.set(article.id, article);
  }
  return found;
}

/** The folders to look in for a locale, most specific first: `pt-BR`, `pt`, then the root. */
function foldersFor(root: string, locale: string): string[] {
  const language = locale.split('-')[0] ?? locale;
  const names = [...new Set([locale, language])].filter((name) => LOCALE.test(name));
  return [...names.map((name) => join(root, name)), root];
}

/** Every article for `locale`: a translation where there is one, the default-language file otherwise. */
export async function articlesFor(config: ServerConfig, locale: string): Promise<HelpArticleFields[]> {
  const root = config.HELP_CONTENT_DIR ?? DEFAULT_DIR;
  const merged = new Map<string, HelpArticleFields>();
  // The root first, then each more specific folder over it.
  for (const dir of foldersFor(root, locale).reverse()) {
    for (const [id, article] of await articlesIn(dir)) merged.set(id, article);
  }
  return [...merged.values()].map((article) => ({
    ...article,
    title: fill(article.title, config.APP_NAME),
    summary: fill(article.summary, config.APP_NAME),
    body: fill(article.body, config.APP_NAME),
  }));
}

/** Release notes, newest first as written; a release without a version or any notes is left out. */
export async function releases(config: ServerConfig): Promise<ReleaseNotes[]> {
  const parsed = await cachedFile(config.HELP_CHANGELOG_FILE ?? DEFAULT_CHANGELOG, parseChangelog);
  return (parsed ?? []).filter((release) => release.version !== '' && release.sections.length > 0);
}
