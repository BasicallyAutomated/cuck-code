/**
 * The welcome inside AutoHUB (accounts phase 4a; src/app/shell/onboarding/HubWelcomeGate.tsx, HubWelcomeScreen.tsx,
 * SignInGates.tsx): while the engine says the AutoHUB person on this page has no account here, the welcome stands
 * instead of the app with its two choices. A new account shows the name and email it takes and is unavailable, with
 * the reason, when the address is taken or AutoHUB has no email; linking checks its form, then sends exactly the
 * email and password, and says a wrong pair, the lockout and an account already linked plainly. A success opens the
 * app as that person (the session filled in, what was refused fetched again). On the hosted page the app waits for
 * the answer (loading, then the error with Retry); elsewhere it shows at once. The welcome wins over the sign-in state.
 */
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { ApiRequestError } from '../../../src/api/client.ts';
import type { ApiClient } from '../../../src/api/index.ts';
import type {
  ApiErrorCode,
  CompleteHubWelcomeRequest,
  GetHubWelcomeResult,
  Session,
} from '../../../src/api/contract/index.ts';
import { LOCAL_PERSON_QUERY_KEY } from '../../../src/app/shell/account/local-person.ts';
import { HubWelcomeGate } from '../../../src/app/shell/onboarding/HubWelcomeGate.tsx';
import { HUB_WELCOME_QUERY_KEY } from '../../../src/app/shell/onboarding/hub-welcome-query.ts';
import { SignInGates } from '../../../src/app/shell/onboarding/SignInGates.tsx';
import { t } from '../../../src/copy/index.ts';
import type { PlatformHub } from '../../../src/platform/index.ts';
import { HUB_WELCOMES } from '../../../src/mocks/auth.mock.ts';
import { createFakePlatform, createTestServices, TestProviders } from './harness.tsx';

afterEach(cleanup);

const SESSION: Session = {
  user: { id: 'u-9', displayName: 'Jordan Rivera', email: 'jordan.rivera@example.com', emailVerified: true },
  expiresAt: '2026-12-31T00:00:00.000Z',
};

const refusal = (code: ApiErrorCode): ApiRequestError =>
  new ApiRequestError({ code, message: code, retryable: false, requestId: `r-${code}` });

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

function fakeApi(answers: {
  readonly getHubWelcome: () => Promise<GetHubWelcomeResult>;
  readonly completeHubWelcome?: (body: CompleteHubWelcomeRequest) => Promise<Session>;
}) {
  const getHubWelcome = vi.fn(answers.getHubWelcome);
  const completeHubWelcome = vi.fn(answers.completeHubWelcome ?? (() => Promise.resolve(SESSION)));
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'getHubWelcome') return getHubWelcome;
      if (property === 'completeHubWelcome') return completeHubWelcome;
      if (property === 'subscribe') return () => () => undefined;
      return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
    },
  });
  return { api, getHubWelcome, completeHubWelcome };
}

function renderGate(
  api: ApiClient,
  options: { readonly hosted?: boolean; readonly gates?: 'welcome' | 'sign-in' } = {},
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const platform = createFakePlatform(options.hosted === false ? {} : { hub: HUB });
  const app = <p>the app</p>;
  render(
    <TestProviders services={createTestServices({ api, queryClient, platform })}>
      {options.gates === 'sign-in' ? <SignInGates>{app}</SignInGates> : <HubWelcomeGate>{app}</HubWelcomeGate>}
    </TestProviders>,
  );
  return queryClient;
}

const due =
  (welcome: GetHubWelcomeResult = HUB_WELCOMES.newPerson) =>
  () =>
    Promise.resolve(welcome);
const LAZY = { timeout: 5_000 };

/** The h1 the welcome greets with. */
const greeting = (name = 'Jordan Rivera') =>
  screen.findByRole('heading', { level: 1, name: t('hubWelcome.title', { name }) }, LAZY);
