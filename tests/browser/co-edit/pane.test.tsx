/**
 * The Edit together dialog (A4g.10) on the in-process mock backend, in a real engine: it opens the shared copy in the
 * editor, shows the people on the file and the regions agents hold, says it is live, keeps what the person types
 * (the mock copy confirms it and the editor still shows it after the answer), and Save reaches the disk (the mock says
 * which revision). The server's rules are proven against the real server (tests/e2e/code.co-edit.spec.ts).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { SAMPLE_SHARED_FILE } from '../../../src/mocks/co-editing.mock.ts';
import { CoEditPane } from '../../../src/features/code/views/co-edit/CoEditPane.tsx';
import {
  createFakePlatform,
  createTestQueryClient,
  createTestServices,
  TestProviders,
} from '../../unit/shell/harness.tsx';

const copy = en.coEditing;
const handles: ApiClientHandle[] = [];
afterEach(async () => {
  await cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

async function open(): Promise<void> {
  await page.viewport(1440, 900);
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
      <CoEditPane projectId={SAMPLE_PROJECT_ID} file={{ path: SAMPLE_SHARED_FILE.path }} onClose={() => undefined} />
    </TestProviders>,
  );
}

describe('the Edit together dialog', () => {
  it('opens the shared copy with the people and the claimed regions, and keeps what is typed', async () => {
    await open();
    const editor = page.getByRole('textbox', {
      name: copy.edit.editorLabel.replace('{path}', SAMPLE_SHARED_FILE.path),
    });
    await expect.element(editor).toBeVisible();
    await expect.element(page.getByText(copy.edit.live)).toBeVisible();
    await expect.poll(() => editor.element().textContent).toContain('export function base');
    await expect.element(page.getByRole('list', { name: copy.edit.peopleLabel }).getByText('Sam')).toBeVisible();
    await expect
      .element(page.getByRole('list', { name: copy.edit.claimsLabel }).getByText('Ann: return type'))
      .toBeVisible();
    // Typing right after the last line (outside both claims): the mock copy takes it and the editor keeps it.
    await userEvent.click(editor);
    await userEvent.keyboard('{Control>}{End}{/Control}// done');
    await expect.poll(() => editor.element().textContent).toContain('// done');
    await new Promise((resolve) => setTimeout(resolve, 400));
    await expect.poll(() => editor.element().textContent).toContain('// done');
  });

  it('saves the copy to the disk', async () => {
    await open();
    await expect.element(page.getByText(copy.edit.live)).toBeVisible();
    await page.getByRole('button', { name: copy.edit.save }).click();
    await expect.element(page.getByText(copy.edit.saved.replace('{revision}', '7'))).toBeVisible();
  });
});
