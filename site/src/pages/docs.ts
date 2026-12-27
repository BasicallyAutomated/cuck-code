/** The docs site: its index, one page per markdown file, the API reference (index + one page per tag), search. */
import type { Chrome } from '../chrome.ts';
import { ApiOperation, PropertyTable, type PropertyRow } from '../components/Api.ts';
import { Card, CardGrid } from '../components/Card.ts';
import { DocsLayout, DocsNav, DocsSearch, Prose, Toc, type DocsNavGroup } from '../components/Docs.ts';
import { API_ROOT, apiTagUrl, DOCS_ROOT, SEARCH_INDEX_URL, SEARCH_URL, type DocPage, type Docs } from '../docs.ts';
import { html, type SafeHtml } from '../html.ts';
import type { ApiBody, ApiOperation as Operation, ApiProperty, ApiReference, ApiTag } from '../openapi.ts';
import { MAX_TEXT, type SearchEntry } from '../search.ts';
import { plural } from '../text.ts';

export interface DocsSite {
  readonly pages: readonly { readonly url: string; readonly html: SafeHtml }[];
  readonly index: readonly SearchEntry[];
}

function navGroups(chrome: Chrome, docs: Docs, current: string): DocsNavGroup[] {
  const { copy } = chrome;
  const link = (url: string, label: string) => ({ href: url, label, current: url === current });
  const of = (group: DocPage['group']) =>
    docs.pages.filter((page) => page.group === group).map((page) => link(page.url, page.title));
  return [
    { title: copy.docs.groups.guides, links: of('guides') },
    {
      title: copy.docs.groups.api,
      links:
        docs.api === null
          ? []
          : [link(API_ROOT, copy.docs.api.title), ...docs.api.tags.map((tag) => link(apiTagUrl(tag.slug), tag.tag))],
    },
    { title: copy.docs.groups.tools, links: of('tools') },
  ];
}

function layout(
  chrome: Chrome,
  docs: Docs,
  url: string,
  content: { title: string; lede?: string; toc?: SafeHtml; children: SafeHtml; query?: string },
): SafeHtml {
  const { copy } = chrome;
  return chrome.page({
    url,
    title: content.title,
    ...(content.lede === undefined ? {} : { description: content.lede }),
    current: 'docs',
    noindex: url === SEARCH_URL,
    children: DocsLayout({
      menuLabel: copy.docs.navLabel,
      search: DocsSearch({
        action: SEARCH_URL,
        label: copy.docs.search.label,
        placeholder: copy.docs.search.placeholder,
        submit: copy.docs.search.submit,
        ...(content.query === undefined ? {} : { value: content.query }),
      }),
      nav: DocsNav({ label: copy.docs.navLabel, groups: navGroups(chrome, docs, url) }),
      title: content.title,
      ...(content.lede === undefined ? {} : { lede: content.lede }),
      ...(content.toc === undefined ? {} : { toc: content.toc }),
      children: content.children,
    }),
  });
}

function propertyRows(chrome: Chrome, properties: readonly ApiProperty[]): PropertyRow[] {
  const { copy } = chrome;
  return properties.map((property) => ({
    name: property.name,
    type: property.type,
    required: property.required ? copy.docs.api.yes : copy.docs.api.no,
  }));
}

function bodyTable(chrome: Chrome, caption: string, body: ApiBody): SafeHtml {
  const { copy } = chrome;
  const title = body.name === null ? caption : `${caption}: ${body.name}`;
  if (body.properties.length === 0) {
    return html`<p class="c-operation__body"><strong>${title}</strong> <code>${body.type}</code></p>`;
  }
  return PropertyTable({
    caption: title,
    headers: { name: copy.docs.api.property, type: copy.docs.api.type, required: copy.docs.api.required },
    rows: propertyRows(chrome, body.properties),
    scrollLabel: copy.docs.tableLabel,
  });
}

function operation(chrome: Chrome, op: Operation): SafeHtml {
  const { copy } = chrome;
  const sections: SafeHtml[] = [];
  if (op.parameters.length > 0) {
    sections.push(
      PropertyTable({
        caption: copy.docs.api.parameters,
        headers: { name: copy.docs.api.property, type: copy.docs.api.type, required: copy.docs.api.required },
        rows: op.parameters.map((parameter) => ({
          name: `${parameter.name} (${parameter.location})`,
          type: parameter.type,
          required: parameter.required ? copy.docs.api.yes : copy.docs.api.no,
        })),
        scrollLabel: copy.docs.tableLabel,
      }),
    );
  }
  if (op.request !== null) sections.push(bodyTable(chrome, copy.docs.api.requestBody, op.request));
  if (op.response !== null) sections.push(bodyTable(chrome, copy.docs.api.response, op.response));
  return ApiOperation({
    id: `op-${op.id}`,
    method: op.method,
    path: op.path,
    note: op.kind === 'stream' ? copy.docs.api.streams : null,
    sections,
  });
}

