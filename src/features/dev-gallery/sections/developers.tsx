/**
 * The "Developers" gallery section (Wave 6C): the developer platform's parts — secrets shown once
 * (SecretReveal, SecretDialog), permissions and consent (ScopeItem, ScopeList, ConsentHeader, ConsentPanel,
 * ConsentDialog), the API reference (MethodBadge, EndpointRow, EndpointList, ParamTable, SchemaView, EndpointDetail,
 * ApiReference, ReferenceEntry) and what a delivery sent and got (HttpMessageView, HttpExchange). Sample data is
 * fictional and fixed, so the screenshots are stable.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { scopeGroups } from '../../../app/platform/vocabulary.ts';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  ApiReference,
  Button,
  ConsentDialog,
  ConsentHeader,
  ConsentPanel,
  EndpointDetail,
  EndpointList,
  EndpointRow,
  HttpExchange,
  HttpMessageView,
  Inline,
  MethodBadge,
  ParamTable,
  ReferenceEntry,
  SchemaView,
  ScopeItem,
  ScopeList,
  SecretDialog,
  SecretReveal,
  Stack,
  TokenValue,
  type ConsentSubject,
  type EndpointGroup,
  type HttpHeaderEntry,
  type ParamSpec,
  type SchemaNode,
} from '@cuckcode/ui';

const noop = (): void => undefined;

const SECRET = 'key_live_9fK2mQ7xLp4Rt8Vz1Nc6Hb3Jd5Ws0Ye2';
const CLIENT_ID = 'ci_7Rk2pQ9sLm4X';

const SUBJECT: ConsentSubject = {
  name: t('gallery.developers.sample.integration'),
  publisher: t('gallery.developers.sample.publisher'),
  verified: true,
  icon: 'message',
  url: 'https://tickets.example.com',
  kind: t('gallery.developers.sample.kind'),
};

const UNVERIFIED: ConsentSubject = { ...SUBJECT, verified: false, url: null };

const GROUPS: readonly EndpointGroup[] = [
  {
    id: 'developers',
    title: 'developers',
    endpoints: [
      { id: 'listWebhooks', method: 'GET', path: '/v1/webhooks', summary: 'listWebhooks' },
      { id: 'createWebhook', method: 'POST', path: '/v1/webhooks', summary: 'createWebhook' },
      { id: 'updateWebhook', method: 'PATCH', path: '/v1/webhooks/{webhookId}', summary: 'updateWebhook' },
      { id: 'deleteWebhook', method: 'DELETE', path: '/v1/webhooks/{webhookId}', summary: 'deleteWebhook' },
    ],
  },
  {
    id: 'integrations',
    title: 'integrations',
    endpoints: [
      {
        id: 'installIntegration',
        method: 'POST',
        path: '/v1/integrations/{integrationId}/installation',
        summary: 'installIntegration',
      },
    ],
  },
];

const PARAMS: readonly ParamSpec[] = [
  { name: 'webhookId', location: 'path', type: 'string', required: true },
  {
    name: 'limit',
    location: 'query',
    type: 'integer',
    required: false,
    description: t('gallery.developers.sample.limit'),
  },
];

const WEBHOOK_SCHEMA: SchemaNode = {
  type: 'CreateWebhookRequest',
  properties: [
    { name: 'url', required: true, node: { type: 'string', description: t('gallery.developers.sample.urlField') } },
    { name: 'description', required: true, node: { type: 'string' } },
    {
      name: 'events',
      required: true,
      node: { type: 'array', items: { type: 'string', enumValues: ['message.created', 'conversation.shared'] } },
    },
  ],
};

const DELIVERY_SCHEMA: SchemaNode = {
  type: 'WebhookDelivery',
  properties: [
    { name: 'id', required: true, node: { type: 'string' } },
    { name: 'status', required: true, node: { type: 'string', enumValues: ['succeeded', 'failed', 'pending'] } },
    {
      name: 'response',
      required: true,
      node: {
        type: 'object | null',
        properties: [
          { name: 'status', required: true, node: { type: 'integer' } },
          { name: 'body', required: true, node: { type: 'string' } },
        ],
      },
    },
  ],
};

/** Machine values of the samples (operation ids, URLs, bodies): data, not prose. */
const SAMPLE = {
  createWebhook: 'createWebhook',
  updateWebhook: 'updateWebhook',
  listDeliveries: 'listWebhookDeliveries',
  testWebhook: 'testWebhook',
  ticketsUrl: 'https://tickets.example.com/hooks',
  warehouseUrl: 'https://warehouse.example.com/ingest',
  received: '{"received":true}',
} as const;

