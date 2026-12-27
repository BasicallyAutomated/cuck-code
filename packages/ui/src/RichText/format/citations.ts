/**
 * Citations in rich text: footnote-style references to a source, as markdown footnotes whose definition is one link.
 *
 *   The EU regions grew again in 2026.[^1]
 *
 *   [^1]: [Cloud pricing, 2026](https://example.com/pricing)
 *
 * Pure and synchronous (no editor, no parser), shared by the editor's lazy chunk, the serialiser and the app:
 *  - `liftCitations(doc)`: the markdown worker keeps footnotes as raw markdown (`rawInline` / `rawBlock`); a reference
 *    whose definition is a single safe link becomes a `citation` node (`label`, `title`, `url`) and its definition
 *    block leaves the document (the serialiser writes the definitions again, after the text). Anything else (a
 *    footnote with prose, a reference without a definition) stays raw, exactly as written.
 *  - `citationDefinitions(doc)`: the definitions the serialiser appends, numbered by first reference (`[^1]`, `[^2]`…:
 *    the one normalisation, a label such as `[^smith]` becomes its number).
 *  - `citationsForExport(markdown, heading)`: an exported document's text with each reference as its number ("[1]")
 *    and a numbered "Sources" section at the end instead of footnotes.
 *  - `citationsToMarkdown(text, sources)`: a chat reply's text with its numbered markers ("[1]") and its `citation`
 *    parts as footnote citations, so the sources travel into a document.
 */
import { isRichTextSafeUrl, RICH_TEXT_NODE as N, type RichTextNodeJson } from '../../lib/rich-text.ts';

/** The citation node's type name (an inline atom of the editor's schema when citations are on). */
export const CITATION_NODE = 'citation';

/** A cited source. */
export interface CitationSourceRef {
  readonly title: string;
  readonly url: string;
}

/** A citation as the document holds it: its label (its number once serialised) and its source. */
export interface RichTextCitation extends CitationSourceRef {
  readonly label: string;
}

const REFERENCE = /^\[\^([^\]\s]+)\]$/;
const DEFINITION = /^\[\^([^\]\s]+)\]:[ \t]*\[((?:\\.|[^\\\]\n])*)\]\((<(?:\\.|[^\\>\n])*>|[^\s()<>]+)\)[ \t]*$/;
const REFERENCE_IN_TEXT = /\[\^([^\]\s]+)\](?!:)/g;

