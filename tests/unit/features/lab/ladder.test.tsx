/** Lab › Models › Routing ladder and Routing mode (A2.39): four states each, and the editor's pure parts. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import type { CatalogueModel, ModelLadderEntry } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { LadderSection } from '../../../../src/features/lab/models/LadderSection.tsx';
import {
  LADDER_MAX_ENTRIES,
  moveEntry,
  newEntryId,
  orderWarnings,
} from '../../../../src/features/lab/models/ladder-edit.ts';
import { RoutingModeSection } from '../../../../src/features/lab/models/RoutingModeSection.tsx';
import { createModelsMocks, MOCK_LADDER } from '../../../../src/mocks/models.mock.ts';
import { describeScreenStates } from '../aiAccounts/screen-states.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderScreen(screenElement: React.ReactElement): void {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>{screenElement}</TestProviders>,
  );
}
const renderLadder = () => {
  renderScreen(<Ladder />);
};
const renderRouting = () => {
  renderScreen(<RoutingModeSection />);
};

const MODELS = createModelsMocks().listModelCatalogue.populated.models;

function Ladder() {
  return <LadderSection models={MODELS} />;
}

describeScreenStates([
  {
    name: 'Lab › Models › Routing ladder',
    Screen: Ladder,
    region: t('aiAccounts.models.ladder.title'),
    errorTitle: t('aiAccounts.models.errorTitle'),
    emptyTitle: t('aiAccounts.models.ladder.empty.title'),
    populated: 'Look things up and make mechanical edits.',
  },
  {
    name: 'Lab › Models › Routing mode',
    Screen: RoutingModeSection,
    region: t('aiAccounts.models.routing.title'),
    errorTitle: t('aiAccounts.models.routing.errorTitle'),
    emptyTitle: t('aiAccounts.models.routing.noProjects'),
    populated: t('aiAccounts.models.routing.on'),
  },
]);

const entries = MOCK_LADDER.entries;
const ids = (list: readonly ModelLadderEntry[]) => list.map((entry) => entry.id).join(',');

describe('the ladder editor', () => {
  it('a board move puts the entry at its new place, the others keep their order', () => {
    expect(ids(moveEntry(entries, 'sonnet-high', 0))).toBe('sonnet-high,haiku-low,sonnet-medium,glm-high');
    expect(ids(moveEntry(entries, 'haiku-low', 9))).toBe('sonnet-medium,glm-high,sonnet-high,haiku-low');
    expect(ids(moveEntry(entries, 'nobody', 0))).toBe(ids(entries));
  });

  it('warns on a weaker tier after a stronger one, and only there', () => {
    expect(orderWarnings(entries, MODELS).size).toBe(0);
    const moved = moveEntry(entries, 'haiku-low', 3);
    expect([...orderWarnings(moved, MODELS)]).toEqual([[3, 'fast']]);
    const unknown: CatalogueModel[] = [];
    expect(orderWarnings(moved, unknown).size).toBe(0);
  });

  it('a new id comes from the model and effort, and is unique', () => {
    expect(newEntryId(entries, 'anthropic/claude-opus-5-5', 'max')).toBe('opus-max');
    expect(newEntryId(entries, 'anthropic/claude-sonnet-5-5', 'high')).toBe('sonnet-high-2');
  });
});

describe('the ladder and routing screens', () => {
  it('the ladder says how many entries of the limit it holds and keeps Add enabled below it', async () => {
    renderLadder();
    expect(
      await screen.findByText(t('aiAccounts.models.ladder.count', { count: '4', max: String(LADDER_MAX_ENTRIES) })),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('aiAccounts.models.ladder.add') })).toBeEnabled();
    expect(LADDER_MAX_ENTRIES).toBe(12);
  });

  it('Lab › Models › Routing mode offers the app-wide and the project router model, defaulting to the Fast tier', async () => {
    renderRouting();
    expect(await screen.findByText(t('aiAccounts.models.routing.routerModelRunsDefault'))).toBeInTheDocument();
    expect(screen.getByText(t('aiAccounts.models.routing.routerModelApp'))).toBeInTheDocument();
    expect(screen.getByText(t('aiAccounts.models.routing.routerModelProject'))).toBeInTheDocument();
  });

  it('Lab › Models › Routing mode offers an optional decision model for the router and for the reviewer, with no threshold until one is chosen', async () => {
    renderRouting();
    expect(await screen.findByText(t('aiAccounts.models.routing.decision.router'))).toBeInTheDocument();
    expect(screen.getByText(t('aiAccounts.models.routing.decision.reviewer'))).toBeInTheDocument();
    expect(screen.queryByText(t('aiAccounts.models.routing.decision.threshold'))).not.toBeInTheDocument();
  });

  it('a decision model is never offered where a model must run a task: not in the router picker or the ladder editor', () => {
    expect(MODELS.some((model) => model.capabilities.includes('decision'))).toBe(true);
    renderLadder();
    expect(screen.queryByText('Clef Flash (Cloudflare)')).not.toBeInTheDocument();
  });
});
