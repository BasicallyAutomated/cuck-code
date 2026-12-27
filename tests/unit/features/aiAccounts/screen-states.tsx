/**
 * The four states (loading, error, empty, populated) of an AI account screen against the in-process MockBackend: one
 * describe per screen. The shared AI-account screens use it (screens.test.tsx), and so does a tab that shows one of
 * its own (Lab › Models, tests/unit/features/lab/models.test.tsx), so that test goes with the tab when it is removed.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import type { GlobalState } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderIn(Screen: ComponentType, state: GlobalState): void {
  const apiHandle = createInProcessApiClient({
    scenario: { global: state, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <Screen />
    </TestProviders>,
  );
}

export interface ScreenCase {
  readonly name: string;
  readonly Screen: ComponentType;
  readonly region: CopyText;
  readonly errorTitle: CopyText;
  readonly emptyTitle: CopyText;
  /** A string only the populated data shows. */
  readonly populated: string;
}

/** One describe per screen: its four states, and never a key on it. */
export function describeScreenStates(cases: readonly ScreenCase[]): void {
  for (const { name, Screen, region, errorTitle, emptyTitle, populated } of cases) {
    describe(name, () => {
      it('loading: a busy named region', async () => {
        renderIn(Screen, 'loading');
        expect(await screen.findByRole('region', { name: region })).toHaveAttribute('aria-busy', 'true');
      });

      it('error: the error state with retry', async () => {
        renderIn(Screen, 'error');
        const view = await screen.findByRole('region', { name: region });
        const alert = await within(view).findByRole('alert');
        expect(alert).toHaveTextContent(errorTitle);
        expect(within(alert).getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
      });

      it('empty: the empty state', async () => {
        renderIn(Screen, 'empty');
        const view = await screen.findByRole('region', { name: region });
        await waitFor(() => {
          expect(view).toHaveAttribute('aria-busy', 'false');
        });
        expect(within(view).getByText(emptyTitle)).toBeInTheDocument();
      });

      it('populated: the data, and never a key', async () => {
        renderIn(Screen, 'populated');
        expect(await screen.findByText(populated)).toBeInTheDocument();
        expect(document.body.textContent).not.toMatch(/sk-ant-|fw_[A-Za-z0-9]{12}/);
      });
    });
  }
}
