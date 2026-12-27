/**
 * The editor's schema builds from any subset of marks and blocks (`marks` / `blocks` props): a mark that names another
 * in its rules (inline code excludes math) must not break when the other is left out (mail compose has no math).
 */
import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { RICH_TEXT_BLOCKS, RICH_TEXT_MARKS, type RichTextMarkName } from '../../../src/lib/rich-text.ts';
import { buildExtensions } from '@cuckcode/ui/internal/RichText/RichTextEditor/extensions.ts';

const schemaWith = (marks: readonly RichTextMarkName[]) =>
  getSchema(
    buildExtensions({
      marks: new Set(marks),
      blocks: new Set(RICH_TEXT_BLOCKS),
      placeholder: undefined,
      taskLabel: (text) => text,
      rawLabel: 'raw',
      mathLabel: 'TeX',
      history: false,
    }),
  );

describe('rich-text schema subsets', () => {
  it('builds with every mark, and with code but no math', () => {
    expect(Object.keys(schemaWith(RICH_TEXT_MARKS).marks)).toContain('math');
    const mail = schemaWith(['bold', 'italic', 'strike', 'code', 'link']);
    expect(Object.keys(mail.marks)).toEqual(expect.arrayContaining(['code', 'link']));
    expect(mail.marks['math']).toBeUndefined();
  });
});
