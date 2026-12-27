import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PrintPage } from './PrintPage.tsx';

afterEach(cleanup);

describe('PrintPage', () => {
  it('is a region named by its label', () => {
    render(<PrintPage label={t('gallery.export.printPage.label')}>{t('gallery.export.sample.answer')}</PrintPage>);
    expect(screen.getByRole('region', { name: t('gallery.export.printPage.label') })).toHaveTextContent(
      t('gallery.export.sample.answer'),
    );
  });
});
