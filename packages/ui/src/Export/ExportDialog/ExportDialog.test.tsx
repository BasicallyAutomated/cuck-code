import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ExportOptionItem, ExportDialogProps, ExportFormatSpec } from '../../types.ts';
import { ExportDialog } from './ExportDialog.tsx';

afterEach(cleanup);

type Format = 'markdown' | 'json';
const FORMATS: readonly ExportFormatSpec<Format>[] = [
  {
    id: 'markdown',
    label: t('exporting.formats.markdown.label'),
    description: t('exporting.formats.markdown.description'),
  },
  { id: 'json', label: t('exporting.formats.json.label'), description: t('exporting.formats.json.description') },
];

function Harness(props: Partial<ExportDialogProps<Format, 'thinking'>> & { readonly onSubmit: () => void }) {
  const [format, setFormat] = useState<Format>('markdown');
  const [thinking, setThinking] = useState(false);
  const options: ExportOptionItem<'thinking'>[] = [
    { id: 'thinking', label: t('exporting.options.thinking.label'), checked: thinking },
  ];
  return (
    <ExportDialog
      open
      onOpenChange={() => undefined}
      title={t('exporting.dialog.conversationTitle')}
      formatLabel={t('exporting.dialog.format')}
      formats={FORMATS}
      format={format}
      onFormatChange={setFormat}
      options={format === 'json' ? [] : options}
      optionsLabel={t('exporting.dialog.include')}
      onOptionChange={(_id, checked) => {
        setThinking(checked);
      }}
      action={{ label: t('exporting.actions.download') }}
      {...props}
    />
  );
}

describe('ExportDialog', () => {
  it('offers the formats, the options of the chosen format, and submits', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    expect(screen.getByRole('dialog', { name: t('exporting.dialog.conversationTitle') })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: t('exporting.formats.markdown.label') })).toBeChecked();
    const thinking = screen.getByRole('checkbox', { name: t('exporting.options.thinking.label') });
    await user.click(thinking);
    expect(thinking).toBeChecked();
    await user.click(screen.getByRole('radio', { name: t('exporting.formats.json.label') }));
    expect(screen.queryByRole('group', { name: t('exporting.dialog.include') })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('exporting.actions.download') }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('waits while the content loads', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} status="loading" loadingLabel={t('exporting.dialog.loading')} />);
    expect(screen.getByRole('status')).toHaveTextContent(t('exporting.dialog.loading'));
    await user.click(screen.getByRole('button', { name: t('exporting.actions.download') }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows a failure with Try again', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onSubmit = vi.fn();
    render(
      <Harness
        onSubmit={onSubmit}
        status="error"
        error={t('exporting.announce.loadFailed', { reason: t('errors.code.unknown') })}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(t('errors.code.unknown'));
    await user.click(screen.getByRole('button', { name: t('errors.retry') }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: t('exporting.actions.download') }));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
