/**
 * The docs site's pages: the markdown files site.config.ts lists (guides, tools) and the API reference generated
 * from the OpenAPI document. Links between listed files become site links; links to anything else go to the
 * repository (`repoUrl`) or render as text.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './brand.ts';
import { renderMarkdown, type DocHeading } from './markdown.ts';
import { readApiReference, type ApiReference } from './openapi.ts';
import type { DocFile, SiteConfig } from './types.ts';

export const DOCS_ROOT = '/docs/';
export const API_ROOT = '/docs/api/';
export const SEARCH_URL = '/docs/search/';
export const SEARCH_INDEX_URL = '/search-index.json';

export const docUrl = (slug: string): string => `${DOCS_ROOT}${slug}/`;
export const apiTagUrl = (slug: string): string => `${API_ROOT}${slug}/`;

export interface DocPage {
  readonly url: string;
  readonly group: DocFile['group'];
  readonly file: string;
  readonly title: string;
  readonly html: string;
  readonly headings: readonly DocHeading[];
  readonly text: string;
}

export interface Docs {
  readonly pages: readonly DocPage[];
  readonly api: ApiReference | null;
}

const toPosix = (value: string): string => value.split(path.sep).join('/');

/** A link written in `from` (repo-relative) → the site URL, the repo URL, or null. */
export function linkResolver(
  from: string,
  files: readonly DocFile[],
  config: Pick<SiteConfig, 'repoUrl'> & { readonly openapi: string | null },
): (url: string) => string | null {
  return (url) => {
    const [target = '', hash] = url.split('#', 2);
    const suffix = hash === undefined ? '' : `#${hash}`;
    const repoPath = toPosix(path.normalize(path.join(path.dirname(from), decodeURIComponent(target))));
    if (repoPath.startsWith('..')) return null;
    const doc = files.find((file) => toPosix(path.normalize(file.file)) === repoPath);
    if (doc !== undefined) return `${docUrl(doc.slug)}${suffix}`;
    if (config.openapi !== null && repoPath === toPosix(path.normalize(config.openapi))) return API_ROOT;
    if (config.repoUrl === null) return null;
    return `${config.repoUrl.replace(/\/+$/, '')}/blob/main/${repoPath}${suffix}`;
  };
}

/** Site-authored guides (site/content/) may say `{appName}`; repo docs are rendered exactly as written. */
export const SITE_CONTENT_DIR = 'site/content/';

export function loadDocs(
  config: SiteConfig,
  options: { readonly tableLabel: string; readonly appName: string },
  root: string = REPO_ROOT,
): Docs {
  const files = config.docs.files;
  const slugs = new Set<string>();
  const pages = files.map((file): DocPage => {
    if (slugs.has(file.slug)) throw new Error(`[site] two docs use the slug "${file.slug}"`);
    slugs.add(file.slug);
    const raw = readFileSync(path.join(root, file.file), 'utf8');
    const source = file.file.startsWith(SITE_CONTENT_DIR) ? raw.replaceAll('{appName}', options.appName) : raw;
    const rendered = renderMarkdown(source, {
      resolveLink: linkResolver(file.file, files, { repoUrl: config.repoUrl, openapi: config.docs.openapi }),
      tableLabel: options.tableLabel,
    });
    if (rendered.title === null) throw new Error(`[site] ${file.file} needs a "# title" line`);
    return {
      url: docUrl(file.slug),
      group: file.group,
      file: file.file,
      title: rendered.title,
      html: rendered.html,
      headings: rendered.headings,
      text: rendered.text,
    };
  });
  const api =
    config.docs.openapi === null
      ? null
      : readApiReference(
          JSON.parse(readFileSync(path.join(root, config.docs.openapi), 'utf8')) as unknown,
          config.docs.hiddenTags,
        );
  return { pages, api };
}
