import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ExportFormatPicker } from './ExportFormatPicker.tsx';

afterEach(cleanup);

describe('ExportFormatPicker', () => {
  it('names the group, describes each format and reports a pick', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ExportFormatPicker
        label={t('exporting.dialog.format')}
        formats={[
          {
            id: 'markdown',
            label: t('exporting.formats.markdown.label'),
            description: t('exporting.formats.markdown.description'),
          },
          { id: 'pdf', label: t('exporting.formats.pdf.label') },
        ]}
        value="markdown"
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('radiogroup', { name: t('exporting.dialog.format') })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: t('exporting.formats.markdown.label') })).toHaveAccessibleDescription(
      t('exporting.formats.markdown.description'),
    );
    await user.click(screen.getByRole('radio', { name: t('exporting.formats.pdf.label') }));
    expect(onChange).toHaveBeenCalledWith('pdf');
  });
});
