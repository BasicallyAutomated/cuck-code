/**
 * Settings › Sign-in methods (accounts phase 4a; src/app/accounts/SignInSection.tsx, PasswordSection.tsx): its states
 * (loading, the error with Retry), the password set or not, and each linked AutoHUB by name with its date. A person
 * with no password sets a first one with no current field, and only `{ password }` is sent; the section then shows it
 * as set. A person with one changes it with the current one. Unlink is confirmed, sends that link, keeps the answer and
 * asks the welcome inside AutoHUB again; it is disabled, with the reason, when it is the last way in.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChangeOwnPasswordRequest, SignInMethods } from '../../../src/api/contract/index.ts';
import { SignInSection } from '../../../src/app/accounts/SignInSection.tsx';
import { HubWelcomeGate } from '../../../src/app/shell/onboarding/HubWelcomeGate.tsx';
import { t } from '../../../src/copy/index.ts';
import { fakeApi, field, never, refusal, regionState, renderWith } from './harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

const kit = vi.hoisted(() => ({
  toast: { show: vi.fn() },
  confirm: vi.fn((_question: unknown) => Promise.resolve(true)),
}));
vi.mock('@cuckcode/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cuckcode/ui')>()),
  useToast: () => kit.toast,
  useConfirm: () => kit.confirm,
}));

afterEach(() => {
  cleanup();
  kit.toast.show.mockClear();
  kit.confirm.mockClear();
});

const HUB = { linkId: 'link', hubName: 'Home Lab', linkedAt: '2026-12-04T09:00:00.000Z' } as const;
/** Made at the welcome: no password, one AutoHUB. */
const WELCOMED: SignInMethods = { password: false, autohub: [{ ...HUB, origin: 'created' }] };
/** A password and one AutoHUB they linked. */
const BOTH: SignInMethods = { password: true, autohub: [{ ...HUB, origin: 'linked' }] };

const REGION = t('accounts.signIn.regionLabel');
const unlinkButton = () => screen.getByRole('button', { name: t('accounts.signIn.autohub.unlink') });

function renderSignIn<M extends Record<string, (...args: never[]) => Promise<unknown>>>(methods: M, inShell = false) {
  const fake = fakeApi(methods);
  // In the shell the section sits inside the welcome's gate (src/app/shell/onboarding/SignInGates.tsx).
  renderWith(
    inShell ? (
      <HubWelcomeGate>
        <SignInSection />
      </HubWelcomeGate>
    ) : (
      <SignInSection />
    ),
    fake.api,
  );
  return fake;
}

