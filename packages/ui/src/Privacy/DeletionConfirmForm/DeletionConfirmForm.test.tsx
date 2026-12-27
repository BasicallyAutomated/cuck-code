import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { DeletionConfirmForm } from './DeletionConfirmForm.tsx';

afterEach(cleanup);

const PHRASE = t('gallery.privacy.deletionConfirmForm.phrase');

function Harness({ onSubmit, disabled, error }: { onSubmit: () => void; disabled?: boolean; error?: boolean }) {
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  return (
    <DeletionConfirmForm
      label={t('gallery.privacy.deletionConfirmForm.label')}
      phrase={PHRASE}
      typed={typed}
      onTypedChange={setTyped}
      password={password}
      onPasswordChange={setPassword}
      submitLabel={t('gallery.privacy.deletionConfirmForm.submit')}
      onSubmit={onSubmit}
      disabled={disabled ?? false}
      {...(error === true ? { error: t('gallery.privacy.deletionConfirmForm.error') } : {})}
    />
  );
}

describe('DeletionConfirmForm', () => {
  it('refuses to submit until the password and the exact phrase are given, saying why', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const submit = screen.getByRole('button', { name: t('gallery.privacy.deletionConfirmForm.submit') });
    await user.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText(t('ui.deletionConfirmForm.passwordMissing')).length).toBeGreaterThan(0);
    await user.type(
      screen.getByLabelText(t('ui.deletionConfirmForm.password'), { selector: 'input', exact: false }),
      'secret',
    );
    await user.type(
      screen.getByRole('textbox', { name: t('ui.deletionConfirmForm.phraseLabel', { phrase: PHRASE }) }),
      'delete',
    );
    await user.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(
      screen.getByRole('textbox', { name: t('ui.deletionConfirmForm.phraseLabel', { phrase: PHRASE }) }),
      PHRASE.slice('delete'.length),
    );
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('disabled while something blocks; a server error shows on the password', () => {
    render(<Harness onSubmit={vi.fn()} disabled error />);
    expect(screen.getByRole('button', { name: t('gallery.privacy.deletionConfirmForm.submit') })).toBeDisabled();
    expect(screen.getByText(t('gallery.privacy.deletionConfirmForm.error'))).toBeInTheDocument();
  });

  it('without an inline password (a server-side re-authentication gate): only the phrase, the error as a callout', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function Gated() {
      const [typed, setTyped] = useState('');
      return (
        <DeletionConfirmForm
          label={t('gallery.privacy.deletionConfirmForm.label')}
          phrase={PHRASE}
          typed={typed}
          onTypedChange={setTyped}
          submitLabel={t('gallery.privacy.deletionConfirmForm.submit')}
          onSubmit={onSubmit}
          error={t('gallery.privacy.deletionConfirmForm.error')}
        />
      );
    }
    render(<Gated />);
    expect(screen.queryByLabelText(t('ui.deletionConfirmForm.password'), { exact: false })).toBeNull();
    expect(screen.getByText(t('gallery.privacy.deletionConfirmForm.error'))).toBeInTheDocument();
    await user.type(
      screen.getByRole('textbox', { name: t('ui.deletionConfirmForm.phraseLabel', { phrase: PHRASE }) }),
      PHRASE,
    );
    await user.click(screen.getByRole('button', { name: t('gallery.privacy.deletionConfirmForm.submit') }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });
});
