/**
 * The new chat's agent controls with their switches on (config/capabilities.ts › chat: temporary, assistantPicker,
 * promptInsert, contextTools): a temporary chat from /chat (a banner; the chat starts temporary), the custom-assistant
 * picker, "/" inserting a saved prompt, and the options menu's memory and knowledge bases held until the chat starts
 * and sent with its start.
 *
 * Test update (one chat, step 17, owner-approved): a new chat starts a chat on sessions (`startProjectlessChat`), so the
 * temporary flag and the held options go with that start instead of `createConversation` + `updateConversationContext`;
 * the cases about an open chat-store conversation (its temporary banner and assistant name, its tools menu, a failed
 * change, its context meter) went with that view: an open chat is the one chat's surface (its own tests:
 * tests/unit/features/code/session-chat-settings.test.tsx, session-chat-assistant.test.tsx).
 */
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SEED_PROMPTS } from '../../../../src/mocks/agents.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openNewChat, requested, screen } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    chat: {
      temporary: true,
      assistantPicker: true,
      promptInsert: true,
      contextTools: true,
      // The plain composer field: "/" inserts prompts there only.
      richComposer: false,
    },
    // New chat starts a chat on sessions (the Code tab's).
    code: { enabled: true },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

const composer = (): HTMLTextAreaElement =>
  screen.getByRole<HTMLTextAreaElement>('textbox', { name: t('chat.composer.label') });

describe('temporary chats', () => {
  it('the toggle shows the banner and the first send starts a temporary chat', async () => {
    const env = createChatTestEnv();
    const start = vi.spyOn(env.services.api, 'startProjectlessChat');
    const create = vi.spyOn(env.services.api, 'createConversation');
    openNewChat(env);
    const toggle = await screen.findByRole('button', { name: t('chat.agent.temporary.toggle') });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(t('chat.agent.temporary.bannerOn'))).toBeTruthy();
    fireEvent.change(composer(), { target: { value: 'Something private' } });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    await waitFor(() => {
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ temporary: true }));
    });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('the assistant picker', () => {
  it('lists the custom assistants once they loaded', async () => {
    const env = createChatTestEnv();
    openNewChat(env);
    const picker = await screen.findByRole('combobox', { name: t('chat.agent.assistant.label') });
    expect(picker.textContent).toContain(t('chat.agent.assistant.default'));
    expect(await requested(env)).toContain('listAssistants');
  });

  it('shows no picker without assistants', async () => {
    const env = createChatTestEnv({ mock: 'listAssistants:empty' });
    openNewChat(env);
    await screen.findByRole('textbox', { name: t('chat.composer.label') });
    await settle(10);
    expect(screen.queryByRole('combobox', { name: t('chat.agent.assistant.label') })).toBeNull();
  });
});

describe('"/" inserts a saved prompt', () => {
  it('lists matching prompts and puts the picked one in the field', async () => {
    const env = createChatTestEnv();
    openNewChat(env);
    await screen.findByRole('textbox', { name: t('chat.composer.label') });
    expect(await requested(env)).not.toContain('listPrompts');
    const field = composer();
    fireEvent.change(field, { target: { value: '/summ' } });
    const prompt = SEED_PROMPTS[0];
    await waitFor(() => {
      expect(document.querySelector('[data-ui="suggestion-popup"]')?.textContent).toContain(prompt?.title);
    });
    expect(field).toHaveAttribute('aria-activedescendant');
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(composer().value).toBe(prompt?.body);
    });
    expect(document.querySelector('[data-ui="suggestion-popup"]')).toBeNull();
  });

  it('leaves a "/" inside a word alone', async () => {
    const env = createChatTestEnv();
    openNewChat(env);
    await screen.findByRole('textbox', { name: t('chat.composer.label') });
    fireEvent.change(composer(), { target: { value: 'and/or' } });
    await settle(10);
    expect(document.querySelector('[data-ui="suggestion-popup"]')).toBeNull();
    expect(await requested(env)).not.toContain('listPrompts');
  });
});

/** The composer's options trigger ("Options", or "Options, <model>"). */
const optionsName = new RegExp(`^${t('ui.composerMenu.trigger')}`);

describe('the options menu on a new chat', () => {
  it('memory off and a knowledge base on are held, then go with the chat’s start', async () => {
    const env = createChatTestEnv();
    const start = vi.spyOn(env.services.api, 'startProjectlessChat');
    const update = vi.spyOn(env.services.api, 'updateConversationContext');
    openNewChat(env);
    fireEvent.click(await screen.findByRole('button', { name: optionsName }));
    // The tools rows are there before anything is sent (only Model was, overnight 2026-11-19).
    const memory = await screen.findByRole('switch', { name: t('chat.agent.tools.useMemory') });
    await waitFor(() => {
      expect(memory).toBeEnabled();
    });
    expect(memory).toBeChecked();
    fireEvent.click(memory);
    await waitFor(() => {
      expect(memory).not.toBeChecked();
    });
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(t('chat.agent.tools.knowledgeGroup')) }));
    const handbook = await screen.findByRole('switch', { name: 'Company handbook' });
    fireEvent.click(handbook);
    await waitFor(() => {
      expect(handbook).toBeChecked();
    });
    // Held, not sent: there is no chat yet.
    expect(start).not.toHaveBeenCalled();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.change(composer(), { target: { value: 'How much leave do I get?' } });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    await waitFor(() => {
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ useMemory: false, knowledgeBaseIds: ['kb-handbook'] }),
      );
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('a new chat whose options were left alone starts with none of them (negative control)', async () => {
    const env = createChatTestEnv();
    const start = vi.spyOn(env.services.api, 'startProjectlessChat');
    openNewChat(env);
    fireEvent.change(await screen.findByRole('textbox', { name: t('chat.composer.label') }), {
      target: { value: 'Hello' },
    });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    await waitFor(() => {
      expect(start).toHaveBeenCalled();
    });
    const request = start.mock.calls[0]?.[0] ?? {};
    expect('useMemory' in request || 'knowledgeBaseIds' in request).toBe(false);
  });
});
