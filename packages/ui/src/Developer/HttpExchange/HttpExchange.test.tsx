import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { HttpExchange } from './HttpExchange.tsx';

afterEach(cleanup);

const REQUEST = { method: 'POST' as const, url: 'https://x.example.com/hook', headers: [], body: '{}' };

describe('HttpExchange', () => {
  it('opens on the response with the outcome line; the request is a tab away', async () => {
    render(
      <HttpExchange
        label={t('gallery.developers.httpExchange.label')}
        request={REQUEST}
        response={{ status: 200, headers: [], body: '{"received":true}' }}
        durationMs={182}
      />,
    );
    expect(screen.getByText(t('ui.httpExchange.answeredIn', { status: 200, ms: 182 }))).toBeVisible();
    expect(screen.getByRole('tab', { name: t('ui.httpExchange.response') })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: t('ui.httpExchange.request') }));
    expect(screen.getByText('https://x.example.com/hook')).toBeVisible();
  });

  it('with no response, says why in the Response tab', async () => {
    render(
      <HttpExchange
        label={t('gallery.developers.httpExchange.timeoutLabel')}
        request={REQUEST}
        response={null}
        noResponse={t('gallery.developers.httpExchange.timeout')}
      />,
    );
    expect(screen.getByText(t('ui.httpExchange.noAnswer'))).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: t('ui.httpExchange.response') }));
    expect(screen.getByText(t('gallery.developers.httpExchange.timeout'))).toBeVisible();
  });
});
