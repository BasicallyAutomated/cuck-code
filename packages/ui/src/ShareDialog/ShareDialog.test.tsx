import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import { ShareDialog } from './ShareDialog.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const CHOICES = [
  {
    label: c('Access'),
    value: 'view',
    onChange: vi.fn(),
    options: [
      { value: 'view', label: c('View') },
      { value: 'continue', label: c('Continue') },
    ],
  },
];

describe('ShareDialog', () => {
  it('offers its choices and Create link while not shared', async () => {
    const onShare = vi.fn();
    render(
      <ShareDialog open onOpenChange={vi.fn()} link={null} choices={CHOICES} onShare={onShare} onRevoke={vi.fn()} />,
    );
    expect(screen.getByRole('dialog', { name: t('ui.shareDialog.title') })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Access' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.shareDialog.create') }));
    expect(onShare).toHaveBeenCalledOnce();
  });

  it('shows the link with Update and Stop sharing once shared', async () => {
    const onRevoke = vi.fn();
    const onUpdate = vi.fn();
    render(
      <ShareDialog
        open
        onOpenChange={vi.fn()}
        link={{ url: 'https://x.example/s/1' }}
        choices={CHOICES}
        onShare={vi.fn()}
        onUpdate={onUpdate}
        onRevoke={onRevoke}
      />,
    );
    expect(screen.getByRole('textbox', { name: t('ui.shareDialog.link') })).toHaveValue('https://x.example/s/1');
    await userEvent.click(screen.getByRole('button', { name: t('ui.shareDialog.update') }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.shareDialog.revoke') }));
    expect(onUpdate).toHaveBeenCalledOnce();
    expect(onRevoke).toHaveBeenCalledOnce();
  });

  it('without onUpdate, a shared link offers Stop sharing only; a refusal shows; the pending change is loading', () => {
    render(
      <ShareDialog
        open
        onOpenChange={vi.fn()}
        title={c('Share Plant care')}
        description={c('People with the link can use it.')}
        link={{ url: 'https://x.example/s/2' }}
        onShare={vi.fn()}
        onRevoke={vi.fn()}
        pending="revoke"
        error={t('errors.code.network')}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Share Plant care' })).toHaveAccessibleDescription(
      'People with the link can use it.',
    );
    expect(screen.queryByRole('button', { name: t('ui.shareDialog.update') })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('ui.shareDialog.revoke') })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(t('errors.code.network'))).toBeVisible();
  });

  it('shows a busy placeholder while the link loads', () => {
    render(<ShareDialog open onOpenChange={vi.fn()} link={undefined} onShare={vi.fn()} onRevoke={vi.fn()} />);
    expect(screen.getByRole('status', { name: t('ui.shareDialog.loading') })).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: t('ui.shareDialog.create') })).not.toBeInTheDocument();
  });
});
