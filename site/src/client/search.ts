/**
 * The search page (/docs/search/?q=…): loads the static index and lists the matches (src/search.ts). Without
 * JavaScript the page lists every page instead. DOM APIs only (textContent, createElement): no HTML strings.
 */
import { search, type SearchEntry } from '../search.ts';

function fill(template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => params[name] ?? match);
}

function isEntry(value: unknown): value is SearchEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Readonly<Record<string, unknown>>;
  return typeof entry['url'] === 'string' && typeof entry['title'] === 'string' && typeof entry['text'] === 'string';
}

export async function initSearch(): Promise<void> {
  const container = document.querySelector<HTMLElement>('[data-search-results]');
  if (container === null) return;
  const status = container.querySelector<HTMLElement>('[data-search-status]');
  const list = container.querySelector<HTMLElement>('[data-search-list]');
  const indexUrl = container.dataset['index'];
  if (status === null || list === null || indexUrl === undefined) return;
  const query = new URLSearchParams(window.location.search).get('q')?.trim() ?? '';
  const labels = container.dataset;

  if (query === '') {
    status.textContent = labels['labelEmpty'] ?? '';
    return;
  }
  const response = await fetch(indexUrl);
  const data: unknown = await response.json();
  const index = Array.isArray(data) ? data.filter(isEntry) : [];
  const hits = search(index, query);

  list.replaceChildren(
    ...hits.map((hit) => {
      const item = document.createElement('li');
      item.className = 'c-search-results__item';
      const link = document.createElement('a');
      link.className = 'c-search-results__link';
      link.href = hit.entry.url;
      link.textContent = hit.entry.title;
      const group = document.createElement('span');
      group.className = 'c-search-results__group';
      group.textContent = hit.entry.group;
      const snippet = document.createElement('p');
      snippet.className = 'c-search-results__snippet';
      snippet.textContent = hit.snippet;
      item.append(link, group, snippet);
      return item;
    }),
  );
  const count = new Intl.NumberFormat(labels['locale']).format(hits.length);
  const rule = new Intl.PluralRules(labels['locale']).select(hits.length);
  status.textContent =
    hits.length === 0
      ? fill(labels['labelNone'] ?? '', { query })
      : fill((rule === 'one' ? labels['labelOne'] : labels['labelOther']) ?? '', { count });
}