/** A sample curl call (the gallery's own copy of the reference's template: the Developers tab may be removed). */
const CURL = [
  t('gallery.developers.curl.call', { method: 'POST', url: 'https://api.example.com/v1/webhooks' }),
  t('gallery.developers.curl.auth'),
  t('gallery.developers.curl.json'),
  t('gallery.developers.curl.body', {
    body: JSON.stringify({ url: SAMPLE.ticketsUrl, description: '', events: ['message.created'] }),
  }),
].join(t('gallery.developers.curl.join'));

/** A sample delivery body: an event envelope. */
const BODY = JSON.stringify({
  id: 'evt_01J9Z8',
  type: 'message.created',
  version: 1,
  createdAt: '2026-10-16T09:30:00Z',
  data: {
    conversationId: 'conv_8Kd2',
    messageId: 'msg_31Fq',
    role: 'user',
    authorId: 'usr_4Tb9',
    text: t('gallery.developers.sample.text'),
  },
});

const REQUEST_HEADERS: readonly HttpHeaderEntry[] = [
  { name: 'content-type', value: 'application/json' },
  { name: 'webhook-id', value: 'dlv-104' },
  { name: 'webhook-timestamp', value: '1791624600' },
  { name: 'webhook-signature', value: 'v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=' },
];

const RESPONSE_HEADERS: readonly HttpHeaderEntry[] = [{ name: 'content-type', value: 'application/json' }];

function DialogSpecimens() {
  const [secret, setSecret] = useState(false);
  const [consent, setConsent] = useState(false);
  return (
    <Inline gap="3" wrap>
      <Button
        variant="secondary"
        onClick={() => {
          setSecret(true);
        }}
      >
        {t('gallery.developers.secretDialog.open')}
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          setConsent(true);
        }}
      >
        {t('gallery.developers.consentDialog.open')}
      </Button>
      <SecretDialog
        open={secret}
        onClose={() => {
          setSecret(false);
        }}
        title={t('gallery.developers.secretDialog.title')}
        description={t('gallery.developers.secretDialog.description')}
        secrets={[{ id: 'secret', label: t('gallery.developers.secret.label'), value: SECRET }]}
      >
        <TokenValue label={t('gallery.developers.secretDialog.clientId')} value={CLIENT_ID} />
      </SecretDialog>
      <ConsentDialog
        open={consent}
        onClose={() => {
          setConsent(false);
        }}
        onAllow={() => {
          setConsent(false);
        }}
        subject={SUBJECT}
        groups={scopeGroups(['conversations:read', 'messages:read', 'messages:write'])}
        notes={[t('gallery.developers.consentPanel.note')]}
      />
    </Inline>
  );
}

