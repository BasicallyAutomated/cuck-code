/**
 * Footnotes, rendered per BLOCK instead of per document.
 *
 * mdast-util-to-hast numbers footnote calls and appends a footnote section per conversion. Blocks are
 * converted one at a time (and streamed), so numbering and the section are document-level state kept by
 * the block builder instead:
 *  - before conversion every resolved `footnoteReference` is annotated with its document-wide number and
 *    ids (`data.footnoteCall`); the handler below just renders the annotation, and an unannotated call
 *    (no definition known yet) renders as its literal text `[^label]`, exactly like an unresolved call;
 *  - the section is a custom `footnoteSection` node that the builder renders as the document's trailing
 *    block (and, while streaming, at the end of the tail).
 * Ids are unprefixed here (`fn-1`, `fnref-<ordinal>-<j>`, `fnlabel`); the pipeline namespaces them per
 * message after sanitizing. Labels come from the remark-rehype options (`footnoteLabel`,
 * `footnoteBackLabel`), which the worker fills from the copy catalog sent in the handshake.
 */
import type { Element, ElementContent } from 'hast';
import type { FootnoteDefinition, FootnoteReference, Node as MdastNode } from 'mdast';
import type { Options as RemarkRehypeOptions } from 'remark-rehype';

export interface FootnoteCall {
  /** Document-wide footnote number (order of first reference). */
  readonly number: number;
  /** Id of this call's anchor (unprefixed). */
  readonly refId: string;
}

export interface FootnoteEntry {
  readonly number: number;
  readonly definition: FootnoteDefinition;
  /** Unprefixed ids of every call to this footnote, in document order. */
  readonly refIds: readonly string[];
}

/** Synthetic trailing node holding the referenced definitions, in number order. */
export interface FootnoteSection extends MdastNode {
  readonly type: 'footnoteSection';
  readonly entries: readonly FootnoteEntry[];
}

declare module 'mdast' {
  interface FootnoteReferenceData {
    footnoteCall?: FootnoteCall;
  }
  interface RootContentMap {
    footnoteSection: FootnoteSection;
  }
}

export const FOOTNOTE_LABEL_ID = 'fnlabel';
export const footnoteTargetId = (number: number): string => `fn-${String(number)}`;
export const footnoteRefId = (ordinal: number, index: number): string => `fnref-${String(ordinal)}-${String(index)}`;
/** `1`, or `1-2` for the second call to footnote 1 (GitHub's scheme). */
export const backrefNumber = (number: number, rereference: number): string =>
  rereference > 1 ? `${String(number)}-${String(rereference)}` : String(number);

type Handlers = NonNullable<RemarkRehypeOptions['handlers']>;
type Handler = NonNullable<Handlers['footnoteReference']>;
type State = Parameters<Handler>[0];

function footnoteReference(_state: State, node: FootnoteReference): ElementContent {
  const call = node.data?.footnoteCall;
  if (!call) return { type: 'text', value: `[^${node.label ?? node.identifier}]` };
  const number = String(call.number);
  return {
    type: 'element',
    tagName: 'sup',
    properties: {},
    children: [
      {
        type: 'element',
        tagName: 'a',
        properties: {
          href: `#${footnoteTargetId(call.number)}`,
          id: call.refId,
          dataFootnoteRef: true,
          dataFootnoteNumber: number,
          ariaDescribedBy: [FOOTNOTE_LABEL_ID],
        },
        children: [{ type: 'text', value: number }],
      },
    ],
  };
}

function backLabel(state: State, number: number, rereference: number): string {
  const label = state.options.footnoteBackLabel;
  if (typeof label === 'function') return label(number - 1, rereference);
  return typeof label === 'string' ? label : backrefNumber(number, rereference);
}

function footnoteSection(state: State, node: FootnoteSection): Element | undefined {
  if (node.entries.length === 0) return undefined;
  const items: ElementContent[] = node.entries.map((entry) => {
    const content = state.all(entry.definition);
    const backrefs: ElementContent[] = entry.refIds.map((refId, index) => ({
      type: 'element',
      tagName: 'a',
      properties: {
        href: `#${refId}`,
        dataFootnoteBackref: true,
        dataFootnoteNumber: backrefNumber(entry.number, index + 1),
        ariaLabel: backLabel(state, entry.number, index + 1),
      },
      // footnoteBackContent is '' : the adapter renders the registry's `footnoteBack` icon instead.
      children: [],
    }));
    const last = content[content.length - 1];
    if (last?.type === 'element' && last.tagName === 'p') last.children.push(...backrefs);
    else content.push(...backrefs);
    return {
      type: 'element',
      tagName: 'li',
      properties: { id: footnoteTargetId(entry.number) },
      children: content,
    };
  });
  return {
    type: 'element',
    tagName: 'section',
    properties: { dataFootnotes: true },
    children: [
      {
        type: 'element',
        tagName: 'h2',
        properties: { id: FOOTNOTE_LABEL_ID, dataFootnoteLabel: true },
        children: [{ type: 'text', value: state.options.footnoteLabel ?? '' }],
      },
      { type: 'element', tagName: 'ol', properties: {}, children: items },
    ],
  };
}

export const footnoteHandlers: Handlers = {
  footnoteReference: footnoteReference as Handler,
  footnoteSection: footnoteSection as Handler,
};
