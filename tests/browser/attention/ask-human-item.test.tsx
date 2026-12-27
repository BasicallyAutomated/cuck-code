/**
 * An `ask_human` item in the attention inbox (A4e.2's inbox leg), at a desktop width and at a phone's (emulated; owner
 * D10: no real-phone checks until the end): the row names the connection's question, is marked urgent, offers Answer
 * and Dismiss and no Open (an outside connection has no page here), nothing is cut off sideways, and Answer opens the
 * question card in place.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { MemoryRouter } from 'react-router';
import type { AttentionInbox, AttentionInboxItem } from '../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { InboxView } from '../../../src/features/attention/InboxView.tsx';
import { SAMPLE_BATCH } from '../../../src/mocks/attention-inbox.mock.ts';
import {
  createFakePlatform,
  createTestQueryClient,
  createTestServices,
  TestProviders,
} from '../../unit/shell/harness.tsx';

const copy = en.attention;
const handles: ApiClientHandle[] = [];
afterEach(async () => {
  await cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

const QUESTION =
  'Should the migration run against the production database tonight, or wait for the maintenance window on Saturday morning?';

const ASK: AttentionInboxItem = {
  id: 'att-ask-001',
  kind: 'question_batch',
  projectId: 'project-001',
  source: { kind: 'connection', connectionId: 'conn-001', label: 'Claude Code on the laptop' },
  title: `Claude Code on the laptop asks: ${QUESTION}`,
  personId: 'user-001',
  // The mock backend serves one batch; the row is what is under test here.
  partId: SAMPLE_BATCH.id,
  status: 'open',
  urgency: 'high',
  createdAt: '2026-11-16T09:00:00.000Z',
  resolvedAt: null,
  read: false,
};

const INBOX: AttentionInbox = { items: [ASK], badge: { open: 1, unread: 1 } };

const noSideways = async (): Promise<void> => {
  await expect.poll(() => document.documentElement.scrollWidth <= window.innerWidth + 1, { timeout: 2_000 }).toBe(true);
};

describe.each(SIZES)('an ask_human item at $name width', ({ width, height }) => {
  const draw = async () => {
    await page.viewport(width, height);
    const handle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(handle);
    const services = createTestServices({
      api: handle.client,
      apiHandle: handle,
      platform: createFakePlatform(),
      queryClient: createTestQueryClient(),
    });
    await render(
      <TestProviders services={services}>
        <MemoryRouter initialEntries={['/attention']}>
          <InboxView inbox={INBOX} />
        </MemoryRouter>
      </TestProviders>,
    );
  };

  it('names the question, is urgent, offers Answer and Dismiss and no Open, and fits', async () => {
    await draw();
    await expect.element(page.getByText(ASK.title)).toBeVisible();
    await expect.element(page.getByText(copy.inbox.urgent)).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.inbox.answer })).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.inbox.dismiss })).toBeVisible();
    expect(page.getByRole('button', { name: copy.inbox.open }).elements()).toHaveLength(0);
    await noSideways();
  });

  it('Answer opens the question card in place, still without sideways scrolling', async () => {
    await draw();
    await userEvent.click(page.getByRole('button', { name: copy.inbox.answer }));
    await expect.element(page.getByRole('heading', { name: copy.batch.heading })).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.batch.submit }).first()).toBeVisible();
    await noSideways();
  });
});
