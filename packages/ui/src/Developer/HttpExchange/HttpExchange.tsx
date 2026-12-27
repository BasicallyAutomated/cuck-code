/**
 * HttpExchange — a request and what came back (the props' JSDoc in ../../types.ts says when to use it): the status and
 * round trip on a line, then Request and Response tabs, each an HttpMessageView; with no response, the Response tab
 * says why.
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { HttpExchangeProps } from '../../types.ts';
import { Callout } from '../../Callout/Callout.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Tabs } from '../../Tabs/Tabs.tsx';
import { Text } from '../../Text/Text.tsx';
import { HttpMessageView } from '../HttpMessageView/HttpMessageView.tsx';

type Side = 'request' | 'response';

export function HttpExchange({ label, request, response, noResponse, durationMs = null }: HttpExchangeProps) {
  const [side, setSide] = useState<Side>(response === null ? 'request' : 'response');
  return (
    <Stack gap="3" aria-label={label} role="group">
      <Text size="sm" tone="muted">
        {response === null
          ? t('ui.httpExchange.noAnswer')
          : durationMs === null
            ? t('ui.httpExchange.answered', { status: response.status })
            : t('ui.httpExchange.answeredIn', { status: response.status, ms: durationMs })}
      </Text>
      <Tabs<Side>
        label={label}
        value={side}
        onChange={setSide}
        tabs={[
          {
            value: 'request',
            label: t('ui.httpExchange.request'),
            panel: <HttpMessageView kind="request" {...request} />,
          },
          {
            value: 'response',
            label: t('ui.httpExchange.response'),
            panel:
              response === null ? (
                <Callout tone="warning" icon="warning" title={t('ui.httpExchange.noResponseTitle')}>
                  {noResponse ?? t('ui.httpExchange.noResponse')}
                </Callout>
              ) : (
                <HttpMessageView kind="response" {...response} />
              ),
          },
        ]}
      />
    </Stack>
  );
}
