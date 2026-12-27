/**
 * The room panel (A2.41) against the in-process mock backend (src/mocks/room.mock.ts): its four states; the posts
 * with their kinds and what they hold; Release on a held claim; a person's message posted; a claim of a machine an
 * agent holds answered with the holder and until when.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { formatDate } from '../../../../src/app/shell/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { RoomPanel } from '../../../../src/features/code/views/room/RoomView.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { MOCK_ROOM_CLAIM } from '../../../../src/mocks/room.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <RoomPanel projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
}

const region = () => screen.findByRole('region', { name: t('room.regionLabel') });
const holding = async (): Promise<HTMLElement> => {
  const heading = await screen.findByRole('heading', { level: 3, name: t('room.holding.title') });
  const section = heading.closest('section');
  if (section === null) throw new Error('no holding section');
  return section;
};

describe('the room panel', () => {
  it('loading: a busy region, no post yet', async () => {
    renderWith({ global: null, endpoints: { getCodeRoom: { variant: 'loading' } } });
    expect((await region()).getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText(MOCK_ROOM_CLAIM.text)).toBeNull();
  });

  it('error: says the room could not load', async () => {
    renderWith({ global: null, endpoints: { getCodeRoom: { variant: 'error' } } });
    expect(await screen.findByText(t('room.errorTitle'))).toBeTruthy();
  });

  it('empty: nothing posted, nothing held, the composer ready', async () => {
    renderWith({ global: null, endpoints: { getCodeRoom: { variant: 'empty' } } });
    expect(await screen.findByText(t('room.holding.none'))).toBeTruthy();
    expect(screen.getByText(t('room.empty.description'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('room.composer.send') })).toBeTruthy();
  });

  it('populated: posts with their kinds, what is held, and a release that frees it', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const held = await holding();
    expect(within(held).getByText(MOCK_ROOM_CLAIM.text)).toBeTruthy();
    expect(screen.getByText('Keep off main until the release is cut at 15:00.')).toBeTruthy();
    expect(screen.getAllByText(t('room.post.forAgent', { name: 'build-agent' })).length).toBeGreaterThan(0);
    const releases = within(held).getAllByRole('button', { name: t('room.holding.release') });
    expect(releases).toHaveLength(2);
    await userEvent.click(releases[0] as HTMLElement);
    await waitFor(() => {
      expect(within(held).getAllByRole('button', { name: t('room.holding.release') })).toHaveLength(1);
    });
  });

  it('posts a message, and a claim of a held machine names who holds it', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    await holding();
    await userEvent.type(
      screen.getByRole('textbox', { name: new RegExp(t('room.composer.text')) }),
      'Taking the docs next.',
    );
    await userEvent.click(screen.getByRole('button', { name: t('room.composer.send') }));
    expect(await screen.findByText('Taking the docs next.')).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText(t('room.composer.kind')), t('room.kind.claim'));
    await userEvent.type(screen.getByLabelText(new RegExp(t('room.composer.resource'))), 'vega');
    await userEvent.click(screen.getByRole('button', { name: t('room.composer.send') }));
    const held = t('room.composer.heldBy', {
      name: 'build-agent',
      resource: t('room.post.resource', { kind: t('room.resourceKind.machine'), name: 'vega' }),
      time: formatDate(MOCK_ROOM_CLAIM.expiresAt ?? ''),
    });
    expect(await screen.findByText(held)).toBeTruthy();
  });
});
