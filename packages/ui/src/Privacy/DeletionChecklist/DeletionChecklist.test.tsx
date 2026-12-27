import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { DeletionChecklist } from './DeletionChecklist.tsx';

afterEach(cleanup);

describe('DeletionChecklist', () => {
  it('two lists named by their headings; kept items carry their reason', () => {
    render(
      <DeletionChecklist
        deleted={[{ id: 'p', label: t('gallery.privacy.deletionChecklist.profile') }]}
        retained={[
          {
            id: 'i',
            label: t('gallery.privacy.deletionChecklist.invoices'),
            detail: t('gallery.privacy.deletionChecklist.invoicesDetail'),
          },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { level: 4, name: t('ui.deletionChecklist.deleted') })).toBeInTheDocument();
    const kept = screen.getByRole('list', { name: t('ui.deletionChecklist.retained') });
    expect(kept).toHaveTextContent(t('gallery.privacy.deletionChecklist.invoicesDetail'));
  });

  it('an empty list is left out', () => {
    render(
      <DeletionChecklist
        deleted={[{ id: 'p', label: t('gallery.privacy.deletionChecklist.profile') }]}
        retained={[]}
      />,
    );
    expect(screen.queryByRole('heading', { name: t('ui.deletionChecklist.retained') })).toBeNull();
  });
});
