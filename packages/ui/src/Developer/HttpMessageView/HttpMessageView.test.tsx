import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { HttpMessageView } from './HttpMessageView.tsx';

afterEach(cleanup);

describe('HttpMessageView', () => {
  it('a request: method and URL, its headers, the JSON body pretty-printed', () => {
    render(
      <HttpMessageView
        kind="request"
        method="POST"
        url="https://tickets.example.com/hooks"
        headers={[{ name: 'webhook-id', value: 'dlv-1' }]}
        body='{"a":1}'
      />,
    );
    expect(screen.getByText('POST')).toBeVisible();
    expect(screen.getByText('https://tickets.example.com/hooks')).toBeVisible();
    expect(screen.getByRole('term')).toHaveTextContent('webhook-id');
    expect(screen.getByRole('definition')).toHaveTextContent('dlv-1');
    expect(screen.getByText(/"a": 1/u)).toBeVisible();
  });

  it('a response: its status; a body that is not JSON as it came; no body said in words', () => {
    const { rerender } = render(
      <HttpMessageView kind="response" status={500} headers={[]} body="Internal Server Error" />,
    );
    expect(screen.getByText(t('ui.httpMessageView.status', { status: 500 }))).toBeVisible();
    expect(screen.getByText('Internal Server Error')).toBeVisible();
    rerender(<HttpMessageView kind="response" status={204} headers={[]} body="" />);
    expect(screen.getByText(t('ui.httpMessageView.noBody'))).toBeVisible();
  });
});
