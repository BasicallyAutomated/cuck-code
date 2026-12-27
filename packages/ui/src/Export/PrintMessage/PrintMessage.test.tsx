import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PrintBlock } from '../PrintBlock/PrintBlock.tsx';
import { PrintMessage } from './PrintMessage.tsx';

afterEach(cleanup);

describe('PrintMessage', () => {
  it('heads the message with its author and facts, then the text and the parts', () => {
    render(
      <PrintMessage
        author={t('exporting.file.author.assistant')}
        authorKind="assistant"
        time={t('gallery.export.sample.time')}
        meta={t('exporting.file.model', { model: 'Swift 2' })}
        parts={<PrintBlock label={t('exporting.file.sources')}>{t('gallery.export.sample.source')}</PrintBlock>}
      >
        {t('gallery.export.sample.answer')}
      </PrintMessage>,
    );
    const article = screen.getByRole('article');
    expect(screen.getByRole('heading', { level: 2, name: t('exporting.file.author.assistant') })).toBeInTheDocument();
    expect(article).toHaveTextContent(t('gallery.export.sample.time'));
    expect(article).toHaveTextContent(t('exporting.file.model', { model: 'Swift 2' }));
    expect(article).toHaveTextContent(t('gallery.export.sample.answer'));
    expect(article).toHaveTextContent(t('gallery.export.sample.source'));
  });
});
