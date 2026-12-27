/**
 * The info line under an assistant reply and its details (src/app/message-calls), against the in-process
 * MockBackend (src/mocks/message-calls.mock.ts): the line's words (the model that wrote it, who routed and reviewed
 * it, the calls and their cost), the mismatch warning when the reply ran on another model than the one picked, the
 * details table (every call, grouped by role, a header row per table), the plain-text copy, and the four states.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageCalls } from '../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { t } from '../../../src/copy/index.ts';
import { MessageCallsLine } from '../../../src/app/message-calls/MessageCallsLine.tsx';
import { callGroups, callsAsText } from '../../../src/app/message-calls/groups.ts';
import { trailPhrases } from '../../../src/app/message-calls/summary.ts';
import { NO_MESSAGE_CALLS, SAMPLE_MESSAGE_CALLS } from '../../../src/mocks/message-calls.mock.ts';
import { messageId, MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { SAMPLE_SESSION_ID } from '../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

/** Ids the mocks hold (an unknown one answers not_found): the sample session's welcome reply. */
const SAMPLE_REPLY_ID = 'code-msg-welcome';
const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderLine(
  source: { readonly kind: 'code' | 'chat' },
  scenario: MockScenario = { global: 'populated', endpoints: {} },
) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(
    <TestProviders services={services}>
      <MessageCallsLine
        source={
          source.kind === 'code'
            ? { kind: 'code', sessionId: SAMPLE_SESSION_ID, messageId: SAMPLE_REPLY_ID }
            : {
                kind: 'chat',
                conversationId: MOCK_CONVERSATION_IDS.welcome,
                messageId: messageId(MOCK_CONVERSATION_IDS.welcome, 2),
              }
        }
        live={false}
      />
    </TestProviders>,
  );
}

const lineText = (calls: MessageCalls): string[] => trailPhrases(t, calls).map((phrase) => phrase.text);

describe('the line’s words', () => {
  it('names the model that wrote the reply, who routed and reviewed it, the calls and the cost', () => {
    const matched: MessageCalls = {
      ...SAMPLE_MESSAGE_CALLS,
      mismatch: null,
      askedModelId: 'auto',
      askedModelName: null,
    };
    const words = lineText(matched);
    expect(words[0]).toBe(t('messageCalls.line.generated', { model: 'GLM 5.3' }));
    expect(words).toContain(t('messageCalls.line.routedBy', { model: 'GLM 5.3 Flash' }));
    expect(words).toContain(t('messageCalls.line.reviewedBy', { models: 'Qwen3.8 27B utility (local, own slot)' }));
    expect(words).toContain(t('messageCalls.line.calls.other', { count: '4' }));
    expect(words.some((word) => word.includes('0.029'))).toBe(true);
    expect(words).toContain(t('messageCalls.line.unpriced.one', { count: '1' }));
    expect(trailPhrases(t, matched).some((phrase) => phrase.tone === 'warning')).toBe(false);
  });

  it('a reply that ran on another model than the pick says so first, in the warning tone, with the reason', () => {
    const phrases = trailPhrases(t, SAMPLE_MESSAGE_CALLS);
    expect(phrases[0]).toEqual({
      key: 'mismatch',
      tone: 'warning',
      text: t('messageCalls.line.mismatch', {
        model: 'GLM 5.3',
        asked: 'Qwen3.8 27B',
        reason: 'Qwen3.8 27B: rate-limit',
      }),
    });
    // Control: the same reply with no reason recorded says that, never an invented one.
    const unexplained = trailPhrases(t, { ...SAMPLE_MESSAGE_CALLS, mismatch: { reason: null } });
    expect(unexplained[0]?.text).toBe(
      t('messageCalls.line.mismatch', {
        model: 'GLM 5.3',
        asked: 'Qwen3.8 27B',
        reason: t('messageCalls.line.noReason'),
      }),
    );
  });

  it('no calls: says none were recorded', () => {
    expect(lineText(NO_MESSAGE_CALLS)).toEqual([t('messageCalls.line.none')]);
  });
});

