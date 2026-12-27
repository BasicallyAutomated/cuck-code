/**
 * What an import's failure says (2026-12-11): a file the browser
 * could not read and a dropped connection in words (en, es, pt), never the browser's own "Failed to fetch"; a server's
 * refusal as it wrote it.
 */
import { describe, expect, it } from 'vitest';
import { UNREADABLE_FILE } from '../../../../src/api/errors.ts';
import { t } from '../../../../src/copy/index.ts';
import { importFailureText } from '../../../../src/features/code/views/import/drafts.ts';

const body = (code: 'network' | 'validation', message: string) => ({ code, message, retryable: false, requestId: '' });

describe('importFailureText', () => {
  it('says an unreadable file and a dropped connection in words', () => {
    expect(importFailureText(body('validation', UNREADABLE_FILE), t)).toBe(t('code.imports.form.unreadable'));
    expect(importFailureText(body('network', 'Failed to fetch'), t)).toBe(t('code.imports.form.network'));
    expect(String(importFailureText(body('network', 'Failed to fetch'), t))).not.toContain('Failed to fetch');
  });

  it('keeps a server refusal’s own words', () => {
    expect(importFailureText(body('validation', 'The zip is bigger than 2 GB.'), t)).toBe(
      'The zip is bigger than 2 GB.',
    );
  });
});
