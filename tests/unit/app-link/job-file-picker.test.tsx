/**
 * P.5, "Send a file…": the file tree over the project's own listing. Picking a file sends THAT path; a refused entry
 * (environment file, the project data folder, git, over 50 MiB, a link out of the project) is shown with its reason
 * and cannot be picked; loading, empty and error states; keyboard use. The server's own refusal of a forced path is
 * proven against the real endpoint in server/features/app-link/verify-app-link-remote.test.ts §17.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { AppLinkJobFileSent, CodeTreeEntry, CodeTreeListing } from '../../../src/api/contract/index.ts';
import { LINKED_PROJECT_JOB } from '../../../src/mocks/app-link.mock.ts';
import { AppLinkSection } from '../../../src/app/app-link/AppLinkSection.tsx';
import { DATA_FOLDER, PICKER_MAX_BYTES } from '../../../src/app/app-link/job-file-rules.ts';
import { t } from '../../../src/copy/index.ts';
import { readFileSync } from 'node:fs';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const entry = (path: string, over: Partial<CodeTreeEntry> = {}): CodeTreeEntry => ({
  name: path.split('/').at(-1) ?? path,
  path,
  kind: 'file',
  size: 10,
  git: null,
  outsideRoot: false,
  ...over,
});
const listing = (entries: readonly CodeTreeEntry[], path = '.'): CodeTreeListing => ({
  path,
  entries,
  truncated: false,
});

async function openPicker(
  tree: (path: string | undefined, skip: number | undefined) => Promise<CodeTreeListing>,
  options: { readonly projectFolder?: string; readonly sent?: AppLinkJobFileSent } = {},
) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const listTree = vi
    .spyOn(handle.client, 'listCodeTree')
    .mockImplementation((_project, query) => tree(query.path, query.skip));
  const send = vi.spyOn(handle.client, 'sendAppLinkProjectFile');
  if (options.sent !== undefined) send.mockResolvedValue(options.sent);
  if (options.projectFolder !== undefined) {
    const folder = options.projectFolder;
    vi.spyOn(handle.client, 'getAppLinkProjectJob').mockImplementation((projectId) =>
      Promise.resolve({ ...LINKED_PROJECT_JOB, projectId, projectFolder: folder }),
    );
  }
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <AppLinkSection />
    </TestProviders>,
  );
  const list = await screen.findByRole('list', { name: t('appLink.jobs.listTitle') });
  const row = within(list).getByText('Tiny math').closest('li');
  if (row === null) throw new Error('no row');
  await userEvent.click(await within(row).findByRole('button', { name: t('appLink.jobs.files.action') }));
  const dialog = await screen.findByRole('dialog', { name: t('appLink.jobs.files.title', { project: 'Tiny math' }) });
  return { dialog, send, listTree };
}

describe('Send a file… picker (P.5)', () => {
  it('mirrors the server’s size ceiling', () => {
    const server = readFileSync('server/features/app-link/job-files.ts', 'utf8');
    expect(server).toContain(`JOB_FILE_MAX_BYTES = ${String(PICKER_MAX_BYTES / 1024 / 1024)} * 1024 * 1024`);
  });

  it('picks a file in a folder and sends that path', async () => {
    const { dialog, send } = await openPicker((path) =>
      Promise.resolve(
        path === 'docs'
          ? listing([entry('docs/spec.txt')], 'docs')
          : listing([entry('docs', { kind: 'dir', size: 0 })]),
      ),
    );
    const sendButton = within(dialog).getByRole('button', { name: t('appLink.jobs.files.send') });
    expect(sendButton).toBeDisabled();
    await userEvent.click(
      await within(dialog).findByRole('button', { name: t('appLink.jobs.files.openFolder', { name: 'docs' }) }),
    );
    await userEvent.click(await within(dialog).findByRole('button', { name: 'spec.txt' }));
    expect(within(dialog).getByText(t('appLink.jobs.files.chosen', { path: 'docs/spec.txt' }))).toBeInTheDocument();
    await userEvent.click(sendButton);
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('proj-tiny-math', { path: 'docs/spec.txt' });
    });
  });

  it('shows refused entries with the reason and never picks them', async () => {
    const { dialog, send } = await openPicker(() =>
      Promise.resolve(
        listing([
          entry('.env'),
          entry('.env.local'),
          entry(DATA_FOLDER, { kind: 'dir', size: 0 }),
          entry('big.bin', { size: PICKER_MAX_BYTES + 1 }),
          entry('link.txt', { outsideRoot: true }),
          entry('ok.txt'),
        ]),
      ),
    );
    await within(dialog).findByRole('button', { name: 'ok.txt' });
    for (const name of ['.env', '.env.local', 'big.bin', 'link.txt']) {
      const button = within(dialog).getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(button);
    }
    expect(within(dialog).getAllByText(t('appLink.jobs.files.refusedEnv'), { exact: false })).toHaveLength(2);
    expect(within(dialog).getByText(t('appLink.jobs.files.refusedTooLarge'), { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByText(t('appLink.jobs.files.refusedOutside'), { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByText(t('appLink.jobs.files.refusedDataFolder'), { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByText(t('appLink.jobs.files.noneChosen'))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('appLink.jobs.files.send') })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it('works from the keyboard', async () => {
    const { dialog, send } = await openPicker(() => Promise.resolve(listing([entry('a.txt')])));
    const file = await within(dialog).findByRole('button', { name: 'a.txt' });
    file.focus();
    await userEvent.keyboard('{Enter}');
    expect(within(dialog).getByText(t('appLink.jobs.files.chosen', { path: 'a.txt' }))).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it('says so when the project has no files, and when they cannot be read (with a retry)', async () => {
    const empty = await openPicker(() => Promise.resolve(listing([])));
    expect(await within(empty.dialog).findByText(t('appLink.jobs.files.emptyFolder'))).toBeInTheDocument();
    cleanup();
    let fail = true;
    const broken = await openPicker(() =>
      fail ? Promise.reject(new Error('boom')) : Promise.resolve(listing([entry('a.txt')])),
    );
    expect(await within(broken.dialog).findByText(t('appLink.jobs.files.readFailed'))).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(broken.dialog).getByRole('button', { name: t('appLink.jobs.files.retry') }));
    expect(await within(broken.dialog).findByRole('button', { name: 'a.txt' })).toBeInTheDocument();
  });

  it('follows a folder past the listing’s limit: "Show more files" reads the next page', async () => {
    const { dialog, listTree } = await openPicker((_path, skip) =>
      Promise.resolve(
        skip === undefined
          ? { path: '.', entries: [entry('a.txt'), entry('b.txt')], truncated: true, next: 2 }
          : { path: '.', entries: [entry('c.txt')], truncated: false },
      ),
    );
    await within(dialog).findByRole('button', { name: 'b.txt' });
    expect(within(dialog).queryByRole('button', { name: 'c.txt' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('appLink.jobs.files.moreFiles') }));
    expect(await within(dialog).findByRole('button', { name: 'c.txt' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'a.txt' })).toBeInTheDocument();
    // The cursor is the listing's own, and the last page ends the button.
    expect(listTree.mock.calls.map(([, query]) => query.skip).filter((skip) => skip !== undefined)).toEqual([2]);
    expect(within(dialog).queryByRole('button', { name: t('appLink.jobs.files.moreFiles') })).not.toBeInTheDocument();
  });

  it('greys out the install’s configured data folder, not the brand’s default', async () => {
    const { dialog } = await openPicker(
      () =>
        Promise.resolve(
          listing([entry('.custom-data', { kind: 'dir', size: 0 }), entry(DATA_FOLDER, { kind: 'dir', size: 0 })]),
        ),
      { projectFolder: '.custom-data' },
    );
    const configured = await within(dialog).findByRole('button', {
      name: t('appLink.jobs.files.openFolder', { name: '.custom-data' }),
    });
    expect(configured).toBeDisabled();
    const brandDefault = within(dialog).getByRole('button', {
      name: t('appLink.jobs.files.openFolder', { name: DATA_FOLDER }),
    });
    expect(brandDefault).not.toBeDisabled();
  });

  it('after “not permitted”, offers to ask the job’s file manager and sends that', async () => {
    const { dialog, send } = await openPicker(() => Promise.resolve(listing([entry('a.txt')])), {
      sent: { projectId: 'proj-tiny-math', path: 'a.txt', sent: false, refusal: 'files-not-permitted' },
    });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'a.txt' }));
    expect(within(dialog).queryByRole('button', { name: t('appLink.jobs.files.askManager') })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('appLink.jobs.files.send') }));
    const ask = await within(dialog).findByRole('button', { name: t('appLink.jobs.files.askManager') });
    send.mockResolvedValue({
      projectId: 'proj-tiny-math',
      path: 'a.txt',
      sent: true,
      fileId: 'f1',
      launchSiteJobId: 'ls-job-1',
      placement: 'offered',
      offerId: 'o1',
    });
    await userEvent.click(ask);
    await waitFor(() => {
      expect(send).toHaveBeenLastCalledWith('proj-tiny-math', { path: 'a.txt', offer: true });
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('says a transfer the hub is still placing is refused by name', async () => {
    const { dialog } = await openPicker(() => Promise.resolve(listing([entry('a.txt')])), {
      sent: { projectId: 'proj-tiny-math', path: 'a.txt', sent: false, refusal: 'transfer-in-flight' },
    });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'a.txt' }));
    await userEvent.click(within(dialog).getByRole('button', { name: t('appLink.jobs.files.send') }));
    expect(await within(dialog).findByText(t('appLink.jobs.files.refused.transfer-in-flight'))).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: t('appLink.jobs.files.askManager') })).not.toBeInTheDocument();
  });
});
