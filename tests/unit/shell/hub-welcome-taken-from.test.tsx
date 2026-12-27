/**
 * Accounts phase 5 (its walk): a person whose address already has an account made password-less from another
 * AutoHUB (`takenFrom`) is told the real path, not to link with a password they don't have: open {appName} from that
 * hub, set a password in Settings › Sign-in methods, come back and link it here. The link form stays, with their
 * address; a new account stays refused (never merged by email). An account with a password (`takenFrom` null) keeps
 * the plain sentence.
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import type { ApiClient } from '../../../src/api/index.ts';
import type { GetHubWelcomeResult } from '../../../src/api/contract/index.ts';
import { HubWelcomeGate } from '../../../src/app/shell/onboarding/HubWelcomeGate.tsx';
import { t } from '../../../src/copy/index.ts';
import type { PlatformHub } from '../../../src/platform/index.ts';
import { getHubWelcomeResultSchema } from '../../../src/api/worker/http/auth.ts';
import { HUB_WELCOMES } from '../../../src/mocks/auth.mock.ts';
import { createFakePlatform, createTestServices, TestProviders } from './harness.tsx';

afterEach(cleanup);

const HUB: PlatformHub = {
  apiBase: '/api/plugins/cuck/ui',
  csrfToken: () => null,
  refreshSession: () => Promise.resolve(true),
  pageLink: (path) => path,
  postPath: () => undefined,
  onPath: () => () => undefined,
  business: () => null,
  businessReady: () => Promise.resolve(),
  onBusiness: () => () => undefined,
  previewDoor: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
};

function renderWelcome(welcome: GetHubWelcomeResult): void {
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'getHubWelcome') return () => Promise.resolve(welcome);
      if (property === 'subscribe') return () => () => undefined;
      return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <TestProviders services={createTestServices({ api, queryClient, platform: createFakePlatform({ hub: HUB }) })}>
      <HubWelcomeGate>
        <p>the app</p>
      </HubWelcomeGate>
    </TestProviders>,
  );
}

const greeting = (name: string) =>
  screen.findByRole('heading', { level: 1, name: t('hubWelcome.title', { name }) }, { timeout: 5_000 });
const createButton = () => screen.getByRole('button', { name: t('hubWelcome.create.action') });

describe('the welcome, for an address whose account another AutoHUB made', () => {
  it('says where it is from and the path: set a password there, then link it here; the link form stays', async () => {
    const welcome = HUB_WELCOMES.takenFromHub;
    renderWelcome(welcome);
    await greeting(welcome.name);
    const path = screen.getByText(t('hubWelcome.create.takenFrom', { hub: welcome.takenFrom }));
    expect(path.textContent).toContain(welcome.takenFrom);
    expect(screen.queryByText(t('hubWelcome.create.taken', { email: welcome.email }))).toBeNull();
    expect(createButton()).toBeDisabled();
    expect(createButton().getAttribute('aria-describedby')).toBe(path.id);
    expect(screen.getByRole('form', { name: t('hubWelcome.link.formLabel') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('hubWelcome.link.action') })).toBeEnabled();
    expect(screen.getByLabelText(new RegExp(`^${t('hubWelcome.link.email')}`, 'u'))).toHaveValue(welcome.email);
  });

  it('an account with a password (`takenFrom` null) keeps the plain sentence', async () => {
    const welcome = HUB_WELCOMES.addressTaken;
    renderWelcome(welcome);
    await greeting(welcome.name);
    expect(screen.getByText(t('hubWelcome.create.taken', { email: welcome.email }))).toBeInTheDocument();
    expect(screen.queryByText(/Settings › /u)).toBeNull();
  });

  it('the sentence in English names the hub twice and where to set the password', () => {
    expect(t('hubWelcome.create.takenFrom', { hub: 'Hub A' })).toMatch(
      /^This address already has a .+ account, made from Hub A\. Open .+ from Hub A, set a password in Settings › Sign-in methods, then come back and link it here\.$/u,
    );
  });

  it('the schema: `takenFrom` is a hub’s name, null or absent; never empty', () => {
    const taken = { required: true, hubName: 'Hub B', name: 'Pat', email: 'pat@example.com', addressTaken: true };
    for (const takenFrom of ['Hub A', null])
      expect(getHubWelcomeResultSchema.safeParse({ ...taken, takenFrom }).success).toBe(true);
    expect(getHubWelcomeResultSchema.safeParse(taken).success).toBe(true);
    for (const takenFrom of ['', 7])
      expect(getHubWelcomeResultSchema.safeParse({ ...taken, takenFrom }).success).toBe(false);
  });
});
