/**
 * The docs site's parts: the search form, the page navigation, "On this page", the prose wrapper for rendered
 * markdown and the docs layout (navigation beside the article; on phones the navigation folds into a disclosure).
 */
import { html, trusted, type SafeHtml } from '../html.ts';
import { icon } from '../icons.ts';
import type { NavLink } from './Header.ts';

export interface DocsSearchProps {
  readonly action: string;
  readonly label: string;
  readonly placeholder: string;
  readonly submit: string;
  readonly value?: string;
}

/** A GET form to the search page; the search page runs the query in the browser. */
export function DocsSearch({ action, label, placeholder, submit, value = '' }: DocsSearchProps): SafeHtml {
  return html`<form class="c-search" role="search" action="${action}" method="get">
    <label class="c-visually-hidden" for="docs-search-input">${label}</label>
    <input
      class="c-search__input"
      id="docs-search-input"
      type="search"
      name="q"
      value="${value}"
      placeholder="${placeholder}"
      autocomplete="off"
    />
    <button class="c-icon-button c-search__submit" type="submit" aria-label="${submit}" title="${submit}">
      ${icon('search')}
    </button>
  </form>`;
}

export interface DocsNavGroup {
  readonly title: string;
  readonly links: readonly NavLink[];
}

export function DocsNav({
  label,
  groups,
}: {
  readonly label: string;
  readonly groups: readonly DocsNavGroup[];
}): SafeHtml {
  return html`<nav class="c-docs-nav" aria-label="${label}">
    ${groups
      .filter((group) => group.links.length > 0)
      .map(
        (group) =>
          html`<div class="c-docs-nav__group">
            <h2 class="c-docs-nav__title">${group.title}</h2>
            <ul class="c-docs-nav__list">
              ${group.links.map(
                (link) =>
                  html`<li>
                    <a
                      class="c-docs-nav__link"
                      href="${link.href}"
                      ${link.current === true ? html` aria-current="page"` : ''}
                      >${link.label}</a
                    >
                  </li>`,
              )}
            </ul>
          </div>`,
      )}
  </nav>`;
}

export interface TocItem {
  readonly id: string;
  readonly text: string;
  readonly depth: 2 | 3;
}

export function Toc({ title, items }: { readonly title: string; readonly items: readonly TocItem[] }): SafeHtml {
  if (items.length < 2) return html``;
  return html`<nav class="c-toc" aria-labelledby="toc-title">
    <h2 class="c-toc__title" id="toc-title">${title}</h2>
    <ul class="c-toc__list">
      ${items.map(
        (item) => html`<li class="c-toc__item c-toc__item--${item.depth}"><a href="#${item.id}">${item.text}</a></li>`,
      )}
    </ul>
  </nav>`;
}

/** Rendered markdown (serialized by the build from the docs' hast; never config text). */
export function Prose({ markup }: { readonly markup: string }): SafeHtml {
  return html`<div class="c-prose">${trusted(markup)}</div>`;
}

export interface DocsLayoutProps {
  /** The disclosure's label on phones. */
  readonly menuLabel: string;
  readonly search: SafeHtml;
  readonly nav: SafeHtml;
  readonly title: string;
  readonly lede?: string;
  readonly toc?: SafeHtml;
  readonly children: SafeHtml;
  readonly footer?: SafeHtml;
}

export function DocsLayout({ menuLabel, search, nav, title, lede, toc, children, footer }: DocsLayoutProps): SafeHtml {
  return html`<div class="c-docs">
    <aside class="c-docs__aside">
      ${search}
      <details class="c-docs__menu" data-docs-menu>
        <summary class="c-docs__menu-label">${menuLabel}</summary>
        ${nav}
      </details>
      <div class="c-docs__nav-wide">${nav}</div>
    </aside>
    <article class="c-docs__article">
      <h1 class="c-docs__title">${title}</h1>
      ${lede === undefined ? '' : html`<p class="c-docs__lede">${lede}</p>`} ${toc ?? ''} ${children} ${footer ?? ''}
    </article>
  </div>`;
}
