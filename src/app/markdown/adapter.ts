/**
 * The CLOSED components map handed to hast-util-to-jsx-runtime: one renderer per tag of the sanitize
 * allowlist. Typed `Record<AllowedTag, …>` from that allowlist, so a tag added to the schema without a
 * renderer is a compile error, and a tag outside it never gets here (the converter turns it into text
 * first) — the runtime never creates an intrinsic element from a worker-supplied tag name.
 */
import { createElement, type ComponentType } from 'react';
import { MATH_PROPERTIES, type AllowedTag, type MathTag } from '../../workers/markdown/schema.ts';
import {
  Anchor,
  Blockquote,
  DataCell,
  Deleted,
  Emphasis,
  FootnoteSection,
  HeaderCell,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Image,
  InlineCode,
  LineBreak,
  ListItem,
  OrderedList,
  Paragraph,
  Preformatted,
  Rule,
  Strong,
  Superscript,
  SyntaxSpan,
  TableBodyView,
  TableHeadView,
  TableRowView,
  TableView,
  TaskMarker,
  UnorderedList,
} from './elements.tsx';
import styles from './markdown.module.css';
import type { HastProps } from './props.ts';

/**
 * One renderer per MathML tag (src/workers/markdown/math.ts): the element itself with its allowed attributes. The
 * browser lays MathML out natively; display math scrolls on its own when it is wider than the message.
 */
function mathElement(tag: MathTag): ComponentType<HastProps> {
  const allowed = MATH_PROPERTIES[tag];
  function MathElement(props: HastProps) {
    const attributes: Record<string, string> = {};
    for (const name of allowed) {
      const value = props[name];
      if (typeof value === 'string') attributes[name] = value;
    }
    if (tag === 'math') {
      const block = attributes['display'] === 'block';
      return createElement(
        tag,
        { ...attributes, className: block ? styles['math-block'] : styles['math'] },
        props.children,
      );
    }
    return createElement(tag, attributes, props.children);
  }
  MathElement.displayName = `Math(${tag})`;
  return MathElement;
}

const mathComponents = Object.fromEntries(
  Object.keys(MATH_PROPERTIES).map((tag) => [tag, mathElement(tag as MathTag)]),
) as Readonly<Record<MathTag, ComponentType<HastProps>>>;

export type MarkdownComponents = Readonly<Record<AllowedTag, ComponentType<HastProps>>>;

export const markdownComponents: MarkdownComponents = {
  ...mathComponents,
  a: Anchor,
  blockquote: Blockquote,
  br: LineBreak,
  code: InlineCode,
  del: Deleted,
  em: Emphasis,
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  h4: Heading4,
  h5: Heading5,
  h6: Heading6,
  hr: Rule,
  img: Image,
  input: TaskMarker,
  li: ListItem,
  ol: OrderedList,
  p: Paragraph,
  pre: Preformatted,
  section: FootnoteSection,
  span: SyntaxSpan,
  strong: Strong,
  sup: Superscript,
  table: TableView,
  tbody: TableBodyView,
  td: DataCell,
  th: HeaderCell,
  thead: TableHeadView,
  tr: TableRowView,
  ul: UnorderedList,
};