const createButton = () => screen.getByRole('button', { name: t('hubWelcome.create.action') });
const linkButton = () => screen.getByRole('button', { name: t('hubWelcome.link.action') });
const field = (label: string) =>
  screen.getByLabelText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, (special) => `\\${special}`)}`));

describe('the welcome inside AutoHUB', () => {
  it('stands instead of the app: the greeting focused, where they came from, and the two choices', async () => {
    renderGate(fakeApi({ getHubWelcome: due() }).api);
    const heading = await greeting();
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    expect(screen.queryByText('the app')).toBeNull();
    expect(screen.getByText(t('hubWelcome.description', { hubName: 'Home Lab' }))).toBeInTheDocument();
    const create = screen.getByRole('region', { name: t('hubWelcome.create.title') });
    expect(within(create).getByText('Jordan Rivera')).toBeInTheDocument();
    expect(within(create).getByText('jordan.rivera@example.com')).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    const link = screen.getByRole('region', { name: t('hubWelcome.link.title') });
    expect(within(link).getByRole('form', { name: t('hubWelcome.link.formLabel') })).toBeInTheDocument();
    expect(field(t('hubWelcome.link.email'))).toHaveValue('');
  });

  it('creates the account, then opens the app as them and fetches again what was refused', async () => {
    const user = userEvent.setup();
    const { api, completeHubWelcome } = fakeApi({ getHubWelcome: due() });
    const queryClient = renderGate(api);
    let fetches = 0;
    await queryClient
      .query({
        queryKey: ['refused-while-nobody'],
        queryFn: () => {
          fetches += 1;
          return fetches === 1 ? Promise.reject(refusal('unauthorized')) : Promise.resolve('mine');
        },
      })
      .catch(() => undefined);
    await greeting();
    await user.click(createButton());
    expect(await screen.findByText('the app')).toBeInTheDocument();
    expect(completeHubWelcome).toHaveBeenCalledWith({ mode: 'create' });
    expect(queryClient.getQueryData(LOCAL_PERSON_QUERY_KEY)).toEqual(SESSION.user);
    expect(queryClient.getQueryData(HUB_WELCOME_QUERY_KEY)).toEqual({ required: false });
    await waitFor(() => {
      expect(queryClient.getQueryData(['refused-while-nobody'])).toBe('mine');
    });
  });

  it('an address that already has an account: no new account, the reason, and the link form starts with it', async () => {
    renderGate(fakeApi({ getHubWelcome: due(HUB_WELCOMES.addressTaken) }).api);
    await greeting(HUB_WELCOMES.addressTaken.name);
    const reason = screen.getByText(t('hubWelcome.create.taken', { email: HUB_WELCOMES.addressTaken.email }));
    expect(createButton()).toBeDisabled();
    expect(createButton().getAttribute('aria-describedby')).toBe(reason.id);
    expect(field(t('hubWelcome.link.email'))).toHaveValue(HUB_WELCOMES.addressTaken.email);
  });

  it('no email from AutoHUB: no new account, and says why; greets without a name', async () => {
    renderGate(fakeApi({ getHubWelcome: due(HUB_WELCOMES.noEmail) }).api);
    expect(
      await screen.findByRole('heading', { level: 1, name: t('hubWelcome.titleUnnamed') }, LAZY),
    ).toBeInTheDocument();
    expect(await screen.findByText(t('hubWelcome.create.noEmailReason'))).toBeInTheDocument();
    expect(screen.getByText(t('hubWelcome.create.noEmail'))).toBeInTheDocument();
    expect(createButton()).toBeDisabled();
    expect(linkButton()).toBeEnabled();
  });

  it('a create refused as taken asks again, and the new answer says why without a second sentence', async () => {
    const user = userEvent.setup();
    let asked = 0;
    const { api, getHubWelcome } = fakeApi({
      getHubWelcome: () => {
        asked += 1;
        return Promise.resolve(
          asked === 1 ? HUB_WELCOMES.newPerson : { ...HUB_WELCOMES.newPerson, addressTaken: true },
        );
      },
      completeHubWelcome: () => Promise.reject(refusal('conflict')),
    });
    renderGate(api);
    await greeting();
    await user.click(createButton());
    expect(
      await screen.findByText(t('hubWelcome.create.taken', { email: HUB_WELCOMES.newPerson.email })),
    ).toBeInTheDocument();
    expect(getHubWelcome).toHaveBeenCalledTimes(2);
    expect(createButton()).toBeDisabled();
    expect(screen.queryByText(t('hubWelcome.create.failed'))).toBeNull();
    // The link form now starts with the taken address.
    expect(field(t('hubWelcome.link.email'))).toHaveValue(HUB_WELCOMES.newPerson.email);
  });

  it('links: checks the form first, then sends the email and password, and opens the app', async () => {
    const user = userEvent.setup();
    const { api, completeHubWelcome } = fakeApi({ getHubWelcome: due() });
    renderGate(api);
    await greeting();
    await user.type(field(t('hubWelcome.link.email')), 'not an email');
    await user.click(linkButton());
    expect((await screen.findAllByText(t('hubWelcome.link.errors.emailInvalid'))).length).toBeGreaterThan(0);
    expect(screen.getAllByText(t('hubWelcome.link.errors.passwordMissing')).length).toBeGreaterThan(0);
    expect(completeHubWelcome).not.toHaveBeenCalled();
    await user.clear(field(t('hubWelcome.link.email')));
    await user.type(field(t('hubWelcome.link.email')), ' robin.ashby@example.com ');
    await user.type(field(t('hubWelcome.link.password')), 'my password');
    await user.click(linkButton());
    expect(await screen.findByText('the app')).toBeInTheDocument();
    expect(completeHubWelcome).toHaveBeenCalledWith({
      mode: 'link',
      email: 'robin.ashby@example.com',
      password: 'my password',
    });
  });

  it.each([
    ['forbidden', 'hubWelcome.link.wrong'],
    ['rate_limited', 'hubWelcome.link.lockedOut'],
    ['conflict', 'hubWelcome.link.alreadyLinked'],
  ] as const)('a link refused %s says so plainly and keeps what was typed', async (code, key) => {
    const user = userEvent.setup();
    const { api, getHubWelcome } = fakeApi({
      getHubWelcome: due(),
      completeHubWelcome: () => Promise.reject(refusal(code)),
    });
    renderGate(api);
    await greeting();
    await user.type(field(t('hubWelcome.link.email')), 'robin.ashby@example.com');
    await user.type(field(t('hubWelcome.link.password')), 'not it');
    await user.click(linkButton());
    expect(await screen.findByText(t(key))).toBeInTheDocument();
    expect(screen.getByText(t('hubWelcome.link.failed'))).toBeInTheDocument();
    expect(field(t('hubWelcome.link.email'))).toHaveValue('robin.ashby@example.com');
    expect(screen.queryByText('the app')).toBeNull();
    // Only a conflict may mean the welcome changed: it is asked again then.
    await waitFor(() => {
      expect(getHubWelcome).toHaveBeenCalledTimes(code === 'conflict' ? 2 : 1);
    });
  });

  it('a choice in flight holds the other', async () => {
    const user = userEvent.setup();
    renderGate(fakeApi({ getHubWelcome: due(), completeHubWelcome: () => new Promise<Session>(() => undefined) }).api);
    await greeting();
    await user.click(createButton());
    await waitFor(() => {
      expect(linkButton()).toBeDisabled();
    });
  });
});

describe('when the welcome is due', () => {
  it('nobody new here: the app, at once', async () => {
    renderGate(fakeApi({ getHubWelcome: () => Promise.resolve({ required: false }) }).api);
    expect(await screen.findByText('the app')).toBeInTheDocument();
  });

  it('on the hosted page the app waits for the answer, saying it is opening', async () => {
    renderGate(fakeApi({ getHubWelcome: () => new Promise<GetHubWelcomeResult>(() => undefined) }).api);
    expect(await screen.findByRole('heading', { level: 1, name: t('hubWelcome.checking') }, LAZY)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: t('hubWelcome.regionLabel') })).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('the app')).toBeNull();
  });

  it('anywhere else the app shows while the answer is on its way, and the welcome replaces it when due', async () => {
    let answer: (welcome: GetHubWelcomeResult) => void = () => undefined;
    const pending = new Promise<GetHubWelcomeResult>((resolve) => {
      answer = resolve;
    });
    renderGate(fakeApi({ getHubWelcome: () => pending }).api, { hosted: false });
    expect(await screen.findByText('the app')).toBeInTheDocument();
    answer(HUB_WELCOMES.newPerson);
    await greeting();
    expect(screen.queryByText('the app')).toBeNull();
  });

  it('on the hosted page a failed answer is the welcome’s error, and Retry asks again', async () => {
    const user = userEvent.setup();
    let asked = 0;
    renderGate(
      fakeApi({
        getHubWelcome: () => {
          asked += 1;
          return asked === 1 ? Promise.reject(refusal('unavailable')) : Promise.resolve(HUB_WELCOMES.newPerson);
        },
      }).api,
    );
    expect(await screen.findByText(t('hubWelcome.errorTitle'), {}, LAZY)).toBeInTheDocument();
    expect(screen.queryByText('the app')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('errors.retry') }));
    await greeting();
  });

  it.each(['not_found', 'signed_out'] as const)(
    'a %s answer lets the app through (an older engine, a sign-in that ended)',
    async (code) => {
      renderGate(fakeApi({ getHubWelcome: () => Promise.reject(refusal(code)) }).api);
      expect(await screen.findByText('the app')).toBeInTheDocument();
    },
  );

  it('anywhere else any failed answer lets the app through', async () => {
    renderGate(fakeApi({ getHubWelcome: () => Promise.reject(refusal('unavailable')) }).api, { hosted: false });
    expect(await screen.findByText('the app')).toBeInTheDocument();
  });
});

describe('the sign-in gates', () => {
  /** A request refused before: the hub's sign-in ended (what the access gate speaks for). */
  async function refusedBefore(queryClient: QueryClient) {
    await queryClient
      .query({ queryKey: ['signed-out-before'], queryFn: () => Promise.reject(refusal('signed_out')) })
      .catch(() => undefined);
  }

  it('the welcome wins over the sign-in state while it is due', async () => {
    const queryClient = renderGate(fakeApi({ getHubWelcome: due() }).api, { gates: 'sign-in' });
    await refusedBefore(queryClient);
    await greeting();
    expect(screen.queryByText(t('localMode.server.access.hub.title'))).toBeNull();
  });

  it('control: with nothing to welcome, the sign-in state speaks', async () => {
    const queryClient = renderGate(fakeApi({ getHubWelcome: () => Promise.resolve({ required: false }) }).api, {
      gates: 'sign-in',
    });
    await refusedBefore(queryClient);
    expect(await screen.findByText(t('localMode.server.access.hub.title'))).toBeInTheDocument();
    expect(screen.queryByText('the app')).toBeNull();
  });
});
