/**
 * The online repositories panel against the in-process mock backend (src/mocks/online-repos.mock.ts): its states; a
 * clean new version merged; a conflicting one never merged here but handed to the chat with what git needs; a push
 * that asks first; adding one by its address alone.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { OnlineReposList } from '../../../../src/features/code/views/online-repos/OnlineReposView.tsx';
import { fileList, nameOf, shortUrl } from '../../../../src/features/code/views/online-repos/words.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { COLLEAGUE, ORIGINAL, OWN_COPY } from '../../../../src/mocks/online-repos.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderWith(scenario: MockScenario): string[] {
  const asked: string[] = [];
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <OnlineReposList projectId={SAMPLE_PROJECT_ID} onAsk={(request) => asked.push(request)} />
    </TestProviders>,
  );
  return asked;
}

const card = async (name: string): Promise<HTMLElement> => {
  const item = (await screen.findByRole('heading', { level: 3, name })).closest('li');
  if (item === null) throw new Error(`no card for ${name}`);
  return item;
};
const mergeButton = { name: t('onlineRepos.actions.merge', { branch: 'main' }) };
const pushButton = { name: t('onlineRepos.actions.push') };

describe('the online repositories panel', () => {
  it('loading, error and empty', async () => {
    renderWith({ global: null, endpoints: { listOnlineRepos: { variant: 'loading' } } });
    const region = await screen.findByRole('region', { name: t('onlineRepos.regionLabel') });
    expect(region.getAttribute('aria-busy')).toBe('true');
    cleanup();
    renderWith({ global: null, endpoints: { listOnlineRepos: { variant: 'error' } } });
    expect(await screen.findByText(t('onlineRepos.errorTitle'))).toBeTruthy();
    cleanup();
    renderWith({ global: null, endpoints: { listOnlineRepos: { variant: 'empty' } } });
    expect(await screen.findByText(t('onlineRepos.empty.title'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('onlineRepos.add.button') })).toBeTruthy();
  });

  it('merges a new version that merges cleanly', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const original = await card(ORIGINAL.name);
    expect(within(original).getByText(t('onlineRepos.status.incoming', { count: '3' }))).toBeTruthy();
    // Read only: it never offers to push there.
    expect(within(original).queryByRole('button', pushButton)).toBeNull();
    await userEvent.click(within(original).getByRole('button', mergeButton));
    expect(await screen.findByText(t('onlineRepos.merge.done', { name: ORIGINAL.name }))).toBeTruthy();
    await waitFor(async () => {
      expect(within(await card(ORIGINAL.name)).queryByRole('button', mergeButton)).toBeNull();
    });
  });

  it('hands a conflicting version to the chat, with the fetched ref and the files', async () => {
    const asked = renderWith({ global: 'populated', endpoints: {} });
    const colleague = await card(COLLEAGUE.name);
    expect(within(colleague).queryByRole('button', mergeButton)).toBeNull();
    expect(within(colleague).getByText('src/theme/colors.css')).toBeTruthy();
    await userEvent.click(within(colleague).getByRole('button', { name: t('onlineRepos.conflicts.ask') }));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(`git merge ${COLLEAGUE.ref}`);
    expect(asked[0]).toContain('src/theme/dark.css');
  });

  it('asks before a push, and says when it is there', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    await userEvent.click(within(await card(OWN_COPY.name)).getByRole('button', pushButton));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(new RegExp(shortUrl(OWN_COPY.url)))).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: t('onlineRepos.push.confirm') }));
    expect(await screen.findByText(t('onlineRepos.push.done', { name: OWN_COPY.name }))).toBeTruthy();
  });

  it('adds one by its address, and says what is wrong with one that is not https', async () => {
    renderWith({ global: 'populated', endpoints: { listOnlineRepos: { variant: 'empty' } } });
    await userEvent.click(await screen.findByRole('button', { name: t('onlineRepos.add.button') }));
    const url = await screen.findByRole('textbox', { name: new RegExp(t('onlineRepos.add.url')) });
    const submit = screen.getByRole('button', { name: t('onlineRepos.add.submit') });
    await userEvent.type(url, 'git@github.com:you/app.git');
    await userEvent.click(submit);
    expect((await screen.findAllByText(t('onlineRepos.add.notHttps'))).length).toBeGreaterThan(0);
    await userEvent.clear(url);
    await userEvent.type(url, 'https://github.com/you/your-app.git');
    await userEvent.click(submit);
    expect(await screen.findByRole('heading', { level: 3, name: 'your-app' })).toBeTruthy();
  });
});

describe('its words', () => {
  it('names, shortens and lists', () => {
    expect(nameOf('https://github.com/you/your-app.git')).toBe('your-app');
    expect(nameOf('https://example.com/a/b/?x=1')).toBe('b');
    expect(shortUrl('https://github.com/you/your-app.git')).toBe('github.com/you/your-app');
    expect(fileList(['a', 'b', 'c'], 2)).toBe('a, b, …');
  });
});