const unescape = (text: string): string => text.replace(/\\(.)/g, '$1');
const escapeTitle = (text: string): string => text.replace(/[\\[\]]/g, (char) => `\\${char}`);
const destination = (url: string): string =>
  url === '' || /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, (char) => `\\${char}`)}>` : url;

/** A footnote definition that is one safe link (`[^1]: [Title](url)`), or null. */
export function parseCitationDefinition(source: string): RichTextCitation | null {
  const match = DEFINITION.exec(source.trim());
  if (match === null) return null;
  const [, label = '', rawTitle = '', rawUrl = ''] = match;
  const url = rawUrl.startsWith('<') ? unescape(rawUrl.slice(1, -1)) : rawUrl;
  const title = unescape(rawTitle).trim();
  if (title === '' || url === '' || !isRichTextSafeUrl(url)) return null;
  return { label, title, url };
}

/** One citation's definition line, as the serialiser writes it. */
export const citationDefinitionLine = (label: string, source: CitationSourceRef): string =>
  `[^${label}]: [${escapeTitle(source.title)}](${destination(source.url)})`;

const attrOf = (node: RichTextNodeJson, name: string): string => {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : '';
};

/** A citation node's source and label. */
export const citationOf = (node: RichTextNodeJson): RichTextCitation => ({
  label: attrOf(node, 'label'),
  title: attrOf(node, 'title'),
  url: attrOf(node, 'url'),
});

function walk(node: RichTextNodeJson, visit: (node: RichTextNodeJson) => void): void {
  visit(node);
  for (const child of node.content ?? []) walk(child, visit);
}

/**
 * Labels in order of first reference → their number ("1", "2"…). `citations` are the document's citation nodes in
 * reading order.
 */
export function citationNumbers(citations: readonly RichTextCitation[]): ReadonlyMap<string, string> {
  const numbers = new Map<string, string>();
  for (const citation of citations) {
    if (!numbers.has(citation.label)) numbers.set(citation.label, String(numbers.size + 1));
  }
  return numbers;
}

/** The document's citation nodes, in reading order. */
export function documentCitations(doc: RichTextNodeJson): RichTextCitation[] {
  const out: RichTextCitation[] = [];
  walk(doc, (node) => {
    if (node.type === CITATION_NODE) out.push(citationOf(node));
  });
  return out;
}

/** The definitions to write after the text (`[^1]: [Title](url)`, one line each, by first reference); '' if none. */
export function citationDefinitions(doc: RichTextNodeJson): string {
  const citations = documentCitations(doc);
  const numbers = citationNumbers(citations);
  const written = new Set<string>();
  const lines: string[] = [];
  for (const citation of citations) {
    if (written.has(citation.label)) continue;
    written.add(citation.label);
    lines.push(citationDefinitionLine(numbers.get(citation.label) ?? citation.label, citation));
  }
  return lines.join('\n');
}

/**
 * The editor's document with its footnote citations as `citation` nodes (labels renumbered by first reference) and
 * their definitions taken out. A document without any comes back as it was (the same object).
 */
export function liftCitations<T extends RichTextNodeJson>(doc: T): T {
  const definitions = new Map<string, RichTextCitation>();
  walk(doc, (node) => {
    if (node.type !== N.rawBlock) return;
    const definition = parseCitationDefinition(attrOf(node, 'source'));
    if (definition !== null && !definitions.has(definition.label)) definitions.set(definition.label, definition);
  });
  if (definitions.size === 0) return doc;
  const referenced = new Map<string, string>();
  walk(doc, (node) => {
    if (node.type !== N.rawInline) return;
    const label = REFERENCE.exec(attrOf(node, 'source'))?.[1];
    if (label !== undefined && definitions.has(label) && !referenced.has(label)) {
      referenced.set(label, String(referenced.size + 1));
    }
  });
  if (referenced.size === 0) return doc;

  const rewrite = (node: RichTextNodeJson): RichTextNodeJson | null => {
    if (node.type === N.rawBlock) {
      const definition = parseCitationDefinition(attrOf(node, 'source'));
      return definition !== null && referenced.has(definition.label) ? null : node;
    }
    if (node.type === N.rawInline) {
      const label = REFERENCE.exec(attrOf(node, 'source'))?.[1];
      const definition = label === undefined ? undefined : definitions.get(label);
      if (label === undefined || definition === undefined) return node;
      return {
        type: CITATION_NODE,
        attrs: { label: referenced.get(label) ?? label, title: definition.title, url: definition.url },
        ...(node.marks === undefined ? {} : { marks: node.marks }),
      };
    }
    if (node.content === undefined) return node;
    const content = node.content.map(rewrite).filter((child): child is RichTextNodeJson => child !== null);
    return { ...node, content };
  };
  const lifted = rewrite(doc) as T;
  // A document is never empty (the editor needs a block).
  return (lifted.content ?? []).length === 0 ? { ...lifted, content: [{ type: N.paragraph }] } : lifted;
}

// ── markdown text helpers (export, chat) ─────────────────────────────────────────────────────────

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Calls `edit` on each run of text outside fenced code and inline code spans; returns the edited text. */
function outsideCode(markdown: string, edit: (text: string) => string): string {
  const lines = markdown.split('\n');
  let fence: string | null = null;
  return lines
    .map((line) => {
      const marker = FENCE.exec(line)?.[1];
      if (fence !== null) {
        if (marker !== undefined && marker.startsWith(fence.charAt(0)) && marker.length >= fence.length) fence = null;
        return line;
      }
      if (marker !== undefined) {
        fence = marker;
        return line;
      }
      // Inline code: the odd pieces between backtick runs are code.
      return line
        .split(/(`+[^`]*`+)/)
        .map((piece, index) => (index % 2 === 1 ? piece : edit(piece)))
        .join('');
    })
    .join('\n');
}

