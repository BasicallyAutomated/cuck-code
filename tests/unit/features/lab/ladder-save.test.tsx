/**
 * Lab › Models › Routing ladder, saving (2026-12-02: four `PUT /v1/models/ladder` 400s said only "couldn't
 * save"): the entry dialog counts against the contract's limits and refuses what the server would, empty examples are
 * dropped, and a save the server still refuses names the entry and the field.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { ApiRequestError } from '../../../../src/api/client.ts';
import { MODEL_LADDER_LIMITS, type ModelLadderEntry } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { LadderEntryDialog } from '../../../../src/features/lab/models/LadderEntryDialog.tsx';
import { LadderSection } from '../../../../src/features/lab/models/LadderSection.tsx';
import { cleanExamples, ladderSaveProblem } from '../../../../src/features/lab/models/ladder-edit.ts';
import { createModelsMocks, MOCK_LADDER } from '../../../../src/mocks/models.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const MODELS = createModelsMocks().listModelCatalogue.populated.models;
const LIMIT = MODEL_LADDER_LIMITS;
const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const first = MOCK_LADDER.entries[0] as ModelLadderEntry;

function renderDialog(entry: ModelLadderEntry, onSave = vi.fn()) {
  render(
    <TestProviders services={createTestServices()}>
      <LadderEntryDialog
        open
        onOpenChange={() => undefined}
        editing={{ entry, index: 0 }}
        entries={MOCK_LADDER.entries}
        models={MODELS}
        pending={false}
        onSave={onSave}
        onRemove={() => undefined}
      />
    </TestProviders>,
  );
  return onSave;
}

const save = () => {
  fireEvent.click(screen.getByRole('button', { name: t('aiAccounts.models.ladder.dialog.save') }));
};

describe('reading a refused save', () => {
  it('finds the entry and the field in the schema message and in the server check message', () => {
    expect(ladderSaveProblem('Invalid body: entries.2.description: too_big')).toEqual({
      index: 2,
      field: 'description',
    });
    expect(ladderSaveProblem('Invalid body: entries.0.examples.3: too_small')).toEqual({ index: 0, field: 'examples' });
    expect(ladderSaveProblem('Invalid body: entries: too_big')).toEqual({ index: null, field: 'entries' });
    expect(ladderSaveProblem('Entry 4 (modelId): This model is not in the catalogue.')).toEqual({
      index: 3,
      field: 'modelId',
    });
    expect(ladderSaveProblem('Only an organisation manager may change the model ladder.')).toBeNull();
  });

  it('drops empty examples and trims the rest', () => {
    expect(cleanExamples([' grep ', '', '   ', 'tail'])).toEqual(['grep', 'tail']);
  });
});

describe('the entry dialog against the limits', () => {
  it('counts the description and blocks one past the limit', () => {
    const onSave = renderDialog({ ...first, description: 'x'.repeat(LIMIT.descriptionLength + 1) });
    expect(
      screen.getByText(
        t('aiAccounts.models.ladder.dialog.characters', {
          count: String(LIMIT.descriptionLength + 1),
          max: String(LIMIT.descriptionLength),
        }),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(t('aiAccounts.models.ladder.dialog.whenTooLong', { max: String(LIMIT.descriptionLength) }))
        .length,
    ).toBeGreaterThan(0);
    save();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a 267-character description (the Qwen entry) fits and saves', () => {
    const onSave = renderDialog({ ...first, description: 'q'.repeat(267) });
    expect(
      screen.getByText(
        t('aiAccounts.models.ladder.dialog.characters', { count: '267', max: String(LIMIT.descriptionLength) }),
      ),
    ).toBeInTheDocument();
    save();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('counts the examples, marks one past its limit and blocks the save', () => {
    const long = 'y'.repeat(LIMIT.exampleLength + 1);
    const onSave = renderDialog({ ...first, examples: ['grep', long] });
    expect(
      screen.getByText(t('aiAccounts.models.ladder.dialog.examplesHelp', { count: '2', max: String(LIMIT.examples) })),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        t('aiAccounts.models.ladder.dialog.exampleCount', {
          count: String(LIMIT.exampleLength + 1),
          max: String(LIMIT.exampleLength),
        }),
      ),
    ).toBeInTheDocument();
    save();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('drops an empty example before saving', () => {
    const onSave = renderDialog({ ...first, examples: ['grep', '  ', 'tail'] });
    save();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect((onSave.mock.calls[0]?.[0] as ModelLadderEntry).examples).toEqual(['grep', 'tail']);
  });
});

describe('a save the server refuses', () => {
  it("names the entry and the field's rule, not only that it failed", async () => {
    const handle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(handle);
    const refused = new ApiRequestError({
      code: 'validation',
      message: 'Invalid body: entries.1.description: too_big',
      retryable: false,
      requestId: 'req-1',
    });
    const api = new Proxy(handle.client, {
      get: (target, key, receiver): unknown =>
        key === 'setModelLadder' ? () => Promise.reject(refused) : Reflect.get(target, key, receiver),
    });
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <LadderSection models={MODELS} />
      </TestProviders>,
    );
    await screen.findByText(first.description);
    fireEvent.click(screen.getByRole('button', { name: t('aiAccounts.models.ladder.add') }));
    fireEvent.change(screen.getByLabelText(t('aiAccounts.models.ladder.dialog.when'), { exact: false }), {
      target: { value: 'Long refactors.' },
    });
    save();
    const second = MOCK_LADDER.entries[1] as ModelLadderEntry;
    expect(
      await screen.findByText(
        t('aiAccounts.models.ladder.reasonAt', {
          n: '2',
          id: second.id,
          reason: t('aiAccounts.models.ladder.reason.description', { max: String(LIMIT.descriptionLength) }),
        }),
      ),
    ).toBeInTheDocument();
  });
});
