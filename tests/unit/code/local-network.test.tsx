/**
 * Settings › Open on my network (A1.20) over a fake `Platform.localEngine`: off by default with the warning always on
 * screen, a password (or an explicit, confirmed skip) is needed to turn it on, a short or mismatched password is
 * refused before anything is sent, and the web app says it is a desktop feature. L.17: the network picker lists every
 * interface with a Docker or WSL bridge marked, no password shows the strong recommendation (and nothing else
 * changes), and a page turned off by a network change says so. L.17 TLS: the page is HTTPS, with a QR code of its
 * address and the certificate's fingerprint to check; plain HTTP only after a confirm, and then its warning. The
 * password row says where the password came from, and a served instance says how to reset a forgotten one. On the
 * served page itself (2026-11-19), a small Password card replaces the desktop-only notice: current, new and
 * confirm, checked before anything is sent, then the success message (negative control: a plain web page, with no
 * `Platform.lanPage`, still shows only the notice).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { NetworkSection } from '../../../src/app/code/local/NetworkSection.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import { LAN_STATUS_MOCKS } from '../../../src/mocks/local-network.mock.ts';
import type { LanStatus, PlatformLanPage, PlatformLocalEngine } from '../../../src/platform/index.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

afterEach(cleanup);

const OFF: LanStatus = LAN_STATUS_MOCKS.off;
const ON: LanStatus = LAN_STATUS_MOCKS.onWithPassword;

function fakeEngine(initial: LanStatus = OFF) {
  let current = initial;
  const lan = vi.fn<PlatformLocalEngine['lan']>((patch) => {
    if (patch?.enabled === true) {
      current = patch.skipPassword === true ? LAN_STATUS_MOCKS.onWithoutPassword : ON;
    } else if (patch?.interface !== undefined) current = { ...current, interface: patch.interface };
    else if (patch?.plainHttp === true) current = LAN_STATUS_MOCKS.plainHttpForced;
    else if (patch?.plainHttp === false) current = ON;
    return Promise.resolve(current);
  });
  return { endpoint: () => Promise.reject(new Error('unused')), lan } satisfies PlatformLocalEngine;
}

function renderSection(localEngine?: PlatformLocalEngine, lanPage?: PlatformLanPage) {
  const overrides = { ...(localEngine ? { localEngine } : {}), ...(lanPage ? { lanPage } : {}) };
  render(
    <TestProviders services={createTestServices({ platform: createFakePlatform(overrides) })}>
      <NetworkSection />
    </TestProviders>,
  );
}

describe('Settings › Open on my network', () => {
  it('is contributed to the settings dialog', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).toContain('shell-local-network');
  });

  it('says it is a desktop feature on the web', () => {
    renderSection();
    expect(screen.getByText(t('localMode.network.notHere'))).toBeTruthy();
  });

  it('is off by default and always says anyone on the Wi-Fi can open it', async () => {
    const engine = fakeEngine();
    renderSection(engine);
    expect(await screen.findByText(t('localMode.network.off'))).toBeTruthy();
    expect(screen.getByText(t('localMode.network.warning'))).toBeTruthy();
    expect(engine.lan).toHaveBeenCalledWith();
  });

  it('turns on with a password, after checking length and match locally', async () => {
    const engine = fakeEngine();
    renderSection(engine);
    await userEvent.click(await screen.findByRole('switch', { name: t('localMode.network.switchLabel') }));
    const [password, repeat] = await screen.findAllByLabelText(/password/i, { selector: 'input' });
    await userEvent.type(password as HTMLElement, 'short');
    await userEvent.type(repeat as HTMLElement, 'short');
    await userEvent.click(screen.getByRole('button', { name: t('localMode.network.dialog.submit') }));
    expect((await screen.findAllByText(t('localMode.network.dialog.tooShort'))).length).toBeGreaterThan(0);
    expect(engine.lan).toHaveBeenCalledTimes(1); // only the initial read: nothing was sent

    await userEvent.clear(password as HTMLElement);
    await userEvent.type(password as HTMLElement, 'a-good-password');
    await userEvent.click(screen.getByRole('button', { name: t('localMode.network.dialog.submit') }));
    expect((await screen.findAllByText(t('localMode.network.dialog.mismatch'))).length).toBeGreaterThan(0);

    await userEvent.clear(repeat as HTMLElement);
    await userEvent.type(repeat as HTMLElement, 'a-good-password');
    await userEvent.click(screen.getByRole('button', { name: t('localMode.network.dialog.submit') }));
    await waitFor(() => {
      expect(engine.lan).toHaveBeenCalledWith({ enabled: true, password: 'a-good-password' });
    });
    expect(await screen.findByText(t('localMode.network.on', { url: ON.url ?? '' }))).toBeTruthy();
  });

  it('skipping the password needs a confirmation that recommends against it', async () => {
    const engine = fakeEngine();
    renderSection(engine);
    await userEvent.click(await screen.findByRole('switch', { name: t('localMode.network.switchLabel') }));
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.network.dialog.skip') }));
    expect(await screen.findByText(t('localMode.network.skipConfirm.description'))).toBeTruthy();
    expect(engine.lan).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: t('localMode.network.skipConfirm.confirm') }));
    await waitFor(() => {
      expect(engine.lan).toHaveBeenCalledWith({ enabled: true, skipPassword: true });
    });
    expect(await screen.findByText(t('localMode.network.noPassword'))).toBeTruthy();
  });

  it('lists every interface, marks the Docker and WSL bridges, and sends the one picked', async () => {
    const engine = fakeEngine();
    renderSection(engine);
    const group = await screen.findByRole('radiogroup', { name: t('localMode.network.interface.label') });
    expect(group).toBeTruthy();
    expect(screen.getAllByText(t('localMode.network.interface.virtual'))).toHaveLength(2);
    // Nothing is picked for the person on this machine's list until the engine says so.
    for (const radio of screen.getAllByRole('radio')) expect(radio.getAttribute('aria-checked')).not.toBe('true');
    await userEvent.click(
      screen.getByRole('radio', {
        name: t('localMode.network.interface.option', { name: 'eth0', address: '10.10.1.20' }),
      }),
    );
    await waitFor(() => {
      expect(engine.lan).toHaveBeenCalledWith({ interface: 'eth0' });
    });
  });

  it('with no password, strongly recommends one (and still serves)', async () => {
    renderSection(fakeEngine(LAN_STATUS_MOCKS.onWithoutPassword));
    expect(await screen.findByText(t('localMode.network.noPasswordWarning'))).toBeTruthy();
    expect(screen.queryByText(t('localMode.network.plainHttp'))).toBeNull();
    expect(screen.getByText(t('localMode.network.on', { url: 'https://10.10.1.20:47800' }))).toBeTruthy();
  });

  it('is HTTPS: a QR code of the address, and the fingerprint a phone checks', async () => {
    renderSection(fakeEngine(ON));
    const url = ON.url ?? '';
    expect(await screen.findByRole('img', { name: t('localMode.network.tls.qrLabel', { url }) })).toBeTruthy();
    expect(screen.getByText(t('localMode.network.tls.check'))).toBeTruthy();
    expect(screen.getByDisplayValue(ON.fingerprint ?? '-')).toBeTruthy();
    expect(screen.queryByText(t('localMode.network.plainHttp'))).toBeNull();
  });

  it('forces plain HTTP only after a confirm, then warns that the password crosses in clear', async () => {
    const engine = fakeEngine(ON);
    renderSection(engine);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.network.tls.usePlainHttp') }));
    expect(await screen.findByText(t('localMode.network.tls.plainConfirm.description'))).toBeTruthy();
    expect(engine.lan).not.toHaveBeenCalledWith({ plainHttp: true });
    await userEvent.click(screen.getByRole('button', { name: t('localMode.network.tls.plainConfirm.confirm') }));
    await waitFor(() => {
      expect(engine.lan).toHaveBeenCalledWith({ plainHttp: true });
    });
    expect(await screen.findByText(t('localMode.network.plainHttp'))).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.network.tls.backToHttps') }));
    await waitFor(() => {
      expect(engine.lan).toHaveBeenCalledWith({ plainHttp: false });
    });
  });

  it('says where the password came from; a served instance also says how to reset a forgotten one', async () => {
    renderSection(fakeEngine(LAN_STATUS_MOCKS.servedStartup));
    expect(await screen.findByText(t('localMode.network.passwordSource.startup'))).toBeTruthy();
    expect(screen.getByText(t('localMode.network.servedReset'))).toBeTruthy();
    expect(screen.queryByText(t('localMode.network.passwordSource.app'))).toBeNull();
    cleanup();
    // The desktop app's own page (not served): set here, and no reset line.
    renderSection(fakeEngine(ON));
    expect(await screen.findByText(t('localMode.network.passwordSource.app'))).toBeTruthy();
    expect(screen.queryByText(t('localMode.network.servedReset'))).toBeNull();
    expect(screen.queryByText(t('localMode.network.passwordSource.startup'))).toBeNull();
  });

  it('says it turned off when the computer moved to another network', async () => {
    renderSection(fakeEngine(LAN_STATUS_MOCKS.networkChanged));
    expect(await screen.findByText(t('localMode.network.problem.network-changed'))).toBeTruthy();
    expect(screen.queryByText(t('localMode.network.noPasswordWarning'))).toBeNull();
  });

  it('says when there is no network to share on', async () => {
    renderSection(fakeEngine(LAN_STATUS_MOCKS.noNetwork));
    expect(await screen.findByText(t('localMode.network.interface.none'))).toBeTruthy();
  });
});

describe('Settings › Open on my network, on the served page', () => {
  const page = (answer: () => Promise<{ readonly signedOut: number }> = () => Promise.resolve({ signedOut: 2 })) => {
    const changePassword = vi.fn<PlatformLanPage['changePassword']>(answer);
    return { changePassword } satisfies PlatformLanPage;
  };
  // A field's label may carry its required marker after the words.
  const labelled = (text: string) => screen.getByLabelText(new RegExp(`^${text}`), { selector: 'input' });
  const fields = () => ({
    current: labelled(t('localMode.network.page.current')),
    password: labelled(t('localMode.network.page.password')),
    confirm: labelled(t('localMode.network.dialog.confirm')),
  });
  const submit = () => userEvent.click(screen.getByRole('button', { name: t('localMode.network.page.submit') }));

  it('shows the Password card in place of the desktop-only notice (control: a plain web page shows the notice)', () => {
    renderSection(undefined, page());
    expect(screen.getByRole('heading', { name: t('localMode.network.page.title') })).toBeTruthy();
    expect(screen.queryByText(t('localMode.network.notHere'))).toBeNull();
    // Nothing else of the door: no switch, no network picker, no way to remove the password.
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByText(t('localMode.network.removePassword'))).toBeNull();
    cleanup();
    renderSection();
    expect(screen.getByText(t('localMode.network.notHere'))).toBeTruthy();
    expect(screen.queryByRole('heading', { name: t('localMode.network.page.title') })).toBeNull();
  });

  it('checks the fields before anything is sent', async () => {
    const lanPage = page();
    renderSection(undefined, lanPage);
    await submit();
    expect((await screen.findAllByText(t('localMode.network.page.currentMissing'))).length).toBeGreaterThan(0);
    const { current, password, confirm } = fields();
    await userEvent.type(current, 'the-old-password');
    await userEvent.type(password, 'short');
    await submit();
    expect((await screen.findAllByText(t('localMode.network.page.refused.password-length'))).length).toBeGreaterThan(0);
    await userEvent.clear(password);
    await userEvent.type(password, 'a-new-password');
    await userEvent.type(confirm, 'a-new-passwordX');
    await submit();
    expect((await screen.findAllByText(t('localMode.network.page.refused.mismatch'))).length).toBeGreaterThan(0);
    expect(lanPage.changePassword).not.toHaveBeenCalled();
  });

  it('sends current, new and confirm, then says other browsers were signed out', async () => {
    const lanPage = page();
    renderSection(undefined, lanPage);
    const { current, password, confirm } = fields();
    await userEvent.type(current, 'the-old-password');
    await userEvent.type(password, 'a-new-password');
    await userEvent.type(confirm, 'a-new-password');
    await submit();
    await waitFor(() => {
      expect(lanPage.changePassword).toHaveBeenCalledWith({
        current: 'the-old-password',
        password: 'a-new-password',
        confirm: 'a-new-password',
      });
    });
    expect(await screen.findByText(t('localMode.network.page.changed'))).toBeTruthy();
    expect(t('localMode.network.page.changed')).toBe('Changed. Other signed-in browsers were signed out.');
    expect((fields().current as HTMLInputElement).value).toBe('');
  });

  it('says a wrong current password at its field, and a lockout above the form', async () => {
    let refusal = 'wrong-password';
    const lanPage = page(() => Promise.reject(new Error(refusal)));
    renderSection(undefined, lanPage);
    const { current, password, confirm } = fields();
    await userEvent.type(current, 'not-the-password');
    await userEvent.type(password, 'a-new-password');
    await userEvent.type(confirm, 'a-new-password');
    await submit();
    expect((await screen.findAllByText(t('localMode.network.page.refused.wrong-password'))).length).toBeGreaterThan(0);
    expect(screen.queryByText(t('localMode.network.page.changed'))).toBeNull();
    refusal = 'locked';
    await submit();
    expect(await screen.findByText(t('localMode.network.page.refused.locked'))).toBeTruthy();
  });
});
