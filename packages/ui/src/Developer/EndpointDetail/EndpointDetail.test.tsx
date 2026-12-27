import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { EndpointDetail } from './EndpointDetail.tsx';

afterEach(cleanup);

describe('EndpointDetail', () => {
  it('the method and path as its heading; parts with content only; who may call it', () => {
    render(
      <EndpointDetail
        method="POST"
        path="/v1/webhooks"
        summary="createWebhook"
        params={[]}
        requestBody={{
          type: 'CreateWebhookRequest',
          properties: [{ name: 'url', required: true, node: { type: 'string' } }],
        }}
        examples={[
          {
            id: 'curl',
            label: t('gallery.developers.endpointDetail.curl'),
            code: "curl -X POST '…'",
            language: 'shell',
          },
        ]}
      />,
    );
    const article = screen.getByRole('article', { name: 'POST /v1/webhooks' });
    expect(article).toBeVisible();
    expect(screen.getByRole('heading', { level: 3, name: t('ui.endpointDetail.requestBody') })).toBeVisible();
    expect(screen.queryByRole('heading', { name: t('ui.endpointDetail.response') })).toBeNull();
    expect(screen.getByText(t('ui.endpointDetail.noParameters'))).toBeVisible();
    expect(screen.getByText(t('ui.endpointDetail.signedIn'))).toBeVisible();
    expect(screen.getByText("curl -X POST '…'")).toBeVisible();
  });

  it('says when no token is needed', () => {
    render(<EndpointDetail method="GET" path="/v1/status" anonymous params={[]} headingLevel={3} />);
    expect(screen.getByRole('heading', { level: 3, name: 'GET /v1/status' })).toBeVisible();
    expect(screen.getByText(t('ui.endpointDetail.anonymous'))).toBeVisible();
  });
});
