/**
 * The shared-chat viewer (/shared/:token; issue engine-documents-assistants: "a shared link has no viewing page yet",
 * so a chat's Share copied the bare token): a link a chat's Share made opens read only (title, byline, messages, no
 * action), an unknown token and a revoked one each say the link does not work, and /shared alone says what the page is
 * for. Over the in-process mock backend, through the real route module.
 *
 * Negative control: before this change there was no `shared` feature (featureItemPath('shared', token) was null, so
 * ShareAction's link was the token alone) and no page to render.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { featureItemPath } from '../../../../src/app/feature-links.ts';
import { t } from '../../../../src/copy/index.ts';
import { Component as SharedRoute } from '../../../../src/features/shared/route.tsx';
import { createChatTestEnv, disposeChatTestEnvs } from '../../chat/harness.tsx';
import { pageTitle } from '../../pages/page-states.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    sharing: { conversations: true },
  }),
);

beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

function open(env: ReturnType<typeof createChatTestEnv>, url: string) {
  render(
    <TestProviders services={env.services}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/shared/:token?" element={<SharedRoute />} />
        </Routes>
      </MemoryRouter>
    </TestProviders>,
  );
}

describe('the shared chat page', () => {
  it('a share link is the page’s, not the bare token', () => {
    expect(featureItemPath('shared', 'abc')).toBe('/shared/abc');
  });

  it('opens a shared chat read only: its title, who shared it, its messages and no action', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({ title: 'Trip to Lisbon' });
    const sent = env.services.api.sendCodeMessage(
      chat.id,
      { clientMessageId: 'u1', assistantClientMessageId: 'a1', content: 'Plan three days in Lisbon' },
      { onEvent: () => undefined },
    );
    expect((await sent.done).kind).toBe('completed');
    const share = await env.services.api.shareConversation(chat.id, { access: 'view', visibility: 'org' });
    open(env, `/shared/${share.link?.token ?? ''}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Trip to Lisbon' }, { timeout: 8000 })).toBeVisible();
    expect(await screen.findByText(t('shared.viewOnly'), undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText('Plan three days in Lisbon')).toBeInTheDocument();
    // Read only: nothing to write in and nothing to continue.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /continue/i })).toBeNull();
  });

  it('an unknown token says the link does not work', async () => {
    open(createChatTestEnv(), '/shared/no-such-token-0000000000');
    expect(await screen.findByText(t('shared.gone.title'), undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText(t('shared.gone.description'))).toBeInTheDocument();
  });

  it('a revoked link says so too', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({ title: 'Revoked' });
    const share = await env.services.api.shareConversation(chat.id, { access: 'view', visibility: 'org' });
    await env.services.api.unshareConversation(chat.id);
    open(env, `/shared/${share.link?.token ?? ''}`);
    expect(await screen.findByText(t('shared.gone.title'), undefined, { timeout: 8000 })).toBeInTheDocument();
  });

  it('/shared alone says what the page is for', () => {
    open(createChatTestEnv(), '/shared');
    expect(screen.getByRole('heading', { level: 1, name: pageTitle('shared') })).toBeInTheDocument();
    expect(screen.getByText(t('shared.empty.title'))).toBeInTheDocument();
  });
});
