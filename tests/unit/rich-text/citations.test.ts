/**
 * Footnote citations in rich text (packages/ui/src/RichText/format/citations.ts, the editor's `citation` node):
 *
 *  - the round trip: markdown → the worker's document → `liftCitations` → a real editor → markdown is stable, and a
 *    footnote that is not one link stays raw;
 *  - the editor draws a citation as its number, linked, with the source's title, and renumbers in reading order;
 *  - "Cite a source" is offered only with citations on;
 *  - an export's Sources section (`citationsForExport`) and a chat reply's sources (`citationsToMarkdown`).
 */
import { Editor, type JSONContent } from '@tiptap/core';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { RICH_TEXT_BLOCKS, RICH_TEXT_MARKS, type RichTextDocJson } from '../../../src/lib/rich-text.ts';
import { richTextSlashCommands, richTextToolbar } from '@cuckcode/ui/internal/RichText/RichTextEditor/commands.ts';
import { buildExtensions } from '@cuckcode/ui/internal/RichText/RichTextEditor/extensions.ts';
import {
  citationsForExport,
  citationsToMarkdown,
  liftCitations,
} from '@cuckcode/ui/internal/RichText/format/citations.ts';
import { toSafeHtml } from '@cuckcode/ui/internal/RichText/format/html.ts';
import { toMarkdown } from '@cuckcode/ui/internal/RichText/format/markdown.ts';
import type { RichTextActionContext, RichTextEditorInstance } from '@cuckcode/ui/internal/types.ts';
import { markdownToEditorDoc } from '../../../src/workers/markdown/editor-doc.ts';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';

