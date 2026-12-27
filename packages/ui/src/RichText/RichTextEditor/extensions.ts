/**
 * The rich-text editor's schema and behaviour as Tiptap extensions, built from the editor's typed configuration
 * (which marks and blocks are on). Only Tiptap's open-source packages (MIT, `@tiptap/*`): Tiptap Pro extensions are
 * banned by `pnpm check:licenses` (config/licenses.ts › PACKAGE_RULES).
 *
 * CSP (`style-src 'self'`, config/csp.ts): nothing here writes a `style` attribute or a `<style>` element.
 *  - The editor is created with `injectCSS: false`; its look is RichTextEditor.module.css (brand tokens).
 *  - Tables render as `<table><tbody>` (no column-width `<colgroup>`, no `min-width` style, no resizing), and a
 *    cell's alignment is `data-align`, drawn by the stylesheet.
 *  - Headings render two levels down (`#` → `h3`, like the markdown preview: the page owns `h1`), with their
 *    document level in `data-level`, which the parse rule reads back, so copy and paste inside the editor keeps it.
 *  - Images never get a remote `src`: the node view (./node-views.ts) shows a placeholder and loads the picture
 *    through the caller's `images.load` as a `blob:` URL (CSP `img-src 'self' data: blob:`).
 */
import {
  Mark,
  Node,
  markInputRule,
  mergeAttributes,
  textblockTypeInputRule,
  type AnyExtension,
  type NodeViewRenderer,
} from '@tiptap/core';
import { Blockquote } from '@tiptap/extension-blockquote';
import { Bold } from '@tiptap/extension-bold';
import { Code } from '@tiptap/extension-code';
import { CodeBlock } from '@tiptap/extension-code-block';
import { Document } from '@tiptap/extension-document';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Heading } from '@tiptap/extension-heading';
import { HorizontalRule } from '@tiptap/extension-horizontal-rule';
import { Italic } from '@tiptap/extension-italic';
import { Link } from '@tiptap/extension-link';
import { BulletList, ListItem, ListKeymap, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Strike } from '@tiptap/extension-strike';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Text } from '@tiptap/extension-text';
import { Dropcursor, Gapcursor, Placeholder, UndoRedo } from '@tiptap/extensions';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { isRichTextSafeUrl, type RichTextBlockName, type RichTextMarkName } from '../../lib/rich-text.ts';
import { CITATION_NODE } from '../format/citations.ts';

export interface SchemaConfig {
  readonly marks: ReadonlySet<RichTextMarkName>;
  readonly blocks: ReadonlySet<RichTextBlockName>;
  /** Shown in the empty editor. */
  readonly placeholder: string | undefined;
  /** A task item's checkbox name, e.g. "Done: Buy milk". */
  readonly taskLabel: (text: string, checked: boolean) => string;
  /** The chip's label on markdown the editor keeps as written (raw HTML, footnotes…). */
  readonly rawLabel: string;
  /** The label on a display-math block. */
  readonly mathLabel: string;
  /** A collaboration binding owns undo history: the editor's own is left out. */
  readonly history: boolean;
  /** Draws an image (./node-views.ts); without it the image renders as its `img` (tests). */
  readonly imageView?: NodeViewRenderer;
  /** Footnote-style citations (`citation` nodes) are on: their accessible name ("Source 1: Title"). Absent: off. */
  readonly citationName?: (number: string, title: string) => string;
}

/** `#` → `h3` … `####`–`######` → `h6`: the page owns `h1` and its sections `h2` (as in the markdown preview). */
export const shiftedHeadingTag = (level: number): string => `h${String(Math.min(6, level + 2))}`;

const levelOf = (element: HTMLElement, fallback: number): number => {
  const level = Number(element.getAttribute('data-level'));
  return Number.isInteger(level) && level >= 1 && level <= 6 ? level : fallback;
};

