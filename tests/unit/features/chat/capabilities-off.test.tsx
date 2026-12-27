/**
 * Every chat capability switched off (config/capabilities.ts › chat): the new chat's composer has no Add menu or model
 * row and starts a chat without a model; the list has no search field, pinned group or actions; no agent controls (no
 * temporary toggle, assistant picker, "/" prompts, tools menu or context meter), and none of the switched-off
 * capabilities' requests (listModels, setMessageFeedback, selectMessageVersion, editMessage, updateConversation,
 * deleteConversation, createUpload, listAssistants, listPrompts, getConversationContext, updateConversationContext).
 *
 * Test update (one chat, step 17, owner-approved): the cases that opened a chat-store assistant conversation (a reply
 * with parts, versions, Edit, files, math, the canvas, the old composer in a thread) went with that view; an open
 * chat is the one chat's surface (the Code tab's projectless page), and New chat is the composer the Chat tab keeps.
 */
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { t } from '../../../../src/copy/index.ts';
import { SEED_PROMPTS } from '../../../../src/mocks/agents.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, settle, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { openList, openNewChat, requested, screen } from './conversation.tsx';

// Every chat switch, named (so the capabilities map lists this file as each one's off-state test; the first test
// fails when a new chat switch is missing here).
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    chat: {
      attachments: false,
      editing: false,
      branching: false,
      thinking: false,
      toolCalls: false,
      citations: false,
      feedback: false,
      modelPicker: false,
      conversationActions: false,
      search: false,
      math: false,
      diagrams: false,
      canvas: false,
      temporary: false,
      assistantPicker: false,
      promptInsert: false,
      contextTools: false,
      usage: false,
      richCanvas: false,
      richComposer: false,
      researchRuns: false,
    },
    // The Chat tab's assistant chats are the Code tab's (one chat, step 17: without it the tab has messages only).
    code: { enabled: true },
    // Apps in the chat share the canvas's side panel: off too, so nothing at all opens beside the conversation.
    apps: { inChat: false },
    // Export… shares the header's More menu: off too, so the menu (and its button) is gone with the actions.
    export: { conversations: false },
  }),
);

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

/** Endpoints that belong to a switched-off capability. */
const POWER_ENDPOINTS = [
  'listModels',
  'setMessageFeedback',
  'selectMessageVersion',
  'editMessage',
  'updateConversation',
  'deleteConversation',
  'createUpload',
  'listAssistants',
  'listPrompts',
  'getConversationContext',
  'updateConversationContext',
] as const;

async function expectNoPowerRequests(env: ReturnType<typeof createChatTestEnv>): Promise<void> {
  await settle(10);
  const served = await requested(env);
  for (const endpoint of POWER_ENDPOINTS) expect(served.has(endpoint), endpoint).toBe(false);
}

/** The options menu's rows as text (opening it when it is there); empty when the composer has no options menu. */
async function optionsRows(): Promise<string> {
  const trigger = document.querySelector<HTMLElement>('[data-ui="composer-menu-trigger"]');
  if (trigger === null) return '';
  fireEvent.click(trigger);
  const menu = await waitFor(() => {
    const found = document.querySelector('[data-ui="composer-menu"]');
    if (found === null) throw new Error('menu not open');
    return found;
  });
  const text = menu.textContent;
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  return text;
}

describe('chat capabilities off', () => {
  it('pins every chat switch off', () => {
    expect(Object.entries(CAPABILITIES.chat).filter(([, on]) => on)).toEqual([]);
  });

  it('the new chat’s composer has no Add menu or model row', async () => {
    const env = createChatTestEnv();
    openNewChat(env);
    const field = await screen.findByRole('textbox', { name: t('chat.composer.label') });
    expect(screen.queryByRole('button', { name: t('chat.composer.add') })).toBeNull();
    expect(await optionsRows()).not.toContain(t('chat.composer.model'));
    // Sending still works, without a model or files: the chat starts.
    fireEvent.change(field, { target: { value: 'Hello again' } });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    await waitFor(async () => {
      expect(await requested(env)).toContain('startProjectlessChat');
    });
    const log = await env.apiHandle.requestLog();
    expect(JSON.stringify(log.filter((entry) => entry.endpoint === 'startProjectlessChat'))).not.toContain('modelId');
    await expectNoPowerRequests(env);
  });

  it('the list has no search field and no pinned group', async () => {
    const env = createChatTestEnv();
    openList(env);
    await waitFor(() => {
      expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(3);
    });
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(document.body.textContent).not.toContain(t('chat.sidebar.sections.pinned'));
    expect(document.querySelector('[data-ui="context-menu-area"]')).toBeNull();
    const log = await env.apiHandle.requestLog();
    expect(JSON.stringify(log)).not.toContain('"q"');
  });

  it('no agent controls: no temporary toggle, assistant picker, "/" prompts, tools menu or context meter', async () => {
    const env = createChatTestEnv();
    openNewChat(env);
    const field = await screen.findByRole('textbox', { name: t('chat.composer.label') });
    expect(screen.queryByRole('button', { name: t('chat.agent.temporary.toggle') })).toBeNull();
    expect(screen.queryByRole('combobox', { name: t('chat.agent.assistant.label') })).toBeNull();
    fireEvent.change(field, { target: { value: '/' } });
    await settle(10);
    // "/" is one list of commands and saved prompts (one-chat step 7, D3): with prompts off it holds no saved prompt.
    const slash = document.querySelector('[data-ui="suggestion-popup"]')?.textContent ?? '';
    for (const prompt of SEED_PROMPTS) expect(slash).not.toContain(prompt.title);
    fireEvent.change(field, { target: { value: '' } });
    // No tools and no context meter in the options menu (nor the menu at all when nothing else is in it).
    const rows = await optionsRows();
    expect(rows).not.toContain(t('chat.agent.tools.useMemory'));
    expect(document.querySelector('[data-ui="composer-menu-context"]')).toBeNull();
    expect(document.body.textContent).not.toContain(t('chat.agent.temporary.bannerTitle'));
    await expectNoPowerRequests(env);
  });
});
