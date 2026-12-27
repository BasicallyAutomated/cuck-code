import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiErrorBody } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import type { AsyncState } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { StateView } from './StateView.tsx';

afterEach(cleanup);

const label = t('gallery.states.label');
const outside = t('gallery.actions.primary');
const error: ApiErrorBody = { code: 'network', message: 'socket hang up', retryable: true, requestId: 'req-42' };

function view(state: AsyncState<readonly string[]>) {
  return (
    <StateView state={state} label={label} isEmpty={(items) => items.length === 0}>
      {(items) => (
        <ul>
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </StateView>
  );
}

describe('StateView', () => {
  it('loading: a named, busy region with an announced placeholder', () => {
    render(view({ status: 'loading' }));
    const region = screen.getByRole('region', { name: label });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(t('states.loadingSection', { section: label }));
  });

  it('error: catalog copy for the code (never the raw message) and a working retry', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(view({ status: 'error', error, retry }));
    const region = screen.getByRole('region', { name: label });
    expect(region).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByRole('alert')).toHaveTextContent(t('errors.code.network'));
    expect(region).not.toHaveTextContent(error.message);
    await user.click(screen.getByRole('button', { name: t('errors.retry') }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('error: the request id is behind a collapsed disclosure', async () => {
    const user = userEvent.setup();
    render(view({ status: 'error', error }));
    const toggle = screen.getByRole('button', { name: t('ui.errorState.details') });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(t('errors.requestId', { requestId: 'req-42' }))).not.toBeVisible();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(t('errors.requestId', { requestId: 'req-42' }))).toBeVisible();
  });

  it('empty: EmptyState with the default catalog title', () => {
    render(view({ status: 'success', data: [] }));
    expect(screen.getByRole('region', { name: label })).toHaveAttribute('data-state', 'empty');
    expect(screen.getByText(t('states.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('success: renders the children with the data', () => {
    render(view({ status: 'success', data: ['a', 'b'] }));
    expect(screen.getByRole('region', { name: label })).toHaveAttribute('data-state', 'success');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('Retry keeps focus in the section: on the busy region while loading, then on the new Retry', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const { rerender } = render(view({ status: 'error', error, retry }));
    const region = screen.getByRole('region', { name: label });
    // The region is a focus target, never a tab stop of its own.
    expect(region).toHaveAttribute('tabindex', '-1');

    await user.tab();
    expect(screen.getByRole('button', { name: t('errors.retry') })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(retry).toHaveBeenCalledTimes(1);

    // The refetch has no data yet: the error UI (and the focused Retry) is replaced by the placeholder.
    rerender(view({ status: 'loading' }));
    expect(region).toHaveFocus();
    expect(region).toHaveAttribute('aria-busy', 'true');

    // It fails again: focus lands on the new Retry, not on <body>.
    rerender(view({ status: 'error', error, retry }));
    expect(screen.getByRole('button', { name: t('errors.retry') })).toHaveFocus();

    // And when it succeeds, focus stays on the section with its content.
    rerender(view({ status: 'loading' }));
    rerender(view({ status: 'success', data: ['a'] }));
    expect(region).toHaveFocus();
  });

  it('never pulls focus into the section when the user was elsewhere', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <>
        <Button>{outside}</Button>
        {view({ status: 'error', error, retry: vi.fn() })}
      </>,
    );
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: t('errors.retry') })).toHaveFocus();
    // The user moves on before the state changes.
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: outside })).toHaveFocus();
    rerender(
      <>
        <Button>{outside}</Button>
        {view({ status: 'loading' })}
      </>,
    );
    expect(screen.getByRole('button', { name: outside })).toHaveFocus();
  });
});
