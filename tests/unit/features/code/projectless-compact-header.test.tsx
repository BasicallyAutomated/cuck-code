/**
 * A chat on sessions on a phone keeps its conversation in view: the header's Harness menu is an icon there (its name
 * stays its label), so the title and the header's controls keep to one line instead of three, which left the
 * conversation a sliver between the header and the composer (e2e chat/states.spec.ts, "the thread keeps a usable
 * share of the viewport", on a Pixel: 197 px of 838). On wider layouts it keeps its words.
 *
 * Negative control: before this, the compact header drew "Harness: Cuck Code" in words.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

afterEach(cleanup);

async function openChat(layout: 'expanded' | 'compact') {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const chat = await handle.client.startProjectlessChat({});
  const api = {
    ...handle.client,
    getCodeSessionRunsOn: async (...args: Parameters<typeof handle.client.getCodeSessionRunsOn>) => ({
      ...(await handle.client.getCodeSessionRunsOn(...args)),
      peer: null,
      machine: null,
      engine: { kind: 'agent' as const },
    }),
  };
  renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
    services: createTestServices({
      api,
      apiHandle: handle,
      markdown: {
        store: { get: () => undefined, subscribe: () => () => undefined },
        openStream: () => undefined,
        closeStream: () => undefined,
        renderMessages: () => Promise.resolve(),
      } as unknown as MarkdownClient,
    }),
    layout: createFakeLayoutController(layout),
  });
  return handle;
}

const harnessName = () => t('code.agent.harness.label', { name: t('code.agent.harness.cuckCode') });

describe('the header of a chat on sessions', () => {
  it('on a phone: the Harness menu is an icon, named by its label', async () => {
    const handle = await openChat('compact');
    const harness = await screen.findByRole('button', { name: harnessName() }, { timeout: 5000 });
    expect(harness.textContent).not.toContain(harnessName());
    handle.dispose();
  });

  it('on a wide layout: the Harness menu says it in words', async () => {
    const handle = await openChat('expanded');
    const harness = await screen.findByRole('button', { name: harnessName() }, { timeout: 5000 });
    expect(harness.textContent).toContain(harnessName());
    handle.dispose();
  });
});
