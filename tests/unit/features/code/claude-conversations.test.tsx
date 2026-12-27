/**
 * Session settings › Claude Code conversation (2026-12-12, Coursework Main): the chat's conversations are listed with the one its next reply continues, and Continue this
 * conversation makes another the current one. Over the in-process mock (a fresh conversation and the original).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { MOCK_CLAUDE_CONVERSATIONS, SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { ClaudeConversations } from '../../../../src/features/code/views/sessions/ClaudeConversations.tsx';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

describe('Claude Code conversation in Session settings', () => {
  it('lists the chat’s conversations and continues the original one', async () => {
    const handle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    render(
      <TestProviders
        services={createTestServices({ api: handle.client, apiHandle: handle })}
        layout={createFakeLayoutController('expanded')}
      >
        <ClaudeConversations sessionId={SAMPLE_SESSION_ID} />
      </TestProviders>,
    );
    const group = await screen.findByRole('radiogroup', { name: String(t('code.agent.limits.conversations.title')) });
    const radios = await waitFor(() => {
      const found = group.querySelectorAll('input[type="radio"]');
      expect(found).toHaveLength(2);
      return [...found] as HTMLInputElement[];
    });
    // The fresh one (newest) continues now; the original is the other.
    expect(screen.getByText(String(t('code.agent.limits.conversations.current')))).toBeInTheDocument();
    const original = radios[1] as HTMLInputElement;
    fireEvent.click(original);
    fireEvent.click(screen.getByRole('button', { name: String(t('code.agent.limits.conversations.continue')) }));
    await waitFor(() => {
      expect(screen.getByText(String(t('code.agent.limits.conversations.already')))).toBeInTheDocument();
    });
    const listed = await handle.client.listCodeSessionClaudeConversations(SAMPLE_SESSION_ID);
    expect(listed.conversations.find((each) => each.current)?.engineSessionId).toBe(MOCK_CLAUDE_CONVERSATIONS.original);
    handle.dispose();
  });
});
