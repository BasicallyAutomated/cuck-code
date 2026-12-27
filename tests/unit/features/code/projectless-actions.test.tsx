/**
 * A projectless chat's messages have the chat's actions (one-chat step 1): the chat surface's Copy, Edit, Resend,
 * Regenerate, Fork and a reply's rewind, as a project's chat has them (they had none at all). Over the real page, its
 * own controller and the in-process mock engine: four turns, then Edit on the second of yours puts its words in the
 * composer, and Send takes the chat back to before it and sends the edit, leaving [1, 2′, reply′]. No files can go
 * back in a chat without a project, so nothing asks about them. Negative control: on main before this step the rows
 * had no actions group, so `findAllByRole('group', …)` fails.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

beforeEach(() => {
  localStorage.clear();
});
afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

const composer = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: new RegExp(t('code.chats.composerLabel')) });
const actionGroups = (): HTMLElement[] => screen.queryAllByRole('group', { name: t('chatSurface.message.actions') });

/** The person's words in the transcript, in order. */
const yourWords = (): string[] =>
  [...document.querySelectorAll('[data-ui="message-frame"]')]
    .filter((frame) => frame.querySelector('h2, h3')?.textContent === String(t('chatSurface.message.you')))
    .map((frame) => frame.querySelector('[data-message-content] p')?.textContent ?? '');

/** Sends `words` and waits for the reply to end (each finished message then has its actions). */
async function say(words: string, turns: number): Promise<void> {
  fireEvent.change(composer(), { target: { value: words } });
  fireEvent.keyDown(composer(), { key: 'Enter' });
  await waitFor(
    () => {
      expect(actionGroups()).toHaveLength(turns * 2);
    },
    { timeout: 8000 },
  );
}

describe('a projectless chat’s message actions', () => {
  it('Edit on the second of four turns leaves [1, 2′, reply′]', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({ api: handle.client, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
    });
    await waitFor(
      () => {
        expect(composer()).toBeEnabled();
      },
      { timeout: 5000 },
    );
    const words = ['one', 'two', 'three', 'four'];
    for (const [at, said] of words.entries()) await say(said, at + 1);
    expect(yourWords()).toEqual(words);

    // The second of yours: the reply to the first sits between them.
    const second = actionGroups()[2] as HTMLElement;
    fireEvent.click(within(second).getByRole('button', { name: /^Edit/ }));
    expect(screen.getByText(String(t('code.agent.editing.title')))).toBeVisible();
    expect(composer()).toHaveValue('two');
    fireEvent.change(composer(), { target: { value: 'two, again' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });

    await waitFor(
      () => {
        expect(yourWords()).toEqual(['one', 'two, again']);
        expect(actionGroups()).toHaveLength(4);
      },
      { timeout: 8000 },
    );
    // No files to go back: nothing asked, and the editing ended.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(String(t('code.agent.editing.title')))).toBeNull();
    expect(composer()).toHaveValue('');
    handle.dispose();
  }, 30000);

  it('offers a reply’s rewind with the conversation only (no project, no checkpoint)', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({ api: handle.client, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
    });
    await waitFor(
      () => {
        expect(composer()).toBeEnabled();
      },
      { timeout: 5000 },
    );
    await say('one', 1);
    fireEvent.click(screen.getByRole('button', { name: t('chatSurface.rewind.action') }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('radio', { name: new RegExp(String(t('chatSurface.rewind.conversation'))) }),
    ).toBeChecked();
    expect(
      within(dialog).getByRole('radio', { name: new RegExp(String(t('chatSurface.rewind.both'))) }),
    ).toBeDisabled();
    handle.dispose();
  }, 30000);
});
