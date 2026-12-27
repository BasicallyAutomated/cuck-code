import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { ReauthDialogProps } from '../../types.ts';
import { ReauthDialog } from './ReauthDialog.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

function renderDialog(overrides: Partial<ReauthDialogProps> = {}) {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    methods: ['password', 'passkey', 'totp'] as const,
    onPassword: vi.fn(),
    onCode: vi.fn(),
    onPasskey: vi.fn(),
    ...overrides,
  };
  render(<ReauthDialog {...props} />);
  return props;
}

describe('ReauthDialog', () => {
  it('asks for the password first; an empty one is a field error', async () => {
    const props = renderDialog();
    const dialog = screen.getByRole('dialog', { name: t('ui.reauthDialog.title') });
    expect(dialog).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.reauthDialog.confirm') }));
    expect(props.onPassword).not.toHaveBeenCalled();
    expect(screen.getAllByText(t('ui.reauthDialog.passwordRequired')).length).toBeGreaterThan(0);
    await userEvent.type(screen.getByLabelText(t('ui.reauthDialog.password'), { exact: false }), 'secret{Enter}');
    expect(props.onPassword).toHaveBeenCalledWith('secret');
  });

  it('switches to a passkey or an authenticator code (a full code submits by itself)', async () => {
    const props = renderDialog();
    await userEvent.click(screen.getByRole('button', { name: t('ui.reauthDialog.methods.passkey') }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.reauthDialog.usePasskey') }));
    expect(props.onPasskey).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: t('ui.reauthDialog.methods.totp') }));
    await userEvent.keyboard('{Tab}');
    await userEvent.paste('123456');
    expect(props.onCode).toHaveBeenCalledWith('123456');
  });

  it('shows a refused try and offers no choice for one way', () => {
    renderDialog({ methods: ['password'], error: c('That password isn’t right.') });
    expect(screen.getByText('That password isn’t right.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ui.reauthDialog.methods.passkey') })).not.toBeInTheDocument();
  });
});
