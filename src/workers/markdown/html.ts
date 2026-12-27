/**
 * hast → HTML text, for output that leaves the app as a file (a document's HTML export, rendered in
 * markdown.worker) and for the static site's build (site/: docs pages). Never for the DOM: the app renders
 * hast as React elements (src/app/markdown), and HTML-string sinks stay banned there.
 *
 * Input is hast the pipeline already sanitized (or trusted, build-time hast). The serializer still escapes every
 * text node and attribute value, renders `raw` nodes as text (never as markup) and drops comments, so its output
 * holds no markup its input did not hold as elements.
 *
 * Attribute names follow hast's property names: `className` → `class` (a list joined by spaces), `htmlFor` →
 * `for`, `dataFooBar` → `data-foo-bar`, `ariaDescribedBy` → `aria-describedby`, anything else lower-cased (HTML attribute
 * names are case-insensitive). `true` renders the bare attribute; `false`, `null` and `undefined` omit it.
 */
import type { Element, Nodes, Properties } from 'hast';

/** Elements with no end tag (HTML's void elements). */
const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** Text content: `&`, `<` and `>` escaped. */
export function escapeText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** A double-quoted attribute value: `&`, `"`, `<` and `>` escaped. */
export function escapeAttribute(value: string): string {
  return escapeText(value).replaceAll('"', '&quot;');
}

const kebab = (rest: string): string => rest.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The HTML attribute name of a hast property name. */
export function attributeName(property: string): string {
  if (property === 'className') return 'class';
  if (property === 'htmlFor') return 'for';
  if (property === 'httpEquiv') return 'http-equiv';
  const data = /^data([A-Z].*)$/.exec(property);
  if (data) return `data${kebab(data[1] ?? '')}`;
  // ARIA attribute names are one lower-case word after the prefix (`ariaDescribedBy` → `aria-describedby`).
  const aria = /^aria([A-Z].*)$/.exec(property);
  if (aria) return `aria-${(aria[1] ?? '').toLowerCase()}`;
  return property.toLowerCase();
}

/** Only names HTML can carry as attributes (a property name from elsewhere never smuggles syntax in). */
const SAFE_ATTRIBUTE = /^[a-z][a-z0-9-]*$/;

function attributes(properties: Properties): string {
  let out = '';
  for (const [property, value] of Object.entries(properties)) {
    if (value === false || value === null || value === undefined) continue;
    const name = attributeName(property);
    if (!SAFE_ATTRIBUTE.test(name)) continue;
    if (value === true) {
      out += ` ${name}`;
      continue;
    }
    const text = Array.isArray(value) ? value.join(' ') : String(value);
    out += ` ${name}="${escapeAttribute(text)}"`;
  }
  return out;
}

function element(node: Element): string {
  const tag = node.tagName.toLowerCase();
  const children = (): string => node.children.map((child) => serialize(child)).join('');
  if (!SAFE_ATTRIBUTE.test(tag)) return children();
  const open = `<${tag}${attributes(node.properties)}>`;
  if (VOID_ELEMENTS.has(tag)) return open;
  return `${open}${children()}</${tag}>`;
}

/** Raw HTML as remark-rehype hands it on (`allowDangerousHtml`); not in hast's own node union. */
export interface RawNode {
  readonly type: 'raw';
  readonly value: string;
}

function serialize(node: Nodes | RawNode): string {
  switch (node.type) {
    case 'root':
      return node.children.map((child) => serialize(child)).join('');
    case 'element':
      return element(node);
    case 'text':
      return escapeText(node.value);
    case 'raw':
      // Raw HTML stays text: shown, never interpreted.
      return escapeText(node.value);
    case 'comment':
    case 'doctype':
      return '';
    default:
      return '';
  }
}

/** Serializes a hast tree (a root, an element, or any node) to HTML text. */
export function hastToHtml(node: Nodes | RawNode): string {
  return serialize(node);
}
