/**
 * The history edge keeps one height across its states (e2e chat/paging.spec.ts "a failed page … keeps the reading
 * position to the pixel", on a phone): the failed page's line wraps on a narrow screen where "Load earlier" does not,
 * so while "Load earlier" shows, an unseen copy of that line holds its room — out of reach (hidden from assistive
 * technology, inert, after the control) — sized by the last failure's words.
 *
 * Negative control: before this, the edge held only its control, and going from Retry back to "Load earlier" moved
 * the rows below by the difference (24 px on a Pixel, the reader at the very top).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { HistoryEdge } from '../../../../src/features/code/views/HistoryEdge.tsx';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

const messages = [{ id: 'm1' } as Message];
const services = createTestServices();
const draw = (state: Parameters<typeof HistoryEdge>[0]['state']) => (
  <TestProviders services={services}>
    <HistoryEdge agent={{ loadOlder: vi.fn() }} state={state} />
  </TestProviders>
);

/** The edge's unseen copy of the failed line, if it has one. */
const sizer = (): Element | null => document.querySelector('[aria-hidden="true"][inert]');

describe('the history edge keeps one height', () => {
  it('holds the failed line’s room, unseen and out of reach, while "Load earlier" shows', () => {
    render(draw({ messages, older: 'c1', loadingOlder: false, olderError: null }));
    const loadEarlier = screen.getByRole('button', { name: t('code.agent.history.loadEarlier') });
    const room = sizer();
    expect(room).not.toBeNull();
    expect(room?.textContent).toContain(t('errors.code.server'));
    // The edge's own control comes first (Ctrl+Home and the focus hand-over take the edge's first button).
    expect(room?.parentElement?.querySelector('button')).toBe(loadEarlier);
    // Nothing of it is reachable: no second Retry, and its alert is not in the accessibility tree.
    expect(screen.queryByRole('button', { name: t('errors.retry') })).toBeNull();
    expect(screen.queryAllByRole('alert').filter((alert) => room?.contains(alert) === true)).toHaveLength(0);
  });

  it('is the failed line itself while a page has failed, then holds the last failure’s room', () => {
    const failure = { code: 'network', message: 'x', retryable: true, requestId: 'r1' } as const;
    const view = render(draw({ messages, older: 'c1', loadingOlder: false, olderError: failure }));
    expect(sizer()).toBeNull();
    expect(screen.getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
    view.rerender(draw({ messages, older: 'c1', loadingOlder: true, olderError: null }));
    expect(sizer()?.textContent).toContain(t('errors.code.network'));
  });

  it('is nothing once the session’s start is loaded', () => {
    const view = render(draw({ messages, older: null, loadingOlder: false, olderError: null }));
    expect(view.container.textContent).toBe('');
  });
});
