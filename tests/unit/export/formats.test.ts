/**
 * The export registries with every switch they read pinned (src/app/export/formats.ts, print-params.ts): PDF only
 * with `export.pdf`, an option only while the chat shows that part, the print view's `include` param.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  availableOptions,
  conversationFormats,
  defaultOptions,
  documentFormats,
} from '../../../src/app/export/formats.ts';
import { includeOptions, isPrintKind, printRenderKeys } from '../../../src/app/export/print-params.ts';
import { paths } from '../../../src/app/route-paths.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    export: { conversations: true, documents: true, pdf: false },
    chat: { attachments: true, citations: true, toolCalls: true, thinking: false },
  }),
);

describe('export formats', () => {
  it('offers PDF only with export.pdf', () => {
    expect(conversationFormats()).toEqual(['markdown', 'json']);
    expect(documentFormats()).toEqual(['markdown', 'html']);
    expect(conversationFormats(true)).toEqual(['markdown', 'json', 'pdf']);
    expect(documentFormats(true)).toEqual(['markdown', 'html', 'pdf']);
  });

  it('offers an option only while the chat shows that part', () => {
    expect(availableOptions()).toEqual(['metadata', 'attachments', 'citations', 'toolCalls']);
    expect(defaultOptions()).toEqual({
      metadata: true,
      attachments: true,
      citations: true,
      toolCalls: false,
      thinking: false,
    });
  });
});

describe('the print view URL', () => {
  it('round-trips the options through paths.print', () => {
    const path = paths.print('conversation', 'c 1', ['metadata', 'toolCalls']);
    expect(path).toBe('/print/conversation/c%201?include=metadata%2CtoolCalls');
    const include = new URL(path, 'https://app.example').searchParams.get('include');
    expect(includeOptions(include)).toEqual({
      metadata: true,
      attachments: false,
      citations: false,
      toolCalls: true,
      thinking: false,
    });
  });

  it('never turns on an option the chat does not offer, and defaults without the param', () => {
    expect(includeOptions('thinking').thinking).toBe(false);
    expect(includeOptions(null)).toEqual(defaultOptions());
    expect(paths.print('document', 'd-1')).toBe('/print/document/d-1');
  });

  it('knows its kinds and keys', () => {
    expect(isPrintKind('conversation')).toBe(true);
    expect(isPrintKind('file')).toBe(false);
    expect(printRenderKeys.scope('document', 'd-1')).toBe('print:document:d-1');
    expect(printRenderKeys.message('m-1')).not.toBe(printRenderKeys.document('m-1'));
  });
});
