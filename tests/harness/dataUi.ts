/**
 * Runtime proof that UI goes through the library: every interactive element and every svg outside rendered
 * message content carries the `data-ui` stamp of the library component that renders it (Pressable family,
 * LinkBase family, Icon, …). A raw `<button>`, `<a>` or inline `<svg>` in a feature therefore fails e2e even if
 * it slipped past lint — and so does a non-Pressable element dressed up as one (a `role="button"` div that
 * merely carries some other stamp, such as a scroller's `scroll-area`).
 */

/** One family of elements and the `data-ui` stamps allowed on it (null: any stamp). */
export interface DataUiRule {
  readonly selector: string;
  readonly stamps: readonly string[] | null;
}

/** Stamps of components that render through Pressable (the only `<button>`). */
export const PRESSABLE_STAMPS = [
  'pressable',
  'button',
  'icon-button',
  'composer-action',
  'nav-action',
  'avatar-button',
  'disclosure',
  'menu-item',
  'tab',
  'segment',
  'switch',
  'checkbox',
  'toast-action',
  'data-table-sort',
  'radio',
  'number-field-step',
  'combobox-trigger',
  'combobox-clear',
  'combobox-chip-remove',
  'calendar-day',
  'notification-item',
  'time-grid-slot',
  'time-grid-event',
  'month-grid-day',
  'month-grid-event',
  'agenda-event',
  'week-strip-day',
  // the coding workspace (packages/ui/src/Code): an open file's tab, a status bar item that opens something
  'editor-tab',
  'status-bar-entry',
  // the Code tab's frame (Wave 5C): a changed file's row
  'changes-list-row',
  'endpoint-row',
  'issue-row',
  'image-option',
  'push-to-talk',
  'call-control',
  'help-article-row',
  'help-category',
  'theme-option',
  'text-size-step',
  // DraggableBase (packages/ui/src/primitives): a board's card is a `role="button"` div so it can hold any layout.
  'kanban-card',
  // The mail kit: a collapsed message's line, and a TonePicker's swatches (radios).
  'mail-message-summary',
  'tone-swatch',
  // The approval kit (packages/ui/src/Approval): a queue row's title opens the request; press-and-hold approves.
  'approval-queue-open',
  'approval-hold',
  // The chat kit's composer options menu (packages/chat-ui/src/ComposerMenu): its trigger, rows, options and Back.
  'composer-menu-trigger',
  'composer-menu-row',
  'composer-menu-option',
  'composer-menu-back',
  // The chat kit's other Pressables: the line under a reply that opens its call details (ModelTrail), and the
  // composer's Send now beside a running turn (ComposerSendSlot).
  'model-trail',
  'composer-mid-turn-send',
] as const;

/** Stamps of components that render through LinkBase (the only `<a>`). */
export const LINK_STAMPS = ['link', 'nav-item', 'error-summary-link'] as const;

/**
 * Elements that must be stamped, by family. An element matching several rules is checked against the first.
 * `[role=option]` covers library listboxes (VirtualList rows); native `<option>`s carry no role attribute.
 */
export const DATA_UI_RULES: readonly DataUiRule[] = [
  { selector: 'button, [role="button"]', stamps: PRESSABLE_STAMPS },
  { selector: 'a[href], [role="link"]', stamps: LINK_STAMPS },
  { selector: '[role="tab"]', stamps: ['tab'] },
  { selector: '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]', stamps: ['menu-item'] },
  { selector: '[role="option"]', stamps: ['listbox-option', 'combobox-option'] },
  { selector: '[role="switch"]', stamps: ['switch'] },
  { selector: '[role="checkbox"]', stamps: ['checkbox'] },
  { selector: 'svg', stamps: null },
];

/** Rendered markdown (message bodies) is exempt: its elements come from the sanitized pipeline. */
export const MESSAGE_CONTENT_SELECTOR = '[data-message-content]';

/**
 * The rich-text editor's document (packages/ui/src/RichText) is exempt too: its links and headings are the person's content,
 * drawn by the editor's schema; the editor's own controls (toolbar, menus, an image's Load button) sit outside it or
 * are library components with their stamps.
 */
export const RICH_TEXT_CONTENT_SELECTOR = '[data-rich-text-content]';

export interface DataUiQuery {
  readonly rules: readonly DataUiRule[];
  readonly exempt: string;
}

/**
 * Describes each required element that lacks an allowed `data-ui` stamp and is not inside exempt content, in
 * document order. SELF-CONTAINED (runs via `page.evaluate`); also callable directly in Vitest.
 */
export function findUnstampedElements(query: DataUiQuery): string[] {
  const describe = (element: Element, stamp: string | null): string => {
    const tag = element.tagName.toLowerCase();
    const id = element.id ? `#${element.id}` : '';
    const role = element.getAttribute('role');
    const label = element.getAttribute('aria-label') ?? element.textContent.trim().slice(0, 40);
    const parent = element.parentElement;
    const parentHint = parent ? ` in ${parent.tagName.toLowerCase()}${parent.id ? `#${parent.id}` : ''}` : '';
    const stamped = stamp === null ? '' : ` data-ui=${stamp}`;
    return `<${tag}${id}${role ? ` role=${role}` : ''}${stamped}>${label ? ` "${label}"` : ''}${parentHint}`;
  };
  const offenders: string[] = [];
  const all = query.rules.map((rule) => rule.selector).join(', ');
  for (const element of document.querySelectorAll(all)) {
    if (element.closest(query.exempt)) continue;
    const rule = query.rules.find((candidate) => element.matches(candidate.selector));
    if (rule === undefined) continue;
    const stamp = element.getAttribute('data-ui');
    const allowed = stamp !== null && (rule.stamps === null || rule.stamps.includes(stamp));
    if (!allowed) offenders.push(describe(element, stamp));
  }
  return offenders;
}

/**
 * Base UI's own screen-reader dismiss controls of an open combobox list: visually hidden, unfocusable
 * `<span role="button">`s placed just before the combobox input and after the popup. No prop reaches them, so
 * the library cannot render them through Pressable or stamp them.
 */
export const BASE_UI_COMBOBOX_DISMISS_SELECTOR =
  'span[role="button"]:not([tabindex]):is([data-ui="combobox-popup"] ~ *, :has(+ [role="combobox"]))';

export const DEFAULT_DATA_UI_QUERY: DataUiQuery = {
  rules: DATA_UI_RULES,
  exempt: `${MESSAGE_CONTENT_SELECTOR}, ${RICH_TEXT_CONTENT_SELECTOR}, ${BASE_UI_COMBOBOX_DISMISS_SELECTOR}`,
};