const ShiftedHeading = Heading.extend({
  parseHTML() {
    return [1, 2, 3, 4, 5, 6].map((level) => ({
      tag: `h${String(level)}`,
      getAttrs: (element: HTMLElement) => ({ level: levelOf(element, level) }),
    }));
  },
  renderHTML({ node, HTMLAttributes }) {
    const level = Number(node.attrs['level']) || 1;
    return [shiftedHeadingTag(level), mergeAttributes(HTMLAttributes, { 'data-level': String(level) }), 0];
  },
});

/** Whether a list is tight (no blank lines between its items in markdown): kept for a stable round trip. */
const tightAttribute = {
  tight: {
    default: true,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-tight') !== 'false',
    renderHTML: (attributes: Record<string, unknown>) =>
      attributes['tight'] === false ? { 'data-tight': 'false' } : {},
  },
};

const TightBulletList = BulletList.extend({
  addAttributes() {
    return { ...this.parent?.(), ...tightAttribute };
  },
});

const TightOrderedList = OrderedList.extend({
  addAttributes() {
    return { ...this.parent?.(), ...tightAttribute };
  },
});

const TightTaskList = TaskList.extend({
  addAttributes() {
    return { ...this.parent?.(), ...tightAttribute };
  },
});

/** Alignment as a data attribute (the stylesheet aligns), never a `style` attribute. */
const alignAttribute = {
  align: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const value = element.getAttribute('data-align') ?? element.getAttribute('align') ?? element.style.textAlign;
      return value === 'left' || value === 'center' || value === 'right' ? value : null;
    },
    renderHTML: (attributes: Record<string, unknown>) =>
      typeof attributes['align'] === 'string' ? { 'data-align': attributes['align'] } : {},
  },
};

/** GFM cells hold one line of inline content: one paragraph per cell. */
const PlainTableCell = TableCell.extend({
  content: 'paragraph',
  addAttributes() {
    return { ...this.parent?.(), ...alignAttribute };
  },
});

const PlainTableHeader = TableHeader.extend({
  content: 'paragraph',
  addAttributes() {
    return { ...this.parent?.(), ...alignAttribute };
  },
});

const PlainTable = Table.extend({
  renderHTML({ HTMLAttributes }) {
    return ['table', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), ['tbody', 0]];
  },
}).configure({ resizable: false, View: null, allowTableNodeSelection: false });

/**
 * Formatting a paste carried in `style` attributes, read from the flags the paste sanitiser leaves
 * (./paste-html.ts: styles never reach the parse, the CSP would refuse them).
 */
const pasteFlag = (flag: string) => [{ tag: `[data-paste-${flag}]` }];

const PastedBold = Bold.extend({
  parseHTML() {
    return [...(this.parent?.() ?? []), ...pasteFlag('bold')];
  },
});

const PastedItalic = Italic.extend({
  parseHTML() {
    return [...(this.parent?.() ?? []), ...pasteFlag('italic')];
  },
});

const PastedStrike = Strike.extend({
  parseHTML() {
    return [...(this.parent?.() ?? []), ...pasteFlag('strike')];
  },
});

/** Inline code that may sit inside a link or emphasis (markdown allows `[`code`](url)`); only math excludes it. */
const LinkableCode = Code.extend({ excludes: 'math' });
/** The same without the math mark in the schema (an excluded mark must exist: `marks` without `math`, as in mail). */
const LinkableCodeAlone = Code.extend({ excludes: '' });

/** Inline TeX: a code-like mark (no other formatting inside), written `$…$`. Typing `$x$` makes one. */
export const MathMark = Mark.create({
  name: 'math',
  excludes: '_',
  code: true,
  inclusive: false,
  parseHTML() {
    return [{ tag: 'span[data-math]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-math': '' }), 0];
  },
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(\$(?!\s)([^$\n]+?)(?<!\s)\$)$/, type: this.type })];
  },
});

