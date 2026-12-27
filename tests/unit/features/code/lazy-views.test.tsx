/**
 * Views of the Code tab that only open on a click load with that click, not with the tab (bundle-budgets-over,
 * 2026-12-15: "Split easy wins"): the import page (/code?import=…), the Secrets, Backups and Previews panels (their
 * tab in the side bar or bottom panel, the Previews sheet on a phone) and the Convert harness dialog (opening it from
 * the Harness menu: src/app/code/harness/HarnessMenu.test.tsx). Each view's module is replaced by a stub that
 * records when it is evaluated: importing the Code tab's modules must not evaluate it, and opening the view still
 * draws that same view's export with the same props.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Suspense, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';

/** The stubbed views' modules evaluated so far. */
const loaded = vi.hoisted(() => new Set<string>());

/** A module whose `name` export draws `<p>{label} {props as JSON}</p>`, recording its evaluation as `label`. */
async function stubModule(label: string, name: string) {
  loaded.add(label);
  const { createElement } = await import('react');
  return { [name]: (props: object) => createElement('p', null, `${label} ${JSON.stringify(props)}`) };
}

vi.mock('../../../../src/features/code/views/import/ImportPage.tsx', () => stubModule('import page', 'ImportPage'));
vi.mock('../../../../src/features/code/views/secrets/SecretsView.tsx', () => stubModule('secrets', 'SecretsView'));
vi.mock('../../../../src/features/code/views/backups/BackupsView.tsx', () => stubModule('backups', 'BackupsView'));
vi.mock('../../../../src/features/code/views/preview/PreviewsPanel.tsx', () => stubModule('previews', 'PreviewsPanel'));
vi.mock('../../../../src/app/code/harness/ConvertHarnessDialog.tsx', () =>
  stubModule('convert', 'ConvertHarnessDialog'),
);

afterEach(() => {
  cleanup();
});

const POPULATED: MockScenario = { global: 'populated', endpoints: {} };

function renderWith(ui: ReactNode, options: { readonly url?: string; readonly compact?: boolean } = {}) {
  const handle = createInProcessApiClient({
    scenario: POPULATED,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(
    <TestProviders
      services={services}
      {...(options.compact === true ? { layout: createFakeLayoutController('compact') } : {})}
    >
      <MemoryRouter initialEntries={[options.url ?? '/code']}>
        <Suspense fallback={null}>{ui}</Suspense>
      </MemoryRouter>
    </TestProviders>,
  );
}

describe('Code tab views behind a click load when opened', () => {
  it('the Code tab, its panels and its harness menus load none of them', async () => {
    await import('../../../../src/features/code/CodePage.tsx');
    await import('../../../../src/features/code/panels/lanes.ts');
    await import('../../../../src/features/code/views/runs-on/RunsOn.tsx');
    await import('../../../../src/app/code/harness/HarnessMenu.tsx');
    expect([...loaded]).toEqual([]);
  });

  it('/code?import=new draws the import page with its id', async () => {
    const { CodePage } = await import('../../../../src/features/code/CodePage.tsx');
    renderWith(<CodePage />, { url: '/code?import=new' });
    expect(await screen.findByText('import page {"importId":"new"}')).toBeTruthy();
    expect(loaded.has('import page')).toBe(true);
  });

  it('the Secrets, Backups and Previews tabs draw their views', async () => {
    const lanes = await import('../../../../src/features/code/panels/lanes.ts');
    for (const [panel, label] of [
      [lanes.secrets, 'secrets'],
      [lanes.backups, 'backups'],
      [lanes.previews, 'previews'],
    ] as const) {
      renderWith(<panel.Panel />);
      expect(await screen.findByText(`${label} {}`)).toBeTruthy();
      cleanup();
    }
  });

  it('a phone opens the Previews sheet and it draws the panel', async () => {
    const { PhonePreviews } = await import('../../../../src/features/code/views/preview/PhonePreviews.tsx');
    renderWith(<PhonePreviews />, { compact: true });
    expect(screen.queryByText('previews {}')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: t('code.previews.label') }));
    expect(await screen.findByText('previews {}')).toBeTruthy();
  });
});
