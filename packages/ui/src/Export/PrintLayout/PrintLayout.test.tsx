import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PrintLayout } from './PrintLayout.tsx';

afterEach(cleanup);

describe('PrintLayout', () => {
  it('puts the toolbar over a labelled page holding the content', async () => {
    const user = userEvent.setup();
    const onPrint = vi.fn();
    const onBack = vi.fn();
    render(
      <PrintLayout
        label={t('gallery.export.printLayout.label')}
        toolbar={{
          back: { label: t('exporting.print.back'), onClick: onBack },
          hint: t('exporting.print.hint'),
          actions: [{ id: 'print', label: t('exporting.print.save'), icon: 'print', primary: true, onClick: onPrint }],
        }}
      >
        {t('gallery.export.sample.answer')}
      </PrintLayout>,
    );
    expect(screen.getByRole('region', { name: t('gallery.export.printLayout.label') })).toHaveTextContent(
      t('gallery.export.sample.answer'),
    );
    expect(screen.getByText(t('exporting.print.hint'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('exporting.print.save') }));
    await user.click(screen.getByRole('button', { name: t('exporting.print.back') }));
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