/** Display TeX: a block of plain text like a code block, written `$$ … $$`. Typing `$$ ` starts one. */
export const MathBlock = Node.create<{ readonly label: string }>({
  name: 'mathBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  addOptions() {
    return { label: '' };
  },
  parseHTML() {
    return [{ tag: 'div[data-math-block]', preserveWhitespace: 'full' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-math-block': '', 'data-label': this.options.label }),
      ['code', 0],
    ];
  },
  addInputRules() {
    return [textblockTypeInputRule({ find: /^\$\$\s$/, type: this.type })];
  },
});

/** Markdown kept exactly as written (raw HTML, footnotes, reference links): a chip, edited in the source view. */
export const RawBlock = Node.create<{ readonly label: string }>({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  selectable: true,
  addOptions() {
    return { label: '' };
  },
  addAttributes() {
    return {
      source: {
        default: '',
        parseHTML: (element: HTMLElement) => element.textContent,
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'pre[data-raw]', preserveWhitespace: 'full' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'pre',
      mergeAttributes(HTMLAttributes, { 'data-raw': '', 'data-label': this.options.label }),
      String(node.attrs['source'] ?? ''),
    ];
  },
});

export const RawInline = Node.create<{ readonly label: string }>({
  name: 'rawInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { label: '' };
  },
  addAttributes() {
    return {
      source: {
        default: '',
        parseHTML: (element: HTMLElement) => element.textContent,
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'code[data-raw-inline]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'code',
      mergeAttributes(HTMLAttributes, { 'data-raw-inline': '', title: this.options.label }),
      String(node.attrs['source'] ?? ''),
    ];
  },
});

const citationKey = new PluginKey('citationNumbers');

/**
 * A footnote-style citation (../format/citations.ts): an inline atom drawn as its number in brackets, superscript,
 * with the source's title as its tooltip (and shown beside it while it is selected) and its link (Mod+click opens
 * it, like any link in the editor). The numbers follow the reading order: after every change a citation whose label
 * is not its source's first-reference number is renumbered (citations of the same link share one).
 */
export const Citation = Node.create<{ readonly name: (number: string, title: string) => string }>({
  name: CITATION_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { name: (number: string) => number };
  },
  addAttributes() {
    return {
      label: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('data-label') ?? '' },
      title: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('data-title') ?? '' },
      url: {
        default: '',
        parseHTML: (element: HTMLElement) => {
          const href = element.querySelector('a')?.getAttribute('href') ?? '';
          return isRichTextSafeUrl(href) ? href : '';
        },
      },
    };
  },
  parseHTML() {
    return [{ tag: 'sup[data-citation]' }];
  },
  renderHTML({ node }) {
    const label = String(node.attrs['label'] ?? '');
    const title = String(node.attrs['title'] ?? '');
    const url = String(node.attrs['url'] ?? '');
    const name = this.options.name(label, title);
    const text = `[${label}]`;
    return [
      'sup',
      { 'data-citation': '', 'data-label': label, 'data-title': title, title },
      url !== '' && isRichTextSafeUrl(url)
        ? ['a', { href: url, rel: 'noopener noreferrer nofollow', 'aria-label': name }, text]
        : ['span', { 'aria-label': name }, text],
    ];
  },
  renderText({ node }) {
    return `[${String(node.attrs['label'] ?? '')}]`;
  },
  addProseMirrorPlugins() {
    const type = this.type;
    return [
      new Plugin({
        key: citationKey,
        appendTransaction: (transactions, _previous, state) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          const numbers = new Map<string, string>();
          const changes: { readonly pos: number; readonly label: string }[] = [];
          state.doc.descendants((node, pos) => {
            if (node.type !== type) return;
            const label = String(node.attrs['label'] ?? '');
            // A source is its link (pasted citations may reuse a number another source has here).
            const source = String(node.attrs['url'] ?? '') || `#${label}`;
            let number = numbers.get(source);
            if (number === undefined) {
              number = String(numbers.size + 1);
              numbers.set(source, number);
            }
            if (number !== label) changes.push({ pos, label: number });
          });
          if (changes.length === 0) return null;
          const transaction = state.tr;
          for (const change of changes) transaction.setNodeAttribute(change.pos, 'label', change.label);
          return transaction.setMeta('addToHistory', false);
        },
      }),
    ];
  },
});

