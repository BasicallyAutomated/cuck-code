/**
 * Settings › Your password (accounts phase 2f; src/app/accounts/PasswordSection.tsx): it checks the form first (the
 * current password, then 8 to 200 characters typed twice) and sends nothing until it holds; then exactly
 * `{ current, password }`, empties the form and says so; a wrong current password (403) is said by its field, and any
 * other refusal by the catalog's sentence for its code.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PasswordSection } from '../../../src/app/accounts/PasswordSection.tsx';
import { t } from '../../../src/copy/index.ts';
import { fakeApi, field, refusal, renderWith } from './harness.tsx';

const kit = vi.hoisted(() => ({ toast: { show: vi.fn() } }));
vi.mock('@cuckcode/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cuckcode/ui')>()),
  useToast: () => kit.toast,
}));

afterEach(() => {
  cleanup();
  kit.toast.show.mockClear();
});

function renderPassword(changeOwnPassword: () => Promise<{ readonly done: true }>) {
  const fake = fakeApi({ changeOwnPassword });
  renderWith(<PasswordSection />, fake.api);
  return fake.spies.changeOwnPassword;
}

async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string, again = next) {
  if (current !== '') await user.type(field(t('accounts.password.current')), current);
  if (next !== '') await user.type(field(t('accounts.password.password')), next);
  if (again !== '') await user.type(field(t('accounts.password.confirm')), again);
  await user.click(screen.getByRole('button', { name: t('accounts.password.submit') }));
}

describe('Settings › Your password', () => {
  it('checks the form first and sends nothing until it holds', async () => {
    const user = userEvent.setup();
    const change = renderPassword(() => Promise.resolve({ done: true }));
    await fill(user, '', 'short');
    expect((await screen.findAllByText(t('accounts.errors.currentMissing'))).length).toBeGreaterThan(0);
    expect(screen.getAllByText(t('accounts.errors.passwordLength')).length).toBeGreaterThan(0);
    await user.clear(field(t('accounts.password.password')));
    await user.clear(field(t('accounts.password.confirm')));
    await fill(user, 'the old one', 'a new long phrase', 'a different phrase');
    expect((await screen.findAllByText(t('accounts.errors.mismatch'))).length).toBeGreaterThan(0);
    expect(change).not.toHaveBeenCalled();
  });

  it('sends the current and the new password, then empties the form and says so', async () => {
    const user = userEvent.setup();
    const change = renderPassword(() => Promise.resolve({ done: true }));
    await fill(user, 'the old one', 'a new long phrase');
    await waitFor(() => {
      expect(change).toHaveBeenCalledWith({ current: 'the old one', password: 'a new long phrase' });
    });
    await waitFor(() => {
      expect(field(t('accounts.password.current'))).toHaveValue('');
    });
    expect(field(t('accounts.password.password'))).toHaveValue('');
    expect(kit.toast.show).toHaveBeenCalledWith({ tone: 'success', title: t('accounts.password.changed') });
  });

  it('says by its field when the current password is not right', async () => {
    const user = userEvent.setup();
    renderPassword(() => Promise.reject(refusal('forbidden')));
    await fill(user, 'not it', 'a new long phrase');
    expect((await screen.findAllByText(t('accounts.password.wrongCurrent'))).length).toBeGreaterThan(0);
    expect(screen.queryByText(t('errors.code.forbidden'))).toBeNull();
  });

  it('any other refusal shows the catalog’s sentence for its code', async () => {
    const user = userEvent.setup();
    renderPassword(() => Promise.reject(refusal('rate_limited')));
    await fill(user, 'the old one', 'a new long phrase');
    expect(await screen.findByText(t('errors.code.rate_limited'))).toBeInTheDocument();
    expect(screen.getByText(t('accounts.password.failed'))).toBeInTheDocument();
  });
});