describe('Settings › Sign-in methods', () => {
  it('is busy while the methods load', () => {
    renderSignIn({ getMySignInMethods: () => never() });
    expect(regionState(REGION)).toBe('loading');
  });

  it('says why they failed, and Retry asks again', async () => {
    const user = userEvent.setup();
    let failing = true;
    const { spies } = renderSignIn({
      getMySignInMethods: () => (failing ? Promise.reject(refusal('unavailable')) : Promise.resolve(BOTH)),
    });
    expect(await screen.findByText(t('accounts.signIn.errorTitle'))).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole('button', { name: t('errors.retry') }));
    expect(await screen.findByText(HUB.hubName)).toBeInTheDocument();
    expect(spies.getMySignInMethods).toHaveBeenCalledTimes(2);
  });

  it('with no password: says so, and sets a first one with no current field', async () => {
    const user = userEvent.setup();
    const { spies } = renderSignIn({
      getMySignInMethods: () => Promise.resolve(WELCOMED),
      changeOwnPassword: (_body: ChangeOwnPasswordRequest) => Promise.resolve({ done: true } as const),
    });
    expect(await screen.findByText(t('accounts.signIn.password.off'))).toBeInTheDocument();
    expect(screen.getByRole('form', { name: t('accounts.password.setFormLabel') })).toBeInTheDocument();
    expect(screen.queryByLabelText(new RegExp(`^${t('accounts.password.current')}`))).toBeNull();
    await user.type(field(t('accounts.password.password')), 'a new long phrase');
    await user.type(field(t('accounts.password.confirm')), 'a new long phrase');
    await user.click(screen.getByRole('button', { name: t('accounts.password.setSubmit') }));
    await waitFor(() => {
      expect(spies.changeOwnPassword).toHaveBeenCalledTimes(1);
    });
    // Exactly the new password: no `current` key at all.
    expect(spies.changeOwnPassword.mock.calls[0]?.[0]).toStrictEqual({ password: 'a new long phrase' });
    expect(kit.toast.show).toHaveBeenCalledWith({ tone: 'success', title: t('accounts.password.set') });
    // Now it is set: the change form, and the AutoHUB may be unlinked.
    expect(await screen.findByText(t('accounts.signIn.password.on'))).toBeInTheDocument();
    expect(field(t('accounts.password.current'))).toBeInTheDocument();
    expect(unlinkButton()).toBeEnabled();
  });

  it('with a password: changes it with the current one', async () => {
    const user = userEvent.setup();
    const { spies } = renderSignIn({
      getMySignInMethods: () => Promise.resolve(BOTH),
      changeOwnPassword: () => Promise.resolve({ done: true } as const),
    });
    expect(await screen.findByText(t('accounts.signIn.password.on'))).toBeInTheDocument();
    await user.type(field(t('accounts.password.current')), 'the old one');
    await user.type(field(t('accounts.password.password')), 'a new long phrase');
    await user.type(field(t('accounts.password.confirm')), 'a new long phrase');
    await user.click(screen.getByRole('button', { name: t('accounts.password.submit') }));
    await waitFor(() => {
      expect(spies.changeOwnPassword).toHaveBeenCalledWith({ current: 'the old one', password: 'a new long phrase' });
    });
  });

  it('lists each linked AutoHUB by name with its date, and how the account was made', async () => {
    renderSignIn({ getMySignInMethods: () => Promise.resolve(WELCOMED) });
    const list = await screen.findByRole('list', { name: t('accounts.signIn.autohub.listLabel') });
    const row = within(list).getByText(HUB.hubName).closest('li') as HTMLElement;
    expect(row.querySelector(`time[datetime="${HUB.linkedAt}"]`)).not.toBeNull();
    expect(within(row).getByText(t('accounts.signIn.autohub.created'))).toBeInTheDocument();
  });

  it('the last way in: Unlink is disabled and says why', async () => {
    renderSignIn({ getMySignInMethods: () => Promise.resolve(WELCOMED) });
    const reason = await screen.findByText(t('accounts.signIn.autohub.lastWayIn'));
    expect(unlinkButton()).toBeDisabled();
    expect(unlinkButton().getAttribute('aria-describedby')?.split(' ')).toContain(reason.id);
  });

  it('unlinks once confirmed: sends that link, shows the answer and asks the welcome again', async () => {
    const user = userEvent.setup();
    const { spies } = renderSignIn(
      {
        getMySignInMethods: () => Promise.resolve(BOTH),
        unlinkMyAutohub: () => Promise.resolve({ password: true, autohub: [] }),
        getHubWelcome: () => Promise.resolve({ required: false } as const),
      },
      true,
    );
    await screen.findByText(HUB.hubName);
    expect(spies.getHubWelcome).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t('accounts.signIn.autohub.lastWayIn'))).toBeNull();
    await user.click(unlinkButton());
    expect(kit.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: t('accounts.signIn.autohub.confirm.title', { hubName: HUB.hubName }) }),
    );
    await waitFor(() => {
      expect(spies.unlinkMyAutohub).toHaveBeenCalledWith('link');
    });
    expect(await screen.findByText(t('accounts.signIn.autohub.none'))).toBeInTheDocument();
    expect(kit.toast.show).toHaveBeenCalledWith({
      tone: 'success',
      title: t('accounts.signIn.autohub.done', { hubName: HUB.hubName }),
    });
    // On the hub page the next request is a hub viewer's: the welcome is asked again.
    await waitFor(() => {
      expect(spies.getHubWelcome).toHaveBeenCalledTimes(2);
    });
  });

  it('does not unlink when the question is declined, and says a refusal', async () => {
    const user = userEvent.setup();
    const { spies } = renderSignIn({
      getMySignInMethods: () => Promise.resolve(BOTH),
      unlinkMyAutohub: () => Promise.reject(refusal('conflict')),
    });
    await screen.findByText(HUB.hubName);
    kit.confirm.mockResolvedValueOnce(false);
    await user.click(unlinkButton());
    await waitFor(() => {
      expect(kit.confirm).toHaveBeenCalledTimes(1);
    });
    expect(spies.unlinkMyAutohub).not.toHaveBeenCalled();
    await user.click(unlinkButton());
    await waitFor(() => {
      expect(kit.toast.show).toHaveBeenCalledWith({
        tone: 'danger',
        title: t('accounts.signIn.autohub.failed', { hubName: HUB.hubName }),
        description: t('errors.code.conflict'),
      });
    });
    expect(screen.getByText(HUB.hubName)).toBeInTheDocument();
  });
});
