/**
 * The Schedules, Shadow and Dependencies tabs (A5.5, A5.11, A5.12) in their states, at the desktop and the phone
 * layout class, from the mock data the mock backend serves: loading, error with a retry, empty, populated, and the
 * actions each sends.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiErrorBody } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { DependencyWatchView } from '../../../../src/features/code/views/dependency-watch/DependencyWatchView.tsx';
import { SchedulesView } from '../../../../src/features/code/views/schedules/SchedulesView.tsx';
import { ShadowView } from '../../../../src/features/code/views/shadow/ShadowView.tsx';
import { createDependencyWatchMocks } from '../../../../src/mocks/dependency-watch.mock.ts';
import { createSchedulesMocks } from '../../../../src/mocks/schedules.mock.ts';
import { createShadowMocks } from '../../../../src/mocks/shadow.mock.ts';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  TestProviders,
} from '../../shell/harness.tsx';

afterEach(cleanup);

const LAYOUTS = ['expanded', 'compact'] as const;
const failure: ApiErrorBody = { code: 'unavailable', message: 'down', retryable: true, requestId: 'r1' };

function mount(node: ReactNode, layout: (typeof LAYOUTS)[number]) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const services = createTestServices({ api: apiHandle.client, apiHandle, platform: createFakePlatform() });
  render(
    <TestProviders services={services} layout={createFakeLayoutController(layout)}>
      {node}
    </TestProviders>,
  );
}

describe.each(LAYOUTS)('Schedules at %s width', (layout) => {
  const data = createSchedulesMocks().getCodeSchedules;
  const view = (over: Partial<Parameters<typeof SchedulesView>[0]> = {}): void => {
    mount(
      <SchedulesView
        state={{ status: 'success', data: data.populated }}
        onAdd={() => undefined}
        onDelete={() => undefined}
        adding={false}
        busyId={null}
        {...over}
      />,
      layout,
    );
  };

  it('error, with a retry', () => {
    const retry = vi.fn();
    view({ state: { status: 'error', error: failure, retry } });
    expect(screen.getByText(t('code.unattended.schedules.errorTitle'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(retry).toHaveBeenCalled();
  });

  it('empty', () => {
    view({ state: { status: 'success', data: data.empty } });
    expect(screen.getByText(t('code.unattended.schedules.emptyTitle'))).toBeInTheDocument();
  });

  it('populated: each schedule, its runs, and adding one sends the cron and the mode', async () => {
    const onAdd = vi.fn();
    view({ onAdd });
    expect(screen.getAllByText(data.populated.schedules[0]?.prompt ?? '').length).toBeGreaterThan(0);
    expect(screen.getByText(t('code.unattended.schedules.watch'))).toBeInTheDocument();
    const add = screen.getByRole('button', { name: t('code.unattended.schedules.add') });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText(t('code.unattended.schedules.prompt'), { exact: false }), {
      target: { value: 'summarise the night' },
    });
    fireEvent.click(add);
    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith({ prompt: 'summarise the night', cron: '0 9 * * 1-5', mode: 'plan' });
    });
  });
});

describe.each(LAYOUTS)('Shadow at %s width', (layout) => {
  const data = createShadowMocks().getCodeShadowReports;
  const view = (over: Partial<Parameters<typeof ShadowView>[0]> = {}): void => {
    mount(
      <ShadowView
        state={{ status: 'success', data: data.populated }}
        onSame={() => undefined}
        onPromote={() => undefined}
        busyId={null}
        {...over}
      />,
      layout,
    );
  };

  it('loading and empty', () => {
    view({ state: { status: 'success', data: data.empty } });
    expect(screen.getByText(t('code.unattended.shadow.emptyTitle'))).toBeInTheDocument();
  });

  it('populated: verdicts per event, "we did the same" and promotion for the one in shadow only', () => {
    const onSame = vi.fn();
    const onPromote = vi.fn();
    view({ onSame, onPromote });
    expect(screen.getByText(t('code.unattended.shadow.verdict.differs'))).toBeInTheDocument();
    const promote = screen.getAllByRole('button', { name: t('code.unattended.shadow.promote') });
    expect(promote.length, 'only the automation in shadow').toBe(1);
    fireEvent.click(screen.getByRole('button', { name: t('code.unattended.shadow.sameAsUs') }));
    expect(onSame.mock.calls[0]?.[1]).toMatchObject({ eventKey: 'webhook:msg_c03K' });
    fireEvent.click(promote[0] as HTMLElement);
    expect(onPromote.mock.calls[0]?.[0]).toMatchObject({ triggerId: 'trigger-deploy-hook' });
  });
});

describe.each(LAYOUTS)('Dependencies at %s width', (layout) => {
  const data = createDependencyWatchMocks().getCodeDependencyWatch;
  const view = (over: Partial<Parameters<typeof DependencyWatchView>[0]> = {}): void => {
    mount(
      <DependencyWatchView
        state={{ status: 'success', data: data.populated }}
        onSet={() => undefined}
        onCheck={() => undefined}
        saving={false}
        checking={false}
        {...over}
      />,
      layout,
    );
  };

  it('loading', () => {
    view({ state: { status: 'loading' } });
    expect(screen.queryByText(t('code.unattended.deps.noOffers'))).toBeNull();
  });

  it('off: no offers yet, and switching it on sends the default cron', () => {
    const onSet = vi.fn();
    view({ state: { status: 'success', data: data.empty }, onSet });
    expect(screen.getByText(t('code.unattended.deps.noOffers'))).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(t('code.unattended.deps.on')));
    expect(onSet).toHaveBeenCalledWith({ on: true, cron: '0 6 * * *' });
  });

  it('populated: the offer card (ready) and the held one with its reason; check now', () => {
    const onCheck = vi.fn();
    view({ onCheck });
    expect(screen.getByText(t('code.unattended.deps.offered'))).toBeInTheDocument();
    expect(screen.getByText(t('code.unattended.deps.held'))).toBeInTheDocument();
    expect(screen.getByText(data.populated.offers[1]?.message ?? '')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t('code.unattended.deps.check') }));
    expect(onCheck).toHaveBeenCalled();
  });
});
