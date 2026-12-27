/**
 * Prop access for adapter components. hast-util-to-jsx-runtime hands every component the element's
 * properties (React-cased: `data-code-index`, `aria-describedby`, `className`, …) plus `children`; the
 * converter has already reduced them to the per-tag allowlist, but values still come from a worker, so
 * each read checks its type instead of trusting it.
 */
import type { ReactNode } from 'react';

export type HastProps = { readonly children?: ReactNode } & Readonly<Record<string, unknown>>;

export function stringProp(props: HastProps, name: string): string | undefined {
  const value = props[name];
  return typeof value === 'string' ? value : undefined;
}

export function numberProp(props: HastProps, name: string): number | undefined {
  const value = props[name];
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}

export function flagProp(props: HastProps, name: string): boolean {
  const value = props[name];
  return value === true || value === '' || value === 'true';
}

/** Joins class names, skipping falsy parts. */
export function cx(...parts: readonly (string | false | null | undefined)[]): string | undefined {
  const joined = parts.filter((part): part is string => typeof part === 'string' && part !== '').join(' ');
  return joined === '' ? undefined : joined;
}

/** Moves focus to an in-row anchor target (footnotes); focusing also scrolls it into view. */
export function focusAnchor(id: string | undefined): void {
  if (id === undefined || id === '') return;
  document.getElementById(id)?.focus();
}

/** `#id` → `id` (footnote hrefs are in-page fragments with worker-generated, URL-safe ids). */
export function fragmentId(href: string | undefined): string | undefined {
  return href?.startsWith('#') === true ? href.slice(1) : undefined;
}

/**
 * Task lists have no markers (`list-style: none`), and WebKit (Safari + VoiceOver, WebKitGTK) then drops
 * list semantics — item count and "list" announcement — unless the role is explicit.
 */
export function listRole(taskList: boolean): 'list' | undefined {
  return taskList ? 'list' : undefined;
}