function apiPages(chrome: Chrome, docs: Docs, api: ApiReference): DocsSite {
  const { copy, t, locale } = chrome;
  const count = (tag: ApiTag): string => plural(locale, copy.docs.api.operations, tag.operations.length);
  const index = layout(chrome, docs, API_ROOT, {
    title: copy.docs.api.title,
    lede: t(copy.docs.api.lede),
    children: CardGrid({
      cards: api.tags.map((tag) => Card({ title: tag.tag, href: apiTagUrl(tag.slug), body: count(tag) })),
    }),
  });
  const pages = [{ url: API_ROOT, html: index }];
  const entries: SearchEntry[] = [
    {
      url: API_ROOT,
      title: copy.docs.api.title,
      group: copy.docs.groups.api,
      headings: api.tags.map((tag) => tag.tag),
      text: t(copy.docs.api.lede),
    },
  ];
  for (const tag of api.tags) {
    const url = apiTagUrl(tag.slug);
    pages.push({
      url,
      html: layout(chrome, docs, url, {
        title: tag.tag,
        lede: count(tag),
        children: html`${tag.operations.map((op) => operation(chrome, op))}`,
      }),
    });
    entries.push({
      url,
      title: tag.tag,
      group: copy.docs.groups.api,
      headings: tag.operations.map((op) => `${op.method} ${op.path} ${op.id}`),
      text: tag.operations
        .flatMap((op) => [op.id, op.request?.name ?? '', op.response?.name ?? ''])
        .join(' ')
        .slice(0, MAX_TEXT),
    });
  }
  return { pages, index: entries };
}

export function docsPages(chrome: Chrome, docs: Docs): DocsSite {
  const { copy, t } = chrome;
  const groupLabel = (group: DocPage['group']): string => copy.docs.groups[group];
  const pages: { url: string; html: SafeHtml }[] = [];
  const index: SearchEntry[] = [];

  const sections = navGroups(chrome, docs, DOCS_ROOT).filter((group) => group.links.length > 0);
  pages.push({
    url: DOCS_ROOT,
    html: layout(chrome, docs, DOCS_ROOT, {
      title: copy.docs.title,
      lede: t(copy.docs.lede),
      children: html`${sections.map(
        (group) =>
          html`<h2>${group.title}</h2>
            ${CardGrid({
              cards: group.links.map((link) => Card({ title: link.label, href: link.href })),
            })}`,
      )}`,
    }),
  });

  for (const page of docs.pages) {
    pages.push({
      url: page.url,
      html: layout(chrome, docs, page.url, {
        title: page.title,
        toc: Toc({ title: copy.docs.onThisPage, items: page.headings }),
        children: Prose({ markup: page.html }),
      }),
    });
    index.push({
      url: page.url,
      title: page.title,
      group: groupLabel(page.group),
      headings: page.headings.map((heading) => heading.text),
      text: page.text.slice(0, MAX_TEXT),
    });
  }

  if (docs.api !== null) {
    const api = apiPages(chrome, docs, docs.api);
    pages.push(...api.pages);
    index.push(...api.index);
  }

  // Search: without JavaScript it lists every page; the site module runs the query (src/client/search.ts).
  pages.push({
    url: SEARCH_URL,
    html: layout(chrome, docs, SEARCH_URL, {
      title: copy.docs.search.title,
      children: html`<div
        class="c-search-results"
        data-search-results
        data-index="${SEARCH_INDEX_URL}"
        data-locale="${chrome.locale}"
        data-label-one="${copy.docs.search.count.one}"
        data-label-other="${copy.docs.search.count.other}"
        data-label-none="${copy.docs.search.none}"
        data-label-empty="${copy.docs.search.empty}"
      >
        <p class="c-search-results__status" role="status" data-search-status>${copy.docs.search.noScript}</p>
        <ul class="c-search-results__list" data-search-list>
          ${index.map(
            (entry) =>
              html`<li class="c-search-results__item">
                <a class="c-search-results__link" href="${entry.url}">${entry.title}</a>
                <span class="c-search-results__group">${entry.group}</span>
              </li>`,
          )}
        </ul>
      </div>`,
    }),
  });

  return { pages, index };
}
