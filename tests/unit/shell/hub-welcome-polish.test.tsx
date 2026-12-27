/**
 * The welcome inside AutoHUB after the accounts phase 4 walk (src/app/shell/onboarding/HubWelcomeScreen.tsx): its
 * greeting takes focus on arrival for screen readers without a ring (BlockingScreen's quiet mark), in the wide column;
 * why a new account can't be made is an info callout (the accent tint, not the sunken well that went near-black in
 * dark); a refused link is the body-only danger callout, its first line what failed, then why (no larger, lighter
 * title).
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../../src/api/client.ts';
import type { ApiClient } from '../../../src/api/index.ts';
import { HubWelcome } from '../../../src/app/shell/onboarding/HubWelcomeScreen.tsx';
import type { DueHubWelcome } from '../../../src/app/shell/onboarding/hub-welcome-query.ts';
import { t } from '../../../src/copy/index.ts';
import { HUB_WELCOMES } from '../../../src/mocks/auth.mock.ts';
import { createTestServices, TestProviders } from './harness.tsx';

afterEach(cleanup);

function show(welcome: DueHubWelcome, completeHubWelcome: () => Promise<never> = () => new Promise(() => undefined)) {
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'completeHubWelcome') return vi.fn(completeHubWelcome);
      if (property === 'subscribe') return () => () => undefined;
      return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <TestProviders services={createTestServices({ api, queryClient })}>
      <HubWelcome state={{ status: 'success', data: welcome }} onDone={vi.fn()} onRecheck={vi.fn()} />
    </TestProviders>,
  );
}

/** The kit's callout around a text. */
const calloutOf = (text: string) => screen.getByText(text).closest('[data-ui="callout"]');

describe('the welcome inside AutoHUB, after the walk', () => {
  it('greets with its h1 focused for screen readers and no ring (quietly marked), in the wide column', () => {
    show(HUB_WELCOMES.newPerson);
    const heading = screen.getByRole('heading', { level: 1, name: t('hubWelcome.title', { name: 'Jordan Rivera' }) });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('data-quiet-focus');
    // The wide column (BlockingScreen size="lg"): the greeting with a full name fits a line at medium and expanded.
    expect(screen.getByRole('main').className).toMatch(/lg/);
  });

  it('why a new account can’t be made is an info callout (accent), the taken address and no email alike', () => {
    show(HUB_WELCOMES.addressTaken);
    const taken = t('hubWelcome.create.taken', { email: HUB_WELCOMES.addressTaken.email });
    expect(calloutOf(taken)?.className).toMatch(/accent/);
    expect(calloutOf(taken)?.className).not.toMatch(/neutral/);
    cleanup();
    show(HUB_WELCOMES.noEmail);
    expect(calloutOf(t('hubWelcome.create.noEmailReason'))?.className).toMatch(/accent/);
  });

  it('a refused link: one danger callout, what failed then why, both in its body (no callout title)', async () => {
    const user = userEvent.setup();
    show(HUB_WELCOMES.newPerson, () =>
      Promise.reject(
        new ApiRequestError({ code: 'forbidden', message: 'no', retryable: false, requestId: 'r-forbidden' }),
      ),
    );
    await user.type(screen.getByLabelText(new RegExp(`^${t('hubWelcome.link.email')}`)), 'robin.ashby@example.com');
    await user.type(screen.getByLabelText(new RegExp(`^${t('hubWelcome.link.password')}`)), 'not it');
    await user.click(screen.getByRole('button', { name: t('hubWelcome.link.action') }));
    const why = await screen.findByText(t('hubWelcome.link.wrong'));
    const callout = why.closest('[data-ui="callout"]');
    expect(callout?.className).toMatch(/danger/);
    const what = screen.getByText(t('hubWelcome.link.failed'));
    expect(callout).toContainElement(what);
    // Both lines are the body's: the kit's title (a <p> beside the body) is not used.
    const body = callout?.lastElementChild?.lastElementChild;
    expect(body).toContainElement(what);
    expect(body).toContainElement(why);
  });
});
