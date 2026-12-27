/**
 * The help articles that ship with the app: every help/*.md file, parsed (src/lib/help-content.ts) with `{appName}`
 * filled in. Its own lazy chunk: imported only when help first opens (./queries.ts), so the app's entry never
 * carries the articles. A file that is not a valid article is skipped here and fails tests/unit/help/content.test.ts.
 */
import { brand } from '#brand';
import { articleIdOf, parseHelpArticle, type HelpArticleFields } from '../../lib/help-content.ts';

const FILES = import.meta.glob<string>('/help/*.md', { query: '?raw', import: 'default', eager: true });

const fill = (text: string): string => text.replaceAll('{appName}', brand.app.name);

/** Every shipped article, with its body. */
export function localArticles(): HelpArticleFields[] {
  return Object.entries(FILES).flatMap(([path, text]) => {
    const article = parseHelpArticle(articleIdOf(path), text);
    return article === null
      ? []
      : [{ ...article, title: fill(article.title), summary: fill(article.summary), body: fill(article.body) }];
  });
}
