/**
 * The limits on the Spending tab against the in-process MockBackend: a bar per limit with its state in words and
 * what a dollar limit could not count; the editor creates (defaulting the action by scope), edits, removes and
 * resumes through the mock; it suggests a token limit for a scope with unpriced calls; a session's paused banner
 * says which limit and how far, and its buttons go to the right endpoints.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { SPEND_MOCK_PARK, SPEND_MOCK_PARKED_SESSION } from '../../../src/mocks/spend.mock.ts';
import { formatMoney, formatTokens } from '../../../src/app/spend/labels.ts';
import { disposeSpendHandles, renderSpend } from './harness.tsx';

afterEach(() => {
  cleanup();
  disposeSpendHandles();
});

const limitsList = () => screen.findByRole('list', { name: 'Limits' });
const limitItem = async (name: string) => within(await limitsList()).findByRole('listitem', { name });

describe('the limits', () => {
  it('each limit shows its state in words and what a dollar limit could not count', async () => {
    renderSpend();
    const reached = await limitItem('Project: API server');
    expect(within(reached).getByText('Limit reached')).toBeInTheDocument();
    const web = await limitItem('Project: Website');
    expect(within(web).getByText('Almost at the limit')).toBeInTheDocument();
    expect(
      within(web).getByText(new RegExp(`\\+4 unpriced calls \\(${formatTokens(37_000)} tokens\\) not counted`)),
    ).toBeInTheDocument();
    const reviewer = await limitItem('Auto reviewer');
    expect(within(reviewer).getByText('Resumed')).toBeInTheDocument();
    // A token limit counts every call: it never says something was not counted.
    const knowledge = await limitItem('Knowledge indexing');
    expect(within(knowledge).queryByText(/not counted/)).toBeNull();
    // A folded limit (the account's budget) says where it is stored and cannot be removed here.
    const account = await limitItem('Account: Precision API key');
    expect(within(account).getByText(/The AI account’s budget/)).toBeInTheDocument();
    expect(within(account).queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  it('a new limit on the auto reviewer defaults to a cheaper path, and is created', async () => {
    const view = renderSpend();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a limit' }));
    expect(view.search().get('limit')).toBe('new');
    const dialog = await screen.findByRole('dialog', { name: 'Add a limit' });
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Applies to' }), 'system');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Which one' }), 'auto-reviewer');
    expect(within(dialog).getByRole('combobox', { name: 'At 100%' })).toHaveValue('downgrade');
    // A project defaults to stopping the work.
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Applies to' }), 'project');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Which one' }), 'cc-project-web');
    expect(within(dialog).getByRole('combobox', { name: 'At 100%' })).toHaveValue('stop');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Applies to' }), 'system');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Which one' }), 'auto-reviewer');
    // No amount: refused with the field's message.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add limit' }));
    expect(await within(dialog).findAllByText('Enter an amount above zero.')).not.toHaveLength(0);
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Amount/ }), '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add limit' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Add a limit' })).toBeNull();
    });
    const created = view.sentTo('createSpendLimit');
    expect(created).toHaveLength(1);
    expect(created[0]).toContain('"scopeKind":"system"');
    expect(created[0]).toContain('"scopeId":"auto-reviewer"');
    expect(created[0]).toContain('"action":"downgrade"');
    expect(created[0]).toContain('"amountUsd":3');
    expect(view.search().get('limit')).toBeNull();
    // The list is read again and shows the new limit (two on the auto reviewer now).
    await waitFor(async () => {
      expect(within(await limitsList()).getAllByRole('listitem', { name: 'Auto reviewer' })).toHaveLength(2);
    });
  });

  it('suggests a token limit for a scope whose calls had no price', async () => {
    renderSpend({ url: '/spend?limit=new' });
    const dialog = await screen.findByRole('dialog', { name: 'Add a limit' });
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Applies to' }), 'model');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Which one' }), 'fireworks/glm-5p3');
    expect(await within(dialog).findByText(/a dollar limit cannot count/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use a token limit' }));
    expect(within(dialog).getByRole('textbox', { name: 'Amount (tokens)' })).toBeInTheDocument();
    expect(within(dialog).queryByText(/a dollar limit cannot count/)).toBeNull();
    // A priced model gets no suggestion (the negative control).
    await userEvent.selectOptions(
      within(dialog).getByRole('combobox', { name: 'Which one' }),
      'anthropic/claude-haiku-5-5',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dollars' }));
    expect(within(dialog).queryByText(/a dollar limit cannot count/)).toBeNull();
  });

  it('edits, removes and resumes through the mock', async () => {
    const view = renderSpend();
    const web = await limitItem('Project: Website');
    await userEvent.click(within(web).getByRole('button', { name: 'Edit Project: Website' }));
    expect(view.search().get('limit')).toBe('spend-limit-web');
    const dialog = await screen.findByRole('dialog', { name: 'Edit the limit' });
    const amount = within(dialog).getByRole('textbox', { name: /Amount/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, '75');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit the limit' })).toBeNull();
    });
    const updated = view.sentTo('updateSpendLimit');
    expect(updated[0]).toContain('"spend-limit-web"');
    expect(updated[0]).toContain('"amountUsd":75');
    expect(updated[0]).not.toContain('"window"');

    const reached = await limitItem('Project: API server');
    await userEvent.click(within(reached).getByRole('button', { name: 'Resume until it resets' }));
    await waitFor(async () => {
      expect(within(await limitItem('Project: API server')).getByText('Resumed')).toBeInTheDocument();
    });

    await userEvent.click(
      within(await limitItem('Project: Website')).getByRole('button', { name: 'Remove Project: Website' }),
    );
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove this limit?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(async () => {
      expect(within(await limitsList()).queryByRole('listitem', { name: 'Project: Website' })).toBeNull();
    });
    expect(view.sentTo('deleteSpendLimit')).toEqual(['["spend-limit-web"]']);
    expect(view.sentTo('resumeSpendLimit')).toEqual(['["spend-limit-api"]']);
  });

  it('a limit link opens its editor (the paused banner’s "Raise limit")', async () => {
    renderSpend({ url: '/spend?limit=spend-limit-api' });
    const dialog = await screen.findByRole('dialog', { name: 'Edit the limit' });
    expect(within(dialog).getByRole('combobox', { name: 'Applies to' })).toBeDisabled();
  });
});

describe('the paused banner', () => {
  it('says which limit and how far, and its buttons call the right endpoints', async () => {
    const view = renderSpend({ url: '/session', bannerFor: SPEND_MOCK_PARKED_SESSION });
    const banner = await screen.findByRole('region', { name: 'Paused by a spending limit' });
    expect(
      within(banner).getByText(`Paused: the limit on ${SPEND_MOCK_PARK.scopeLabel} is reached`),
    ).toBeInTheDocument();
    expect(
      within(banner).getByText(
        new RegExp(
          `${formatMoney(SPEND_MOCK_PARK.spent).replace('$', '\\$')} of ${formatMoney(SPEND_MOCK_PARK.amount).replace('$', '\\$')} this week`,
        ),
      ),
    ).toBeInTheDocument();

    await userEvent.click(within(banner).getByRole('button', { name: 'Resume until the window resets' }));
    await waitFor(() => {
      expect(view.sentTo('resumeSpendLimit')).toEqual([`["${SPEND_MOCK_PARK.limitId}"]`]);
    });
    // Resumed: the park is asked again and the banner goes.
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Paused by a spending limit' })).toBeNull();
    });
  });

  it('"Raise limit" goes to the limit’s editor on the Spending tab', async () => {
    const view = renderSpend({ url: '/session', bannerFor: SPEND_MOCK_PARKED_SESSION });
    const banner = await screen.findByRole('region', { name: 'Paused by a spending limit' });
    await userEvent.click(within(banner).getByRole('button', { name: 'Raise limit' }));
    expect(view.router.state.location.pathname).toBe('/spend');
    expect(view.search().get('limit')).toBe(SPEND_MOCK_PARK.limitId);
  });

  it('a session that is not parked shows nothing', async () => {
    const view = renderSpend({ url: '/session', bannerFor: 'cc-session-web-1' });
    await waitFor(async () => {
      expect(await view.endpoints()).toContain('getSpendParked');
    });
    expect(screen.queryByRole('region', { name: 'Paused by a spending limit' })).toBeNull();
  });
});