/** An inline image (markdown images sit in text). Its picture comes from the node view (./node-views.ts). */
export const InlineImage = Node.create({
  name: 'image',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      title: { default: null },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'img[src]',
        getAttrs: (element: HTMLElement) => {
          const src = element.getAttribute('src') ?? '';
          return isRichTextSafeUrl(src) && !src.startsWith('data:') ? null : false;
        },
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    // Only the clipboard and the HTML output see this (in a detached document: nothing loads); on screen the node
    // view draws the image.
    return ['img', HTMLAttributes];
  },
});

/** Every Tiptap extension the configuration asks for (the caller's own `extensions` are appended after). */
export function buildExtensions(config: SchemaConfig): AnyExtension[] {
  const { marks, blocks } = config;
  const extensions: AnyExtension[] = [
    Document,
    Paragraph,
    Text,
    HardBreak.configure({ keepMarks: true }),
    Dropcursor.configure({ class: 'rich-text-drop-cursor', color: false }),
    Gapcursor,
    RawBlock.configure({ label: config.rawLabel }),
    RawInline.configure({ label: config.rawLabel }),
  ];
  if (config.history) extensions.push(UndoRedo);
  if (config.placeholder !== undefined) {
    extensions.push(Placeholder.configure({ placeholder: config.placeholder, showOnlyWhenEditable: true }));
  }
  if (marks.has('bold')) extensions.push(PastedBold);
  if (marks.has('italic')) extensions.push(PastedItalic);
  if (marks.has('strike')) extensions.push(PastedStrike);
  if (marks.has('code')) extensions.push(marks.has('math') ? LinkableCode : LinkableCodeAlone);
  if (marks.has('math')) extensions.push(MathMark);
  if (marks.has('link')) {
    extensions.push(
      Link.configure({
        openOnClick: false,
        enableClickSelection: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: 'https',
        protocols: [],
        HTMLAttributes: { target: null, rel: 'noopener noreferrer nofollow', class: null },
        isAllowedUri: (url) => isRichTextSafeUrl(url),
      }),
    );
  }
  if (blocks.has('heading')) extensions.push(ShiftedHeading.configure({ levels: [1, 2, 3, 4, 5, 6] }));
  if (blocks.has('blockquote')) extensions.push(Blockquote);
  if (blocks.has('codeBlock')) {
    extensions.push(CodeBlock.configure({ languageClassPrefix: 'language-', exitOnTripleEnter: true }));
  }
  if (blocks.has('horizontalRule')) extensions.push(HorizontalRule);
  const lists = blocks.has('bulletList') || blocks.has('orderedList');
  if (lists) extensions.push(ListItem);
  if (blocks.has('bulletList')) extensions.push(TightBulletList);
  if (blocks.has('orderedList')) extensions.push(TightOrderedList);
  if (blocks.has('taskList')) {
    extensions.push(
      TightTaskList,
      TaskItem.configure({
        nested: true,
        a11y: { checkboxLabel: (node, checked) => config.taskLabel(node.textContent, checked) },
      }),
    );
  }
  if (lists || blocks.has('taskList')) extensions.push(ListKeymap);
  if (blocks.has('table')) extensions.push(PlainTable, TableRow, PlainTableHeader, PlainTableCell);
  if (blocks.has('image')) {
    const view = config.imageView;
    extensions.push(view === undefined ? InlineImage : InlineImage.extend({ addNodeView: () => view }));
  }
  if (blocks.has('mathBlock')) extensions.push(MathBlock.configure({ label: config.mathLabel }));
  if (config.citationName !== undefined) extensions.push(Citation.configure({ name: config.citationName }));
  return extensions;
}
