/**
 * The e2e `data-ui` check (tests/harness/dataUi.ts), on synthetic DOM: an interactive element passes only
 * with a stamp of the library family that renders it, so a feature cannot pass off a raw element — or a
 * non-Pressable element carrying some other component's stamp — as a library control. The real library
 * output is checked by the gallery and state e2e specs (every component × state).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_DATA_UI_QUERY, findUnstampedElements } from '../../harness/dataUi.ts';

afterEach(() => {
  document.body.replaceChildren();
});

type Attributes = Readonly<Record<string, string>>;

/** A DOM element (no HTML strings: the XSS-sink lint covers tests too). */
function h(tag: string, attributes: Attributes = {}, ...children: (Node | string)[]): Element {
  const element =
    tag === 'svg' ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

const mount = (...nodes: Element[]): void => {
  document.body.replaceChildren(...nodes);
};

const offenders = (): string[] => findUnstampedElements(DEFAULT_DATA_UI_QUERY);

describe('findUnstampedElements', () => {
  it('accepts every element stamped by its own library family', () => {
    mount(
      h('button', { type: 'button', 'data-ui': 'button' }, 'Send'),
      h('button', { type: 'button', role: 'switch', 'data-ui': 'switch' }, 'On'),
      h('button', { type: 'button', role: 'checkbox', 'data-ui': 'checkbox' }, 'Check'),
      h('button', { type: 'button', role: 'tab', 'data-ui': 'tab' }, 'Tab'),
      h('button', { type: 'button', role: 'menuitem', 'data-ui': 'menu-item' }, 'Item'),
      h('a', { href: '/library', 'data-ui': 'nav-item' }, 'Library'),
      h('a', { href: 'https://example.com', 'data-ui': 'link' }, 'Docs'),
      h(
        'div',
        { role: 'listbox', 'aria-label': 'List' },
        h('div', { role: 'option', 'aria-selected': 'false', 'data-ui': 'listbox-option' }, 'Row'),
      ),
      h('svg', { 'data-ui': 'icon' }),
      h('a', {}, 'no href: not a link'),
      h('select', { 'aria-label': 'Pick' }, h('option', {}, 'native options carry no role')),
    );
    expect(offenders()).toEqual([]);
  });

  it('flags raw elements and wrong-family stamps, in document order', () => {
    mount(
      h('button', { type: 'button', id: 'raw' }, 'raw'),
      h('div', { role: 'button', 'data-ui': 'scroll-area', 'aria-label': 'fake button' }),
      h('a', { href: '/x', id: 'raw-link' }, 'raw link'),
      h('a', { href: '/y', 'data-ui': 'button' }, 'button-stamped link'),
      h('div', { role: 'tab', 'data-ui': 'segment' }, 'fake tab'),
      h('div', { role: 'option', 'aria-selected': 'false' }, 'raw option'),
      h('div', { role: 'switch', 'aria-checked': 'false', 'data-ui': 'checkbox' }, 'fake switch'),
      h('svg', { id: 'inline-svg' }),
    );
    const found = offenders();
    expect(found).toHaveLength(8);
    expect(found[0]).toContain('<button#raw> "raw"');
    expect(found[1]).toContain('role=button data-ui=scroll-area');
    expect(found[2]).toContain('<a#raw-link>');
    expect(found[3]).toContain('<a data-ui=button>');
    expect(found[4]).toContain('role=tab data-ui=segment');
    expect(found[5]).toContain('role=option');
    expect(found[6]).toContain('role=switch data-ui=checkbox');
    expect(found[7]).toContain('<svg#inline-svg>');
  });

  it('exempts rendered message content', () => {
    mount(
      h(
        'div',
        { 'data-message-content': '' },
        h('a', { href: 'https://example.com' }, 'markdown link'),
        h('button', { type: 'button' }, 'in message'),
        h('svg'),
      ),
    );
    expect(offenders()).toEqual([]);
  });
});