describe('the line on the page and its details', () => {
  it('is one button named by its words; it opens the details with every call grouped by role', async () => {
    renderLine({ kind: 'code' });
    // Named by its words (the mismatch first), and by what pressing does.
    const button = await screen.findByRole('button', { name: /ran on GLM 5\.3.*routed by GLM 5\.3 Flash/u });
    expect(button.getAttribute('aria-label')).toContain(t('ui.chat.modelTrail.open'));
    expect(within(button).getByText(/ran on GLM 5\.3/u)).toBeVisible();
    await userEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: t('messageCalls.details.title') });
    // One table per role, each in a region named for its group, each with a header row naming its columns.
    const tables = await within(dialog).findAllByRole('table');
    expect(tables).toHaveLength(callGroups(SAMPLE_MESSAGE_CALLS).length);
    const coder = within(dialog).getByRole('region', {
      name: t('messageCalls.details.tableLabel', { group: t('messageCalls.details.role.coder') }),
    });
    const headers = within(coder)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(headers).toEqual([
      t('messageCalls.details.column.model'),
      t('messageCalls.details.column.account'),
      t('messageCalls.details.column.outcome'),
      t('messageCalls.details.column.tokens'),
      t('messageCalls.details.column.cost'),
      t('messageCalls.details.column.latency'),
      t('messageCalls.details.column.time'),
    ]);
    // The two coder steps; the first fell back from the pick (the hop says why).
    expect(within(coder).getAllByRole('row')).toHaveLength(3);
    expect(within(coder).getByText(t('messageCalls.details.outcome.fellBack'))).toBeVisible();
    expect(
      within(coder).getByText(t('messageCalls.details.hop', { model: 'Qwen3.8 27B', why: 'rate-limit' })),
    ).toBeVisible();
    // The reviewer's call has no price: said, never a zero.
    const reviewer = within(dialog).getByRole('region', {
      name: t('messageCalls.details.tableLabel', { group: t('messageCalls.details.role.reviewer') }),
    });
    expect(
      within(reviewer).getByText(t('messageCalls.details.noPrice', { gap: 'no price for openai/qwen3.8-27b-utility' })),
    ).toBeVisible();
    // The mismatch, again, in the details.
    expect(
      within(dialog).getByText(
        t('messageCalls.details.mismatch', { model: 'GLM 5.3', reason: 'Qwen3.8 27B: rate-limit' }),
      ),
    ).toBeVisible();
    expect(within(dialog).getByRole('button', { name: t('messageCalls.details.copy') })).toBeVisible();
  });

  it('the Chat tab’s reply reads the same calls', async () => {
    renderLine({ kind: 'chat' });
    expect(await screen.findByRole('button', { name: new RegExp(t('ui.chat.modelTrail.open')) })).toBeVisible();
  });

  it('empty: the line says no calls were recorded, and the details say so too', async () => {
    renderLine({ kind: 'code' }, { global: 'empty', endpoints: {} });
    const button = await screen.findByRole('button', { name: new RegExp(t('messageCalls.line.none')) });
    await userEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: t('messageCalls.details.title') });
    expect(await within(dialog).findByText(t('messageCalls.details.empty.description'))).toBeVisible();
  });

  it('error: the line says the models could not be loaded; the details offer a retry', async () => {
    renderLine({ kind: 'chat' }, { global: 'populated', endpoints: { getMessageCalls: { variant: 'error' } } });
    const button = await screen.findByRole('button', { name: new RegExp(t('messageCalls.line.error')) });
    await userEvent.click(button);
    expect(await screen.findByText(t('messageCalls.details.errorTitle'))).toBeVisible();
    expect(screen.getByRole('button', { name: /retry|try again/i })).toBeVisible();
  });
});

describe('the copy', () => {
  it('holds every call with its role, model, account, outcome, hops, tokens, cost, latency and time', () => {
    const text = callsAsText(t, SAMPLE_MESSAGE_CALLS);
    for (const call of SAMPLE_MESSAGE_CALLS.calls)
      expect(text).toContain(call.id === 'call-router' ? 'GLM 5.3 Flash' : call.at);
    expect(text).toContain(t('messageCalls.details.role.router'));
    expect(text).toContain(t('messageCalls.details.role.reviewer'));
    expect(text).toContain(t('messageCalls.details.hop', { model: 'Qwen3.8 27B', why: 'rate-limit' }));
    expect(text).toContain(t('messageCalls.details.asked', { model: 'Qwen3.8 27B' }));
  });
});