const pipeline = createPipeline({ footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' });

const editors: Editor[] = [];
afterAll(() => {
  for (const editor of editors) editor.destroy();
});

function editorWith(doc: RichTextDocJson): Editor {
  const editor = new Editor({
    extensions: buildExtensions({
      marks: new Set(RICH_TEXT_MARKS),
      blocks: new Set(RICH_TEXT_BLOCKS),
      placeholder: undefined,
      taskLabel: (text) => text,
      rawLabel: 'Markdown',
      mathLabel: 'TeX',
      history: true,
      citationName: (number, title) => `Source ${number}: ${title}`,
    }),
    content: doc as JSONContent,
    injectCSS: false,
    enableContentCheck: true,
    onContentError: ({ error }) => {
      throw error;
    },
  });
  editors.push(editor);
  return editor;
}

const parse = (markdown: string): RichTextDocJson => liftCitations(markdownToEditorDoc(pipeline, markdown));
const viaEditor = (markdown: string): string => toMarkdown(editorWith(parse(markdown)).getJSON() as RichTextDocJson);

const CITED =
  'Prices rose in 2026.[^1] Storage fell.[^2] Again.[^1]\n\n' +
  '[^1]: [Cloud pricing, 2026](https://example.com/pricing)\n' +
  '[^2]: [Storage \\[report\\]](https://example.com/storage)';

describe('citations: the markdown round trip', () => {
  it('keeps footnote citations byte for byte', () => {
    expect(viaEditor(CITED)).toBe(CITED);
  });

  it('lifts each reference into a citation node and takes its definition out', () => {
    const doc = parse(CITED);
    const nodes = JSON.stringify(doc);
    expect(nodes).toContain('"type":"citation"');
    expect(nodes).not.toContain('rawBlock');
    expect(nodes).toContain('"title":"Storage [report]"');
  });

  it('numbers by first reference, moves the definitions to the end', () => {
    const input =
      'First.[^smith]\n\n[^smith]: [Smith](https://example.com/s)\n\nSecond.[^a] And.[^smith]\n\n[^a]: [A](https://a.example)';
    const output =
      'First.[^1]\n\nSecond.[^2] And.[^1]\n\n[^1]: [Smith](https://example.com/s)\n[^2]: [A](https://a.example)';
    expect(viaEditor(input)).toBe(output);
    expect(viaEditor(output)).toBe(output);
  });

  it('leaves a footnote that is not one link as written', () => {
    const footnote = 'Text with a note.[^1]\n\n[^1]: The note.';
    expect(liftCitations(markdownToEditorDoc(pipeline, footnote))).toEqual(markdownToEditorDoc(pipeline, footnote));
    expect(viaEditor(footnote)).toBe(footnote);
  });

  it('refuses an unsafe link (the footnote stays raw)', () => {
    const unsafe = 'Click.[^1]\n\n[^1]: [Bad](javascript:alert(1))';
    expect(JSON.stringify(parse(unsafe))).not.toContain('"type":"citation"');
  });

  it('writes a citation in HTML as its bracketed number', () => {
    expect(toSafeHtml(parse('A.[^1]\n\n[^1]: [T](https://t.example)'))).toBe('<p>A.[1]</p>');
  });
});

describe('citations: the editor', () => {
  it('draws a citation as its number, linked to the source, named by its title', () => {
    const editor = editorWith(parse(CITED));
    const sups = editor.view.dom.querySelectorAll('sup[data-citation]');
    expect(sups).toHaveLength(3);
    const first = sups[0];
    expect(first?.textContent).toBe('[1]');
    expect(first?.getAttribute('title')).toBe('Cloud pricing, 2026');
    const link = first?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/pricing');
    expect(link?.getAttribute('aria-label')).toBe('Source 1: Cloud pricing, 2026');
    expect(editor.getText()).toContain('Prices rose in 2026.[1]');
  });

  it('renumbers in reading order when a citation goes in before the others', () => {
    const editor = editorWith(parse(CITED));
    editor
      .chain()
      .insertContentAt(1, { type: 'citation', attrs: { label: '', title: 'New', url: 'https://new.example' } })
      .run();
    expect(toMarkdown(editor.getJSON() as RichTextDocJson)).toBe(
      '[^1]Prices rose in 2026.[^2] Storage fell.[^3] Again.[^2]\n\n' +
        '[^1]: [New](https://new.example)\n' +
        '[^2]: [Cloud pricing, 2026](https://example.com/pricing)\n' +
        '[^3]: [Storage \\[report\\]](https://example.com/storage)',
    );
  });

  it('gives a second citation of the same link the same number', () => {
    const editor = editorWith(parse(CITED));
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, {
      type: 'citation',
      attrs: { label: '', title: 'Storage', url: 'https://example.com/storage' },
    });
    expect(toMarkdown(editor.getJSON() as RichTextDocJson).split('\n\n')[0]).toBe(
      'Prices rose in 2026.[^1] Storage fell.[^2] Again.[^1][^2]',
    );
  });
});

describe('citations: "Cite a source"', () => {
  const context = (citations: boolean) => ({ canUploadImages: false, history: true, citations });
  const cite = richTextSlashCommands().find((command) => command.id === 'cite');
  const item = richTextToolbar().find((entry) => entry.id === 'cite');

  it('is in the "/" menu and the toolbar only with citations on', () => {
    expect(cite?.isAvailable?.(context(true))).toBe(true);
    expect(cite?.isAvailable?.(context(false))).toBe(false);
    expect(cite?.isAvailable?.({ canUploadImages: false, history: true })).toBe(false);
    const editor = {} as RichTextEditorInstance;
    expect(item?.isVisible?.(editor, context(true))).toBe(true);
    expect(item?.isVisible?.(editor, context(false))).toBe(false);
  });

  it('opens the citation dialog', () => {
    const openCitationEditor = vi.fn();
    const actions = { openCitationEditor } as unknown as RichTextActionContext;
    cite?.run(actions);
    item?.run(actions);
    expect(openCitationEditor).toHaveBeenCalledTimes(2);
  });
});

describe('citationsForExport', () => {
  it('turns references into numbers and lists the sources at the end', () => {
    expect(citationsForExport(CITED, 'Sources')).toBe(
      'Prices rose in 2026.\\[1\\] Storage fell.\\[2\\] Again.\\[1\\]\n\n' +
        '## Sources\n\n' +
        '1. [Cloud pricing, 2026](https://example.com/pricing)\n' +
        '2. [Storage \\[report\\]](https://example.com/storage)',
    );
  });

  it('leaves text without citations, other footnotes and code alone', () => {
    const plain = 'No sources here.\n\n```\n[^1]: [Not](https://a.example)\n```';
    expect(citationsForExport(plain, 'Sources')).toBe(plain);
    const mixed = 'A.[^1] B.[^n] `[^1]`\n\n[^1]: [T](https://t.example)\n[^n]: A plain note.';
    expect(citationsForExport(mixed, 'Sources')).toBe(
      'A.\\[1\\] B.[^n] `[^1]`\n\n[^n]: A plain note.\n\n## Sources\n\n1. [T](https://t.example)',
    );
  });
});

describe('citationsToMarkdown', () => {
  const sources = [
    { title: 'Pricing', url: 'https://example.com/pricing' },
    { title: 'Storage', url: 'https://example.com/storage' },
    { title: 'Unused', url: 'https://example.com/unused' },
  ];

  it('makes markers footnote citations and cites the unmarked sources at the end', () => {
    expect(citationsToMarkdown('Prices rose [1] while storage fell [2].', sources)).toBe(
      'Prices rose [^1] while storage fell [^2]. [^3]\n\n' +
        '[^1]: [Pricing](https://example.com/pricing)\n' +
        '[^2]: [Storage](https://example.com/storage)\n' +
        '[^3]: [Unused](https://example.com/unused)',
    );
  });

  it('leaves links, out-of-range numbers and code as written', () => {
    const one = [{ title: 'Pricing', url: 'https://example.com/pricing' }];
    expect(citationsToMarkdown('See [1](https://x.example), [7] and `a[1]`; cited [1].', one)).toBe(
      'See [1](https://x.example), [7] and `a[1]`; cited [^1].\n\n[^1]: [Pricing](https://example.com/pricing)',
    );
  });

  it('changes nothing without usable sources', () => {
    expect(citationsToMarkdown('Text [1].', [])).toBe('Text [1].');
    expect(citationsToMarkdown('Text [1].', [{ title: 'Bad', url: 'javascript:alert(1)' }])).toBe('Text [1].');
  });

  it('round-trips into a document as citations', () => {
    const markdown = citationsToMarkdown('Prices rose [1].', sources.slice(0, 1));
    expect(viaEditor(markdown)).toBe(markdown);
  });
});
