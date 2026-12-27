/**
 * The Done and Documents panels (A2b.2, A2b.3, A2b.4) in their four states (loading, empty, error, populated), at a
 * desktop width and at a phone's: each state draws what it says, nothing is cut off sideways, and the populated
 * panels act (the Done panel saves a changed required set as a new version from the version it showed; the Documents
 * panel edits a document into a new version from its current one).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import type { AsyncState } from '@cuckcode/ui';
import type { CodeDoneView, ProjectDocuments } from '../../../src/api/contract/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { DocumentsContent } from '../../../src/features/code/panels/documents/DocumentsContent.tsx';
import { DoneContent, type DoneEdit } from '../../../src/features/code/panels/done/DoneContent.tsx';
import { SAMPLE_DONE_VIEW } from '../../../src/mocks/done-definitions.mock.ts';
import { SAMPLE_DOCUMENTS, SAMPLE_HANDOFF } from '../../../src/mocks/project-documents.mock.ts';

afterEach(async () => {
  await cleanup();
});

const done = en.code.done;
const docs = en.code.projectDocs;
const ERROR = { code: 'unavailable', message: 'down', retryable: true, requestId: 'r' } as const;
const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

const EMPTY_DONE: CodeDoneView = { ...SAMPLE_DONE_VIEW, definition: null, versions: [], proposal: null, verdicts: [] };
const EMPTY_DOCS: ProjectDocuments = {
  ...SAMPLE_DOCUMENTS,
  documents: SAMPLE_DOCUMENTS.documents.map((doc) => ({ ...doc, current: null, excerpt: '' })),
};

const noSideways = async (): Promise<void> => {
  await expect.poll(() => document.documentElement.scrollWidth <= window.innerWidth + 1, { timeout: 2_000 }).toBe(true);
};

describe.each(SIZES)('the Done panel at $name width', ({ width, height }) => {
  const draw = async (state: AsyncState<CodeDoneView>, saved: { definition: number; edit: DoneEdit }[] = []) => {
    await page.viewport(width, height);
    await render(
      <DoneContent
        state={state}
        saving={false}
        onSave={(definition, edit) => saved.push({ definition: definition.version, edit })}
        onAccept={() => undefined}
        onDrop={() => undefined}
      />,
    );
  };

  it('loading: the region is busy and named', async () => {
    await draw({ status: 'loading' });
    await expect.element(page.getByRole('region', { name: done.label })).toHaveAttribute('aria-busy', 'true');
    await noSideways();
  });

  it('empty: says there is no definition and how /init drafts one', async () => {
    await draw({ status: 'success', data: EMPTY_DONE });
    await expect.element(page.getByText(done.emptyTitle)).toBeVisible();
    await expect.element(page.getByText(done.emptyHelp)).toBeVisible();
    await noSideways();
  });

  it('error: says it is unavailable and retries', async () => {
    let retried = 0;
    await draw({ status: 'error', error: ERROR, retry: () => (retried += 1) });
    await expect.element(page.getByText(done.unavailable)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: en.errors.retry }));
    expect(retried).toBe(1);
    await noSideways();
  });

  it('populated: checks, the draft, verdicts with "proves nothing"; a changed required set saves', async () => {
    const saved: { definition: number; edit: DoneEdit }[] = [];
    await draw({ status: 'success', data: SAMPLE_DONE_VIEW }, saved);
    await expect.element(page.getByText('Checks (version 3)').first()).toBeVisible();
    await expect.element(page.getByText('pnpm build', { exact: true })).toBeVisible();
    await expect.element(page.getByText(done.proposalTitle).first()).toBeVisible();
    await expect.element(page.getByText('Left out: pnpm run build (exited 1)')).toBeVisible();
    await expect.element(page.getByText(done.returned)).toBeVisible();
    await expect.element(page.getByText(/src\/round\.snapshot\.test\.ts proves nothing/)).toBeVisible();
    await expect.element(page.getByText(/6 mutants planted, 4 caught/)).toBeVisible();
    const save = page.getByRole('button', { name: done.save });
    await expect.element(save).toBeDisabled();
    await userEvent.click(page.getByRole('checkbox', { name: done.required }).nth(2));
    await expect.element(save).toBeEnabled();
    await userEvent.click(save);
    expect(saved).toEqual([{ definition: 3, edit: { required: ['tests', 'build', 'lint'], mutationEnabled: true } }]);
    await noSideways();
  });
});

describe.each(SIZES)('the Documents panel at $name width', ({ width, height }) => {
  const draw = async (
    state: AsyncState<ProjectDocuments>,
    saved: { kind: string; body: string; base: number | null }[] = [],
  ) => {
    await page.viewport(width, height);
    await render(
      <DocumentsContent
        state={state}
        loadBody={(kind) => Promise.resolve(kind === 'handoff' ? SAMPLE_HANDOFF.body : '')}
        saving={null}
        onSave={(kind, body, base) => saved.push({ kind, body, base })}
      />,
    );
  };

  it('loading: the region is busy and named', async () => {
    await draw({ status: 'loading' });
    await expect.element(page.getByRole('region', { name: docs.label })).toHaveAttribute('aria-busy', 'true');
    await noSideways();
  });

  it('empty: says sessions write them, and a person may start one', async () => {
    await draw({ status: 'success', data: EMPTY_DOCS });
    await expect.element(page.getByText(docs.emptyTitle)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: docs.start }));
    await expect.element(page.getByText(docs.kind.brief)).toBeVisible();
    await expect.element(page.getByText(docs.notWritten).first()).toBeVisible();
    await noSideways();
  });

  it('error: says they are unavailable and retries', async () => {
    let retried = 0;
    await draw({ status: 'error', error: ERROR, retry: () => (retried += 1) });
    await expect.element(page.getByText(docs.unavailable)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: en.errors.retry }));
    expect(retried).toBe(1);
    await noSideways();
  });

  it('populated: each document with its version and author; an edit saves from the current version', async () => {
    const saved: { kind: string; body: string; base: number | null }[] = [];
    await draw({ status: 'success', data: SAMPLE_DOCUMENTS }, saved);
    await expect.element(page.getByText(docs.kind.handoff)).toBeVisible();
    await expect.element(page.getByText('Version 2')).toBeVisible();
    await expect.element(page.getByText(docs.author.agent).first()).toBeVisible();
    await expect.element(page.getByText(docs.author.person)).toBeVisible();
    await expect.element(page.getByText(docs.notWritten)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: docs.edit }).nth(2));
    const field = page.getByRole('textbox', { name: docs.kind.handoff });
    await expect.element(field).toHaveValue(SAMPLE_HANDOFF.body);
    await userEvent.fill(field, 'Negatives are done too.');
    await userEvent.click(page.getByRole('button', { name: docs.save }));
    expect(saved).toEqual([{ kind: 'handoff', body: 'Negatives are done too.', base: 2 }]);
    await noSideways();
  });
});
