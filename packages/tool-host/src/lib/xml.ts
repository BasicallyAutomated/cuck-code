/**
 * A minimal, non-validating XML reader for test reports (JUnit): elements, attributes, text, CDATA, comments,
 * the XML declaration, the five predefined entities and numeric references. No DTDs (refused: no entity
 * expansion, no external fetches), no namespaces beyond keeping the prefixed name.
 */
export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
  /** Concatenated text and CDATA directly inside. */
  readonly text: string;
}

const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (match, ref: string) => {
    if (ref.startsWith('#x')) return String.fromCodePoint(Number.parseInt(ref.slice(2), 16));
    if (ref.startsWith('#')) return String.fromCodePoint(Number.parseInt(ref.slice(1), 10));
    return ENTITIES[ref] ?? match;
  });
}

/** Parses a document; returns its root element, or null when it is not well-formed enough to read. */
export function parseXml(source: string): XmlElement | null {
  if (/<!DOCTYPE/i.test(source)) return null;
  interface Building {
    name: string;
    attributes: Record<string, string>;
    children: XmlElement[];
    text: string;
  }
  const stack: Building[] = [];
  let root: XmlElement | null = null;
  let i = 0;
  const finish = (node: Building): void => {
    const element: XmlElement = node;
    const parent = stack.at(-1);
    if (parent) parent.children.push(element);
    else root ??= element;
  };
  while (i < source.length) {
    const open = source.indexOf('<', i);
    const text = source.slice(i, open < 0 ? source.length : open);
    const current = stack.at(-1);
    if (current && text !== '') current.text += decodeEntities(text);
    if (open < 0) break;
    if (source.startsWith('<!--', open)) {
      const end = source.indexOf('-->', open + 4);
      if (end < 0) return null;
      i = end + 3;
    } else if (source.startsWith('<![CDATA[', open)) {
      const end = source.indexOf(']]>', open + 9);
      if (end < 0) return null;
      if (current) current.text += source.slice(open + 9, end);
      i = end + 3;
    } else if (source.startsWith('<?', open)) {
      const end = source.indexOf('?>', open + 2);
      if (end < 0) return null;
      i = end + 2;
    } else if (source.startsWith('</', open)) {
      const end = source.indexOf('>', open);
      if (end < 0) return null;
      const name = source.slice(open + 2, end).trim();
      const node = stack.pop();
      if (node?.name !== name) return null;
      finish(node);
      i = end + 1;
    } else {
      const end = source.indexOf('>', open);
      if (end < 0) return null;
      let body = source.slice(open + 1, end);
      const selfClosing = body.endsWith('/');
      if (selfClosing) body = body.slice(0, -1);
      const nameMatch = /^([^\s/>]+)/.exec(body);
      if (!nameMatch?.[1]) return null;
      const attributes: Record<string, string> = {};
      for (const match of body.slice(nameMatch[1].length).matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        const key = match[1];
        if (key !== undefined) attributes[key] = decodeEntities(match[3] ?? match[4] ?? '');
      }
      const node: Building = { name: nameMatch[1], attributes, children: [], text: '' };
      if (selfClosing) finish(node);
      else stack.push(node);
      i = end + 1;
    }
  }
  return stack.length === 0 ? root : null;
}

/** Every descendant element named `name` (document order). */
export function descendants(element: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const child of element.children) {
    if (child.name === name) out.push(child);
    out.push(...descendants(child, name));
  }
  return out;
}
