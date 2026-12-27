/**
 * The rich-text round trip: markdown → editor → markdown is stable on fixtures (./fixtures.ts).
 *
 *  - The parse is the markdown worker's (src/workers/markdown/editor-doc.ts, the real pipeline, in-process here).
 *  - The editor is a real Tiptap editor over the editor's own extensions (jsdom): the document goes in as the worker
 *    built it and comes out as `getJSON()`, so a node or attribute the schema drops shows up as a diff.
 *  - The serialiser is the library's (packages/ui/src/RichText/format/markdown.ts).
 * CANONICAL documents come back byte for byte; NORMALISED inputs come back as their documented form, which is itself
 * stable (docs/recipes/use-the-rich-text-editor.md › Normalisations).
 */
import { Editor, type JSONContent } from '@tiptap/core';
import { afterAll, describe, expect, it } from 'vitest';
import { RICH_TEXT_BLOCKS, RICH_TEXT_MARKS, type RichTextDocJson } from '../../../src/lib/rich-text.ts';
import { buildExtensions } from '@cuckcode/ui/internal/RichText/RichTextEditor/extensions.ts';
import { toMarkdown } from '@cuckcode/ui/internal/RichText/format/markdown.ts';
import { markdownToEditorDoc } from '../../../src/workers/markdown/editor-doc.ts';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';
import { CANONICAL, NORMALISED } from './fixtures.ts';

const pipeline = createPipeline({ footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' });

const editors: Editor[] = [];
afterAll(() => {
  for (const editor of editors) editor.destroy();
});

/** The worker's document, through a real editor and back out. */
function throughEditor(doc: RichTextDocJson): RichTextDocJson {
  const editor = new Editor({
    extensions: buildExtensions({
      marks: new Set(RICH_TEXT_MARKS),
      blocks: new Set(RICH_TEXT_BLOCKS),
      placeholder: undefined,
      taskLabel: (text) => text,
      rawLabel: 'Markdown',
      mathLabel: 'TeX',
      history: true,
    }),
    content: doc as JSONContent,
    injectCSS: false,
    enableContentCheck: true,
    onContentError: ({ error }) => {
      throw error;
    },
  });
  editors.push(editor);
  return editor.getJSON() as RichTextDocJson;
}

const viaWorker = (markdown: string): string => toMarkdown(markdownToEditorDoc(pipeline, markdown));
const viaEditor = (markdown: string): string => toMarkdown(throughEditor(markdownToEditorDoc(pipeline, markdown)));

describe('rich-text round trip: markdown → editor → markdown', () => {
  for (const [name, markdown] of Object.entries(CANONICAL)) {
    it(`keeps ${name}`, () => {
      expect(viaWorker(markdown)).toBe(markdown);
      expect(viaEditor(markdown)).toBe(markdown);
    });
  }
  for (const [name, input, output] of NORMALISED) {
    it(`normalises ${name}`, () => {
      expect(viaEditor(input)).toBe(output);
      expect(viaEditor(output)).toBe(output);
    });
  }
});
