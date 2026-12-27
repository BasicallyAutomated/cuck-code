/**
 * The Code tab with the coding workspace switched off (`CAPABILITIES.code.enabled` pinned off): no tab, no palette
 * command, no prefetch, and the route only says the workspace is off — without a single request.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: false, terminal: true, tests: true, git: true, languageServer: true },
  }),
);
import type { ApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { CodePage } from '../../../../src/features/code/CodePage.tsx';
import { feature } from '../../../../src/features/code/feature.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

describe('code.enabled off', () => {
  it('the manifest has no tab, no command and no prefetch (the route stays: a link says it is off)', () => {
    expect(feature.nav).toBeUndefined();
    expect(feature.commands).toEqual([]);
    expect(feature.prefetch).toBeUndefined();
    expect(feature.routes[0].id).toBe('code');
  });

  it('the page says the workspace is off and asks the API nothing', () => {
    const calls: string[] = [];
    const api = new Proxy({} as ApiClient, {
      get: (_target, property) => {
        calls.push(String(property));
        return () => Promise.reject(new Error('no request expected'));
      },
    });
    render(
      <TestProviders services={createTestServices({ api })}>
        <MemoryRouter initialEntries={['/code?project=proj-tiny-math&do=tests']}>
          <CodePage />
        </MemoryRouter>
      </TestProviders>,
    );
    expect(screen.getByText(t('code.off.title'))).toBeInTheDocument();
    // Nothing of the Code tab's: the page header's bell (A2.40: in every header) asks only for its own count.
    expect(calls.filter((name) => name !== 'subscribe' && name !== 'getNotificationCount')).toEqual([]);
  });
});
