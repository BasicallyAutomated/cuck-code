/**
 * Settings › Claude Code accounts against the in-process MockBackend: its four states (loading, error, empty,
 * populated), a project's Claude account shown and cleared, a new Claude account added with no secret field at all,
 * an Anthropic key added as the other kind (listed with its kind, never its key), the app default (used only by a
 * project with none of its own), and the rollover note saying it is not available. And (2026-11-20) where a
 * project's sessions run (its Claude account, or the app's agent, by a switch), Claude Code's version on the server,
 * and signing in from the page through a terminal running Claude Code's own sign-in. And (2026-11-24) the sign-in
 * proxy: the card shows Claude Code's link and takes the code in a plain field; the terminal is a collapsed fallback.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import type { GlobalState } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { ClaudeAccountsPanel } from '../../../../src/app/ai-accounts/claude/ClaudeAccountsPanel.tsx';
import { nextPoll, PROGRESS_POLL_MS } from '../../../../src/app/ai-accounts/claude/sign-in-progress.ts';
import { CLAUDE_SIGN_IN_MOCK_CODE, CLAUDE_SIGN_IN_PROGRESS } from '../../../../src/mocks/accounts.mock.ts';

/** Claude Code's sign-in names its harness and provider (the card is shared with every terminal harness). */
const CLAUDE_WORDS = { harness: 'Claude Code', provider: 'Anthropic' } as const;

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderIn(
  state: GlobalState,
  endpoints: Readonly<Record<string, { readonly variant: string }>> = {},
): ApiClientHandle {
  const apiHandle = createInProcessApiClient({
    scenario: { global: state, endpoints },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <ClaudeAccountsPanel />
    </TestProviders>,
  );
  return apiHandle;
}

const region = () => screen.findByRole('region', { name: t('aiAccounts.claude.regionLabel') });

describe('Settings › Claude Code accounts', () => {
  it('loading: a busy named region', async () => {
    renderIn('loading');
    expect(await region()).toHaveAttribute('aria-busy', 'true');
  });

  it('error: the error state with retry', async () => {
    renderIn('error');
    const alert = await within(await region()).findByRole('alert');
    expect(alert).toHaveTextContent(t('aiAccounts.claude.errorTitle'));
    expect(within(alert).getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
  });

  it('empty: the empty state', async () => {
    renderIn('empty');
    const view = await region();
    await waitFor(() => {
      expect(view).toHaveAttribute('aria-busy', 'false');
    });
    expect(within(view).getByText(t('aiAccounts.claude.empty.title'))).toBeInTheDocument();
  });

  it('populated: the account, the project it runs, and the rollover note; never a key', async () => {
    renderIn('populated');
    expect(await screen.findByText('Precision Max')).toBeInTheDocument();
    // Only Claude subscriptions are listed here: the API-key accounts are not.
    expect(screen.queryByText('Personal Fireworks')).toBeNull();
    const picker = await screen.findByLabelText(t('aiAccounts.claude.projects.field', { project: 'tiny-math' }));
    await waitFor(() => {
      expect(picker).toHaveValue('ai-account-claude-1');
    });
    expect(await screen.findByText(t('aiAccounts.claude.rollover.notAvailable'))).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/sk-ant-|fw_[A-Za-z0-9]{12}/);
  });

  it('clears a project’s Claude account to None, and the server answer says so', async () => {
    const handle = renderIn('populated');
    const user = userEvent.setup();
    const picker = await screen.findByLabelText(t('aiAccounts.claude.projects.field', { project: 'tiny-math' }));
    await waitFor(() => {
      expect(picker).toHaveValue('ai-account-claude-1');
    });
    await user.selectOptions(picker, 'none');
    await waitFor(async () => {
      expect((await handle.client.getClaudeAccount('proj-tiny-math')).account).toBeNull();
    });
  });

  it('adds a Claude account with a name only: no key field, nothing secret sent', async () => {
    const handle = renderIn('populated');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('aiAccounts.claude.add') }));
    expect(screen.queryByLabelText(/key/i)).toBeNull();
    await user.type(screen.getByLabelText(t('aiAccounts.claude.nameField')), 'Personal Max');
    await user.click(screen.getByRole('button', { name: t('aiAccounts.claude.save') }));
    expect((await screen.findAllByText('Personal Max')).length).toBeGreaterThan(0);
    const list = await handle.client.listAiAccounts();
    const added = list.accounts.find((account) => account.label === 'Personal Max');
    expect(added?.kind).toBe('claude-subscription');
    expect(added?.secretHint).toBe('');
  });

  it('a subscription shows its sign-in state, and Sign in gives Claude Code’s own sign-in command, never a key', async () => {
    renderIn('populated');
    const user = userEvent.setup();
    const state = t('aiAccounts.claude.state.label', { state: t('aiAccounts.claude.state.not-signed-in') });
    expect(await screen.findByText(state)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: t('aiAccounts.claude.signIn.action') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue(/claude sign-in --account ai-account-claude-1$/)).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/sk-ant-|ANTHROPIC_API_KEY|CLAUDE_CODE_OAUTH_TOKEN/);
  });

  it('the person’s own Anthropic key can be a project’s Claude account; an organisation’s key is not offered', async () => {
    const handle = renderIn('populated');
    const user = userEvent.setup();
    const own = await handle.client.createAiAccount({
      label: 'My Anthropic',
      vendor: 'anthropic',
      scope: 'person',
      secret: ['sk', 'ant', 'api03', 'stand-in-not-a-key-0000'].join('-'),
    });
    await handle.client.listAiAccounts();
    cleanup();
    render(
      <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
        <ClaudeAccountsPanel />
      </TestProviders>,
    );
    const picker = await screen.findByLabelText(t('aiAccounts.claude.projects.field', { project: 'tiny-math' }));
    const label = t('aiAccounts.claude.projects.apiKey', { value: 'My Anthropic' });
    expect(await within(picker).findByRole('option', { name: label })).toBeInTheDocument();
    expect(within(picker).queryByRole('option', { name: /Precision API key/ })).toBeNull();
    await user.selectOptions(picker, own.id);
    await waitFor(async () => {
      expect((await handle.client.getClaudeAccount('proj-tiny-math')).account).toEqual({
        id: own.id,
        label: 'My Anthropic',
        kind: 'api-key',
      });
    });
  });

  it('adds an Anthropic key as a Claude account: listed with its kind, never its key', async () => {
    const handle = renderIn('populated');
    const user = userEvent.setup();
    const key = ['zq', 'stand', 'in', 'not', 'a', 'key', '0000'].join('_');
    await user.click(await screen.findByRole('button', { name: t('aiAccounts.claude.addKey') }));
    await user.type(screen.getByLabelText(t('aiAccounts.claude.keyNameField')), 'My Anthropic');
    await user.type(
      screen.getByLabelText(new RegExp(`^${t('aiAccounts.claude.keyField')}`), { selector: 'input' }),
      key,
    );
    await user.click(screen.getByRole('button', { name: t('aiAccounts.claude.save') }));
    const list = await screen.findByRole('list', { name: t('aiAccounts.claude.listLabel') });
    expect(await within(list).findByText('My Anthropic')).toBeInTheDocument();
    expect(within(list).getByText(t('aiAccounts.claude.keyBadge'))).toBeInTheDocument();
    const added = (await handle.client.listAiAccounts()).accounts.find((account) => account.label === 'My Anthropic');
    expect(added).toMatchObject({ kind: 'api-key', vendor: 'anthropic', scope: 'person' });
    expect(document.body.textContent).not.toContain(key);
  });

  it('the app default: a project with none of its own runs as it, and None keeps it refused', async () => {
    const handle = renderIn('populated');
    const user = userEvent.setup();
    const project = await screen.findByLabelText(t('aiAccounts.claude.projects.field', { project: 'tiny-math' }));
    await waitFor(() => {
      expect(project).toHaveValue('ai-account-claude-1');
    });
    await user.selectOptions(project, 'none');
    await waitFor(async () => {
      expect((await handle.client.getClaudeAccount('proj-tiny-math')).account).toBeNull();
    });
    const picker = await screen.findByLabelText(t('aiAccounts.claude.default.field'));
    expect(picker).toHaveValue('none');
    await user.selectOptions(picker, 'ai-account-claude-1');
    await waitFor(async () => {
      expect(await handle.client.getClaudeAccount('proj-tiny-math')).toMatchObject({
        account: { id: 'ai-account-claude-1' },
        source: 'default',
      });
    });
    // The project's own choice is still None; the option says the default stands in for it.
    const useDefault = t('aiAccounts.claude.projects.useDefault', { value: 'Precision Max' });
    expect(await within(project).findByRole('option', { name: useDefault })).toBeInTheDocument();
    expect(project).toHaveValue('none');
    await user.selectOptions(picker, 'none');
    await waitFor(async () => {
      expect((await handle.client.getClaudeAccount('proj-tiny-math')).account).toBeNull();
    });
  });

  it('a project has no sessions switch: it points to the session’s own Claude Code switch', async () => {
    renderIn('populated');
    expect((await screen.findAllByText(t('aiAccounts.claude.projects.sessions.hint'))).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole('switch', {
        name: 'Run tiny-math’s sessions on this account',
      }),
    ).toBeNull();
  });

  it('shows Claude Code’s version on the server, and Sign in opens Claude Code’s own sign-in in a terminal', async () => {
    const handle = renderIn('populated');
    const user = userEvent.setup();
    expect(await screen.findByText(t('aiAccounts.claude.code.installed', { version: '2.1.311' }))).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: t('aiAccounts.claude.signIn.action') }));
    const dialog = await screen.findByRole('dialog');
    const opened: string[] = [];
    const original = handle.client.openClaudeSignInTerminal.bind(handle.client);
    handle.client.openClaudeSignInTerminal = (accountId, body, options) => {
      opened.push(`${accountId}:${body.action}`);
      return original(accountId, body, options);
    };
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.start', CLAUDE_WORDS) }));
    await waitFor(() => {
      expect(opened).toEqual(['ai-account-claude-1:sign-in']);
    });
    expect(await within(dialog).findByRole('button', { name: t('aiAccounts.claude.signIn.stop') })).toBeInTheDocument();
  });

  it('the sign-in proxy: the link as a button and text, the code in a plain field, the terminal folded away', async () => {
    renderIn('populated');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('aiAccounts.claude.signIn.action') }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.start', CLAUDE_WORDS) }));
    expect(
      await within(dialog).findByText(t('aiAccounts.claude.signIn.proxy.stage.waiting-for-code')),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.proxy.open') })).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: t('aiAccounts.claude.signIn.proxy.link') })).toHaveValue(
      CLAUDE_SIGN_IN_PROGRESS.url,
    );
    // No terminal until it is asked for.
    expect(dialog.querySelector('[data-ui="terminal"]')).toBeNull();
    expect(
      within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.proxy.showTerminal') }),
    ).toBeInTheDocument();
    // A code that cannot be one is refused on the page, and nothing is sent.
    const field = within(dialog).getByRole('textbox', { name: new RegExp(t('aiAccounts.claude.signIn.proxy.code')) });
    await user.type(field, 'has spaces in it');
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.proxy.send') }));
    expect(
      (await within(dialog).findAllByText(t('aiAccounts.claude.signIn.proxy.refused.shape'))).length,
    ).toBeGreaterThan(0);
    // A wrong code: failed, and Try again starts over.
    await user.clear(field);
    await user.type(field, 'wrong-code#nope');
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.proxy.send') }));
    expect(
      await within(dialog).findByText(t('aiAccounts.claude.signIn.proxy.failedExit', { ...CLAUDE_WORDS, code: '1' })),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.proxy.tryAgain') }));
    const again = await within(dialog).findByRole('textbox', {
      name: new RegExp(t('aiAccounts.claude.signIn.proxy.code')),
    });
    // The right code, pasted (with the spaces a copy often carries): signed in, and the field is emptied at once.
    await user.click(again);
    await user.paste(`  ${CLAUDE_SIGN_IN_MOCK_CODE} `);
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.proxy.send') }));
    expect(
      await within(dialog).findByText(t('aiAccounts.claude.signIn.proxy.signedIn', CLAUDE_WORDS)),
    ).toBeInTheDocument();
  });

  it('a refused code stays in the field, so it need not be copied again', async () => {
    renderIn('populated', { sendClaudeSignInCode: { variant: 'error' } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('aiAccounts.claude.signIn.action') }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.start', CLAUDE_WORDS) }));
    const field = await within(dialog).findByRole('textbox', {
      name: new RegExp(t('aiAccounts.claude.signIn.proxy.code')),
    });
    await user.click(field);
    await user.paste(CLAUDE_SIGN_IN_MOCK_CODE);
    await user.click(within(dialog).getByRole('button', { name: t('aiAccounts.claude.signIn.proxy.send') }));
    expect(
      (await within(dialog).findAllByText(t('aiAccounts.claude.signIn.proxy.refused.other', CLAUDE_WORDS))).length,
    ).toBeGreaterThan(0);
    expect(field).toHaveValue(CLAUDE_SIGN_IN_MOCK_CODE);
  });

  it('the sign-in progress polls fast while busy, backs off while waiting, and stops once finished', () => {
    expect(nextPoll(undefined, 0)).toBe(PROGRESS_POLL_MS.fast);
    expect(nextPoll({ ...CLAUDE_SIGN_IN_PROGRESS, stage: 'checking' }, 9)).toBe(PROGRESS_POLL_MS.fast);
    const waiting = { ...CLAUDE_SIGN_IN_PROGRESS, stage: 'waiting-for-code' as const };
    expect([1, 2, 3, 4, 5, 9].map((polls) => nextPoll(waiting, polls))).toEqual([
      1_000, 2_000, 4_000, 8_000, 8_000, 8_000,
    ]);
    for (const stage of ['signed-in', 'signed-out', 'failed'] as const)
      expect(nextPoll({ ...CLAUDE_SIGN_IN_PROGRESS, stage }, 1)).toBe(false);
    // Unreadable: the person answers in the terminal (whose output asks again); the poll goes slow, not off.
    expect(nextPoll({ ...CLAUDE_SIGN_IN_PROGRESS, stage: 'unreadable' }, 1)).toBe(PROGRESS_POLL_MS.slowest);
  });

  it('a project says what happens when its Claude account runs out: stop by default, the API when chosen', async () => {
    const handle = renderIn('populated');
    const user = userEvent.setup();
    const picker = await screen.findByLabelText(
      t('aiAccounts.claude.projects.whenOut.field', { project: 'tiny-math' }),
    );
    await waitFor(() => {
      expect(picker).toHaveValue('stop');
    });
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      t('aiAccounts.claude.projects.whenOut.options.stop'),
      t('aiAccounts.claude.projects.whenOut.options.extra-usage'),
      t('aiAccounts.claude.projects.whenOut.options.api'),
    ]);
    await user.selectOptions(picker, 'api');
    await waitFor(async () => {
      expect((await handle.client.getClaudeAccount('proj-tiny-math')).whenOut).toBe('api');
    });
    // The sessions switch is left as it was.
    expect((await handle.client.getClaudeAccount('proj-tiny-math')).useForSessions).toBe(true);
  });
});
