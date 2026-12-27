/**
 * First-run onboarding's gate (src/app/shell/onboarding/OnboardingGate.tsx; accounts plan phase 1): while the engine
 * says its admin does not exist, the form stands instead of the app; it checks what it can before sending (a name,
 * an email, 8 to 200 characters typed twice); a success shows who is signed in and then opens the app with the
 * session filled in; someone finishing first (409) is said plainly and lets the app open; any other failure is said on
 * the form. A set-up machine, or an engine that cannot answer, never sees the gate.
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../../src/api/client.ts';
import type { ApiClient } from '../../../src/api/index.ts';
import type { CompleteOnboardingRequest, Session } from '../../../src/api/contract/index.ts';
import { LOCAL_PERSON_QUERY_KEY } from '../../../src/app/shell/account/local-person.ts';
import { OnboardingGate } from '../../../src/app/shell/onboarding/OnboardingGate.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, TestProviders } from './harness.tsx';

afterEach(cleanup);

const SESSION: Session = {
  user: { id: 'u-1', displayName: 'Ada', email: 'owner@example.com', emailVerified: true },
  expiresAt: '2026-12-31T00:00:00.000Z',
};

function fakeApi(answers: {
  readonly getOnboarding: () => Promise<{ required: boolean }>;
  readonly completeOnboarding?: (body: CompleteOnboardingRequest) => Promise<Session>;
}) {
  const completeOnboarding = vi.fn(answers.completeOnboarding ?? (() => Promise.resolve(SESSION)));
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'getOnboarding') return answers.getOnboarding;
      if (property === 'completeOnboarding') return completeOnboarding;
      if (property === 'subscribe') return () => () => undefined;
      return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
    },
  });
  return { api, completeOnboarding };
}

function renderGate(api: ApiClient) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <TestProviders services={createTestServices({ api, queryClient })}>
      <OnboardingGate>
        <p>the app</p>
      </OnboardingGate>
    </TestProviders>,
  );
  return queryClient;
}

/** The input labelled `label` (its label starts with it; a required mark may follow). */
const field = (label: string) =>
  screen.getByLabelText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, (special) => `\\${special}`)}`));

const due = () => Promise.resolve({ required: true });

async function fill(user: ReturnType<typeof userEvent.setup>, values: Partial<Record<string, string>> = {}) {
  await user.type(field(t('onboarding.form.displayName')), values['name'] ?? ' Ada ');
  await user.type(field(t('onboarding.form.email')), values['email'] ?? 'owner@example.com');
  await user.type(field(t('onboarding.form.password')), values['password'] ?? 'a long password');
  await user.type(field(t('onboarding.form.confirm')), values['confirm'] ?? 'a long password');
}

describe('first-run onboarding gate', () => {
  it('lets a set-up machine straight through', async () => {
    renderGate(fakeApi({ getOnboarding: () => Promise.resolve({ required: false }) }).api);
    expect(await screen.findByText('the app')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: t('onboarding.title') })).toBeNull();
  });

  it('lets the app open when the engine cannot answer (an older engine, a dropped link)', async () => {
    renderGate(fakeApi({ getOnboarding: () => Promise.reject(new Error('404')) }).api);
    expect(await screen.findByText('the app')).toBeTruthy();
  });

  it('stands instead of the app while the admin does not exist', async () => {
    renderGate(fakeApi({ getOnboarding: due }).api);
    const heading = await screen.findByRole('heading', { level: 1, name: t('onboarding.title') });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    expect(screen.queryByText('the app')).toBeNull();
    expect(screen.getByRole('form', { name: t('onboarding.form.label') })).toBeTruthy();
  });

  it('checks the form before sending anything', async () => {
    const user = userEvent.setup();
    const { api, completeOnboarding } = fakeApi({ getOnboarding: due });
    renderGate(api);
    await screen.findByRole('form');
    await fill(user, { email: 'not an email', confirm: 'a different password' });
    await user.click(screen.getByRole('button', { name: t('onboarding.form.submit') }));
    expect((await screen.findAllByText(t('onboarding.errors.emailInvalid'))).length).toBeGreaterThan(0);
    expect(screen.getAllByText(t('onboarding.errors.mismatch')).length).toBeGreaterThan(0);
    expect(completeOnboarding).not.toHaveBeenCalled();
  });

  it('makes the admin, shows who is signed in, then opens the app with the session filled in', async () => {
    const user = userEvent.setup();
    const { api, completeOnboarding } = fakeApi({ getOnboarding: due });
    const queryClient = renderGate(api);
    await screen.findByRole('form');
    await fill(user);
    await user.click(screen.getByRole('button', { name: t('onboarding.form.submit') }));
    expect(await screen.findByRole('heading', { level: 1, name: t('onboarding.done.title') })).toBeTruthy();
    expect(completeOnboarding).toHaveBeenCalledWith({
      displayName: 'Ada',
      email: 'owner@example.com',
      password: 'a long password',
    });
    expect(screen.getByText(t('onboarding.done.description', { email: 'owner@example.com' }))).toBeTruthy();
    expect(queryClient.getQueryData(LOCAL_PERSON_QUERY_KEY)).toEqual(SESSION.user);
    await user.click(screen.getByRole('button', { name: t('onboarding.done.action') }));
    expect(await screen.findByText('the app')).toBeTruthy();
  });

  it('says so when someone else finished first, and lets the app open', async () => {
    const user = userEvent.setup();
    const taken = new ApiRequestError({
      code: 'conflict',
      message: 'This machine already has an admin account.',
      requestId: 'r-1',
      retryable: false,
    });
    renderGate(fakeApi({ getOnboarding: due, completeOnboarding: () => Promise.reject(taken) }).api);
    await screen.findByRole('form');
    await fill(user);
    await user.click(screen.getByRole('button', { name: t('onboarding.form.submit') }));
    expect(await screen.findByText(t('onboarding.errors.taken'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('onboarding.taken.action') }));
    expect(await screen.findByText('the app')).toBeTruthy();
  });

  it('says any other failure on the form and keeps what was typed', async () => {
    const user = userEvent.setup();
    const limited = new ApiRequestError({
      code: 'rate_limited',
      message: 'slow down',
      requestId: 'r-2',
      retryable: true,
    });
    renderGate(fakeApi({ getOnboarding: due, completeOnboarding: () => Promise.reject(limited) }).api);
    await screen.findByRole('form');
    await fill(user);
    await user.click(screen.getByRole('button', { name: t('onboarding.form.submit') }));
    expect(await screen.findByText(t('errors.code.rate_limited'))).toBeTruthy();
    expect(field(t('onboarding.form.email'))).toHaveProperty('value', 'owner@example.com');
    expect(screen.getByRole('form')).toBeTruthy();
  });
});
