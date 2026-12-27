/**
 * The Harness menu and Convert harness against the in-process mock backend (2026-11-29):
 * the menu lists the server's harnesses, a pick of OpenCode is sent by its id and the label follows; the dialog offers
 * Codex with what comes along and converts to it with the carry switch, and converts back to Claude Code.
 *
 * Negative control: on a machine where nothing but this app's agent can answer (the list's `empty` variant), the
 * dialog says why Codex cannot (not installed), offers nothing to convert to and its Convert button stays disabled.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SetCodeSessionRunsOnRequest } from '../../../api/contract/index.ts';
import { createInProcessApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { SAMPLE_SESSION_ID } from '../../../mocks/code.mock.ts';
import { DEFAULT_SCENARIO, type MockScenario } from '../../../mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { HarnessMenu } from './HarnessMenu.tsx';

afterEach(() => {
  cleanup();
});

async function setup(scenario: MockScenario = DEFAULT_SCENARIO) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  // The sample chat runs here, on this app's agent.
  await handle.client.setCodeSessionRunsOn(SAMPLE_SESSION_ID, { peer: null, claudeCode: false });
  const sent: SetCodeSessionRunsOnRequest[] = [];
  const api = {
    ...handle.client,
    setCodeSessionRunsOn: (...args: Parameters<typeof handle.client.setCodeSessionRunsOn>) => {
      sent.push(args[1]);
      return handle.client.setCodeSessionRunsOn(...args);
    },
  };
  render(
    <TestProviders services={createTestServices({ api, apiHandle: handle })}>
      <HarnessMenu sessionId={SAMPLE_SESSION_ID} running={false} />
    </TestProviders>,
  );
  return { sent };
}

const harnessButton = (name: string) => screen.findByRole('button', { name: t('code.agent.harness.label', { name }) });

describe('the Harness menu and Convert harness', () => {
  it('lists every harness from the server, picks OpenCode by its id, and names it', async () => {
    const { sent } = await setup();
    fireEvent.click(await harnessButton(t('code.agent.harness.cuckCode')));
    const codex = await screen.findByRole('menuitem', {
      name: t('code.agent.harness.itemOf', {
        name: 'Codex',
        description: 'OpenAI’s Codex CLI on your ChatGPT plan (signed in through Codex) or an OpenAI key.',
      }),
    });
    expect(codex).not.toHaveAttribute('aria-disabled', 'true');
    const opencode = await screen.findByRole('menuitem', {
      name: t('code.agent.harness.itemOf', {
        name: 'OpenCode',
        description: 'OpenCode on your API keys or local models (never a subscription).',
      }),
    });
    expect(screen.getByRole('menuitem', { name: t('code.agent.harness.claudeCodeItem') })).toBeInTheDocument();
    fireEvent.click(opencode);
    await waitFor(() => {
      expect(sent).toContainEqual({ peer: null, harness: 'opencode' });
    });
    expect(await harnessButton('OpenCode')).toBeInTheDocument();
  });

  it('Convert harness offers Codex with what comes along, and converts to it with the conversation carried', async () => {
    const { sent } = await setup();
    fireEvent.click(await harnessButton(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.convert') }));
    const dialog = await screen.findByRole('dialog', { name: t('code.agent.convert.title') });
    const codex = await within(dialog).findByRole('radio', {
      name: new RegExp(`^${t('code.agent.convert.option', { name: 'Codex' })}`),
    });
    expect(codex).toBeEnabled();
    fireEvent.click(codex);
    expect(within(dialog).getByText(t('code.agent.convert.carries', { name: 'Codex' }))).toBeInTheDocument();
    expect(within(dialog).getByText(t('code.agent.convert.carry.resume'))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: t('code.agent.convert.confirm', { name: 'Codex' }) }));
    await waitFor(() => {
      expect(sent).toContainEqual({ peer: null, harness: 'codex' });
    });
    expect(await harnessButton('Codex')).toBeInTheDocument();
  });

  it('Convert harness says what comes along, and converts to Claude Code', async () => {
    const { sent } = await setup();
    fireEvent.click(await harnessButton(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.convert') }));
    const dialog = await screen.findByRole('dialog', { name: t('code.agent.convert.title') });
    fireEvent.click(
      within(dialog).getByRole('radio', {
        name: new RegExp(`^${t('code.agent.convert.option', { name: 'Claude Code' })}`),
      }),
    );
    expect(within(dialog).getByText(t('code.agent.convert.carries', { name: 'Claude Code' }))).toBeInTheDocument();
    expect(within(dialog).getByText(t('code.agent.convert.carry.conversation'))).toBeInTheDocument();
    expect(within(dialog).getByText(t('code.agent.convert.staysHere'))).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole('switch', { name: t('code.agent.convert.carryConversation', { name: 'Claude Code' }) }),
    );
    fireEvent.click(
      within(dialog).getByRole('button', { name: t('code.agent.convert.confirm', { name: 'Claude Code' }) }),
    );
    await waitFor(() => {
      expect(sent).toContainEqual({ peer: null, claudeCode: true, carryConversation: false });
    });
  });

  it('offers nothing to convert to where only this app’s agent can answer (negative control)', async () => {
    await setup({ ...DEFAULT_SCENARIO, endpoints: { listChatHarnesses: { variant: 'empty' } } });
    fireEvent.click(await harnessButton(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.convert') }));
    const dialog = await screen.findByRole('dialog', { name: t('code.agent.convert.title') });
    expect(await within(dialog).findByText(t('code.agent.convert.noneAvailable'))).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        t('code.agent.convert.refused', {
          reason: 'OpenCode needs an API-key account; add one in Settings › My AI accounts.',
        }),
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        t('code.agent.convert.refused', {
          reason: 'Codex isn’t installed on this machine (the `codex` command was not found).',
        }),
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('code.agent.convert.confirmNone') })).toBeDisabled();
  });
});