export function DevelopersSection() {
  const [selected, setSelected] = useState<string | null>('createWebhook');
  const [query, setQuery] = useState('');
  return (
    <GallerySection name="developers" title={t('gallery.developers.title')}>
      <Specimen caption={t('gallery.developers.secretReveal.caption')}>
        <SecretReveal secrets={[{ id: 'secret', label: t('gallery.developers.secret.label'), value: SECRET }]}>
          <TokenValue label={t('gallery.developers.secretDialog.clientId')} value={CLIENT_ID} />
        </SecretReveal>
      </Specimen>
      <Specimen caption={t('gallery.developers.secretDialog.caption')}>
        <DialogSpecimens />
      </Specimen>
      <Specimen caption={t('gallery.developers.scopeItem.caption')}>
        <Stack gap="3">
          <ScopeItem
            as="div"
            scope={{
              id: 'read',
              title: t('platform.scopes.messagesRead.title'),
              description: t('platform.scopes.messagesRead.description'),
              icon: 'message',
              sensitive: true,
              code: 'messages:read',
            }}
          />
          <ScopeItem
            as="div"
            scope={{ id: 'profile', title: t('platform.scopes.profileRead.title'), icon: 'user', code: 'profile:read' }}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.developers.scopeList.caption')}>
        <ScopeList
          label={t('gallery.developers.scopeList.label')}
          groups={scopeGroups(['profile:read', 'conversations:read', 'messages:write', 'files:write'])}
        />
      </Specimen>
      <Specimen caption={t('gallery.developers.consentHeader.caption')}>
        <Stack gap="5">
          <ConsentHeader subject={SUBJECT} headingLevel={3} />
          <ConsentHeader subject={UNVERIFIED} headingLevel={3} />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.developers.consentPanel.caption')}>
        <ConsentPanel
          subject={SUBJECT}
          groups={scopeGroups(['conversations:read', 'messages:read', 'messages:write'])}
          notes={[t('gallery.developers.consentPanel.note')]}
          headingLevel={3}
        />
      </Specimen>
      <Specimen caption={t('gallery.developers.consentDialog.caption')}>
        <DialogSpecimens />
      </Specimen>
      <Specimen caption={t('gallery.developers.methodBadge.caption')}>
        <Inline gap="2" wrap>
          <MethodBadge method="GET" />
          <MethodBadge method="POST" />
          <MethodBadge method="PUT" />
          <MethodBadge method="PATCH" />
          <MethodBadge method="DELETE" />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.developers.endpointRow.caption')}>
        <Stack gap="1">
          <EndpointRow
            endpoint={{
              id: 'a',
              method: 'GET',
              path: '/v1/webhooks/{webhookId}/deliveries',
              summary: SAMPLE.listDeliveries,
            }}
            onSelect={noop}
          />
          <EndpointRow
            endpoint={{ id: 'b', method: 'POST', path: '/v1/webhooks/{webhookId}/test', summary: SAMPLE.testWebhook }}
            selected
            onSelect={noop}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.developers.endpointList.caption')}>
        <EndpointList
          label={t('gallery.developers.endpointList.label')}
          groups={GROUPS}
          selectedId={selected}
          onSelect={setSelected}
        />
      </Specimen>
      <Specimen caption={t('gallery.developers.paramTable.caption')}>
        <ParamTable label={t('gallery.developers.paramTable.label')} params={PARAMS} />
      </Specimen>
      <Specimen caption={t('gallery.developers.schemaView.caption')}>
        <SchemaView label={t('gallery.developers.schemaView.label')} schema={DELIVERY_SCHEMA} />
      </Specimen>
      <Specimen caption={t('gallery.developers.endpointDetail.caption')}>
        <EndpointDetail
          method="POST"
          path="/v1/webhooks"
          summary={SAMPLE.createWebhook}
          params={[]}
          requestBody={WEBHOOK_SCHEMA}
          response={DELIVERY_SCHEMA}
          examples={[{ id: 'curl', label: t('gallery.developers.endpointDetail.curl'), code: CURL, language: 'shell' }]}
          headingLevel={3}
        />
      </Specimen>
      <Specimen caption={t('gallery.developers.apiReference.caption')}>
        <ApiReference
          label={t('gallery.developers.apiReference.label')}
          groups={GROUPS}
          selectedId={selected}
          onSelect={setSelected}
          query={query}
          onQueryChange={setQuery}
          detail={
            <EndpointDetail
              method="PATCH"
              path="/v1/webhooks/{webhookId}"
              summary={SAMPLE.updateWebhook}
              params={PARAMS.slice(0, 1)}
              requestBody={WEBHOOK_SCHEMA}
              headingLevel={3}
            />
          }
        />
      </Specimen>
      <Specimen caption={t('gallery.developers.referenceEntry.caption')}>
        <ReferenceEntry
          name="message.created"
          headingLevel={3}
          description={t('platform.events.types.messageCreated.description')}
          badges={[
            { id: 'version', label: t('platform.events.version', { version: 1 }) },
            { id: 'audience', label: t('platform.events.webhooksAndPlugins'), tone: 'accent' },
          ]}
        >
          <SchemaView label={t('gallery.developers.referenceEntry.payload')} schema={DELIVERY_SCHEMA} />
        </ReferenceEntry>
      </Specimen>
      <Specimen caption={t('gallery.developers.httpMessageView.caption')}>
        <HttpMessageView
          kind="response"
          status={500}
          headers={RESPONSE_HEADERS}
          body={t('gallery.developers.sample.serverError')}
        />
      </Specimen>
      <Specimen caption={t('gallery.developers.httpExchange.caption')}>
        <Stack gap="6">
          <HttpExchange
            label={t('gallery.developers.httpExchange.label')}
            request={{ method: 'POST', url: SAMPLE.ticketsUrl, headers: REQUEST_HEADERS, body: BODY }}
            response={{ status: 200, headers: RESPONSE_HEADERS, body: SAMPLE.received }}
            durationMs={182}
          />
          <HttpExchange
            label={t('gallery.developers.httpExchange.timeoutLabel')}
            request={{
              method: 'POST',
              url: SAMPLE.warehouseUrl,
              headers: REQUEST_HEADERS,
              body: BODY,
            }}
            response={null}
            noResponse={t('gallery.developers.httpExchange.timeout')}
          />
        </Stack>
      </Specimen>
      {/* @gen:specimens:developers */}
    </GallerySection>
  );
}