/** The citation definitions of markdown text (outside code), by label, and the text without them. */
function splitDefinitions(markdown: string): { readonly body: string; readonly definitions: RichTextCitation[] } {
  const definitions: RichTextCitation[] = [];
  let fence: string | null = null;
  const kept: string[] = [];
  for (const line of markdown.split('\n')) {
    const marker = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (marker !== undefined && marker.startsWith(fence.charAt(0)) && marker.length >= fence.length) fence = null;
      kept.push(line);
      continue;
    }
    if (marker !== undefined) fence = marker;
    const definition = marker === undefined ? parseCitationDefinition(line) : null;
    if (definition === null) kept.push(line);
    else definitions.push(definition);
  }
  return { body: kept.join('\n').replace(/\s+$/, ''), definitions };
}

/**
 * An exported document's markdown with its citations as a numbered "Sources" section: each reference becomes its
 * number in brackets ("[1]", by first reference) and the definitions leave the text. Other footnotes stay as they
 * are. Text without citations comes back unchanged.
 */
export function citationsForExport(markdown: string, heading: string): string {
  const { body, definitions } = splitDefinitions(markdown);
  if (definitions.length === 0) return markdown;
  const byLabel = new Map(definitions.map((definition) => [definition.label, definition]));
  const numbers = new Map<string, number>();
  const text = outsideCode(body, (piece) =>
    piece.replace(REFERENCE_IN_TEXT, (reference, label: string) => {
      if (!byLabel.has(label)) return reference;
      let number = numbers.get(label);
      if (number === undefined) {
        number = numbers.size + 1;
        numbers.set(label, number);
      }
      return `\\[${String(number)}\\]`;
    }),
  );
  // Unreferenced sources are still sources: listed after the referenced ones, in their order.
  for (const definition of definitions) {
    if (!numbers.has(definition.label)) numbers.set(definition.label, numbers.size + 1);
  }
  const ordered = [...numbers.entries()].sort((a, b) => a[1] - b[1]);
  const items = ordered.map(([label, number]) => {
    const source = byLabel.get(label) as RichTextCitation;
    return `${String(number)}. [${escapeTitle(source.title)}](${destination(source.url)})`;
  });
  return `${text}\n\n## ${heading}\n\n${items.join('\n')}`;
}

const MARKER = /(?<![\]!^\\])\[([1-9][0-9]?)\](?![([:])/g;

/**
 * A chat reply's text with its sources as footnote citations: each numbered marker ("[1]", the n-th source) becomes
 * `[^n]`, a source the text never marks is cited at the end, and the definitions follow. No sources: unchanged.
 */
export function citationsToMarkdown(text: string, sources: readonly CitationSourceRef[]): string {
  const usable = sources.filter((source) => source.title.trim() !== '' && isRichTextSafeUrl(source.url));
  if (usable.length === 0) return text;
  const cited = new Set<number>();
  const body = outsideCode(text, (piece) =>
    piece.replace(MARKER, (marker, digits: string) => {
      const index = Number(digits);
      if (index > usable.length) return marker;
      cited.add(index);
      return `[^${digits}]`;
    }),
  ).replace(/\s+$/, '');
  const uncited = usable.map((_, index) => index + 1).filter((index) => !cited.has(index));
  const tail = uncited.map((index) => `[^${String(index)}]`).join(' ');
  const definitions = usable.map((source, index) => citationDefinitionLine(String(index + 1), source));
  return `${body}${tail === '' ? '' : ` ${tail}`}\n\n${definitions.join('\n')}`;
}
