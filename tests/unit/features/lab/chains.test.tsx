/**
 * Lab › Models › Chains by job: the editor's pure parts (add, remove, replace, move, the picker), and the section
 * against the in-process MockBackend: a model is added, replaced and removed, each change saved and shown.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelChain } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChainsSection } from '../../../../src/features/lab/models/ChainsSection.tsx';
import {
  addEntry,
  moveEntry,
  pickableModels,
  removeEntry,
  replaceEntry,
} from '../../../../src/features/lab/models/chain-edit.ts';
import { createModelsMocks } from '../../../../src/mocks/models.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const MODELS = createModelsMocks().listModelCatalogue.populated.models;
const CHAIN: ModelChain = createModelsMocks().listModelChains.populated.chains[0] as ModelChain;
const ids = (entries: readonly { modelId: string }[]) => entries.map((entry) => entry.modelId);

describe('the chain editor’s pure parts', () => {
  it('add appends once; remove, replace and move keep the others in order; every entry carries the job’s needs', () => {
    expect(ids(addEntry(CHAIN, 'anthropic/claude-opus-5-5'))).toEqual([
      'anthropic/claude-sonnet-5-5',
      'fireworks/glm-5p3',
      'anthropic/claude-opus-5-5',
    ]);
    expect(ids(addEntry(CHAIN, 'fireworks/glm-5p3'))).toEqual(ids(CHAIN.entries));
    expect(ids(removeEntry(CHAIN, 0))).toEqual(['fireworks/glm-5p3']);
    expect(ids(replaceEntry(CHAIN, 0, 'anthropic/claude-opus-5-5'))).toEqual([
      'anthropic/claude-opus-5-5',
      'fireworks/glm-5p3',
    ]);
    // Replacing with a model already elsewhere in the chain changes nothing (a model is listed once).
    expect(ids(replaceEntry(CHAIN, 0, 'fireworks/glm-5p3'))).toEqual(ids(CHAIN.entries));
    expect(ids(moveEntry(CHAIN, 1, -1))).toEqual(['fireworks/glm-5p3', 'anthropic/claude-sonnet-5-5']);
    expect(ids(moveEntry(CHAIN, 0, -1))).toEqual(ids(CHAIN.entries));
    for (const entry of addEntry(CHAIN, 'anthropic/claude-opus-5-5')) expect(entry.requires).toEqual(['tools']);
  });

  it('the picker offers listed models that can do the job and are not in it, grouped by vendor', () => {
    const offered = pickableModels(MODELS, CHAIN).map((model) => model.id);
    expect(offered).toEqual(['anthropic/claude-opus-5-5', 'anthropic/claude-haiku-5-5']);
    // A retired model (Kimi K2 is not listed) is never offered; control: listed, it is, after Anthropic's.
    expect(offered).not.toContain('fireworks/kimi-k2');
    const relisted = MODELS.map((model) => (model.id === 'fireworks/kimi-k2' ? { ...model, listed: true } : model));
    expect(pickableModels(relisted, CHAIN).map((model) => model.id)).toEqual([
      'anthropic/claude-opus-5-5',
      'anthropic/claude-haiku-5-5',
      'fireworks/kimi-k2',
    ]);
    // Replacing an entry offers that entry's own model back.
    expect(pickableModels(MODELS, CHAIN, 'fireworks/glm-5p3').map((model) => model.id)).toContain('fireworks/glm-5p3');
    // A job's needs filter: a chain needing images never offers GLM.
    const vision: ModelChain = { ...CHAIN, role: 'vision', entries: [], requires: ['images'] };
    expect(pickableModels(MODELS, vision).map((model) => model.id)).not.toContain('fireworks/glm-5p3');
  });
});

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderSection(): void {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <ChainsSection models={MODELS} />
    </TestProviders>,
  );
}

const rowTitles = (): string[] =>
  within(screen.getByRole('list', { name: t('aiAccounts.models.roles.coder') }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('Chains by job against the mock backend', () => {
  it('marks an entry no account pays for, and adds, replaces and removes models', async () => {
    renderSection();
    expect(await screen.findByText(t('aiAccounts.models.chain.status.noAccount'))).toBeInTheDocument();

    // the Coder's row is the first; the Embedder's and Reranker's have their own
    fireEvent.click(screen.getAllByRole('button', { name: t('aiAccounts.models.chain.add') })[0] as HTMLElement);
    const add = await screen.findByRole('dialog');
    const picker = within(add).getByRole('combobox');
    // Grouped by vendor, and a retired model is not offered.
    expect(within(picker).getByRole('group', { name: t('aiAccounts.accounts.vendors.anthropic') })).toBeInTheDocument();
    expect(picker.textContent).not.toContain('Kimi K2');
    fireEvent.change(picker, { target: { value: 'anthropic/claude-opus-5-5' } });
    fireEvent.click(within(add).getByRole('button', { name: t('aiAccounts.models.chain.dialog.add') }));
    await waitFor(() => {
      expect(rowTitles().some((title) => title.includes('3. Claude Opus'))).toBe(true);
    });
    expect(screen.getByText(t('aiAccounts.models.custom'))).toBeInTheDocument();

    const first = within(screen.getByRole('list', { name: t('aiAccounts.models.roles.coder') })).getAllByRole(
      'listitem',
    )[0] as HTMLElement;
    fireEvent.click(within(first).getByRole('button', { name: t('aiAccounts.models.chain.replace') }));
    const replace = await screen.findByRole('dialog');
    fireEvent.change(within(replace).getByRole('combobox'), { target: { value: 'anthropic/claude-haiku-5-5' } });
    fireEvent.click(within(replace).getByRole('button', { name: t('aiAccounts.models.chain.dialog.replace') }));
    await waitFor(() => {
      expect(rowTitles()[0]).toContain('1. Claude Haiku');
    });

    const glm = within(screen.getByRole('list', { name: t('aiAccounts.models.roles.coder') }))
      .getAllByRole('listitem')
      .find((item) => item.textContent.includes('GLM')) as HTMLElement;
    fireEvent.click(within(glm).getByRole('button', { name: t('aiAccounts.models.chain.remove') }));
    await waitFor(() => {
      expect(rowTitles().join(' ')).not.toContain('GLM');
    });
    const titles = rowTitles();
    expect(titles).toHaveLength(2);
    expect(titles[0]).toMatch(/^1\. Claude Haiku/);
    expect(titles[1]).toMatch(/^2\. Claude Opus/);
  });

  it('the Embedder row lists the server’s default, and offers the Fireworks and local Qwen3 Embedding 8B', async () => {
    renderSection();
    const list = await screen.findByRole('list', { name: t('aiAccounts.models.roles.embedder') });
    expect(screen.getByText(t('aiAccounts.models.shippedEnvironment'))).toBeInTheDocument();
    expect(screen.queryByText(t('aiAccounts.models.chain.empty'))).toBeNull();
    const row = within(list).getAllByRole('listitem')[0] as HTMLElement;
    expect(row.textContent).toContain('Qwen3 Embedding 8B (Fireworks)');
    // one model: no second one is added, it is replaced
    fireEvent.click(within(row).getByRole('button', { name: t('aiAccounts.models.chain.replace') }));
    const dialog = await screen.findByRole('dialog');
    const picker = within(dialog).getByRole('combobox');
    expect(picker.textContent).toContain('Qwen3 Embedding 8B (local)');
    expect(picker.textContent).not.toContain('Claude');
    expect(picker.textContent).not.toContain('Reranker');
    fireEvent.change(picker, { target: { value: 'openai/qwen3-embedding-8b' } });
    fireEvent.click(within(dialog).getByRole('button', { name: t('aiAccounts.models.chain.dialog.replace') }));
    await waitFor(() => {
      expect(
        within(screen.getByRole('list', { name: t('aiAccounts.models.roles.embedder') })).getAllByRole('listitem')[0]
          ?.textContent,
      ).toContain('Qwen3 Embedding 8B (local)');
    });
    expect(await screen.findByText(t('aiAccounts.models.inUse.free'))).toBeInTheDocument();
  });

  it('the Reranker row offers only rerank models', () => {
    const reranker = createModelsMocks().listModelChains.populated.chains.find((chain) => chain.role === 'reranker');
    expect(reranker).toBeDefined();
    expect(pickableModels(MODELS, reranker as ModelChain).map((model) => model.id)).toEqual([
      'fireworks/qwen3-reranker-8b',
      'openai/qwen3-reranker-0.6b',
    ]);
  });
});
