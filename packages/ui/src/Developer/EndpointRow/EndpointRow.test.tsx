import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EndpointRow } from './EndpointRow.tsx';

afterEach(cleanup);

describe('EndpointRow', () => {
  it('a button named by its method, path and summary; the current one is marked', async () => {
    const onSelect = vi.fn();
    render(
      <EndpointRow
        endpoint={{ id: 't', method: 'POST', path: '/v1/webhooks/{webhookId}/test', summary: 'testWebhook' }}
        selected
        onSelect={onSelect}
      />,
    );
    const button = screen.getByRole('button', { name: /POST \/v1\/webhooks\/\{webhookId\}\/test testWebhook/u });
    expect(button).toHaveAttribute('aria-current', 'true');
    await userEvent.click(button);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
