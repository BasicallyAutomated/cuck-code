/**
 * Settings › Governance › Web search: which service the agent's `web_search` asks (None, SearXNG, Brave Search, or the
 * linked AutoHUB's own search). Manager only (the server checks `org.manage` again). Page reads are not affected: they
 * always use this app's own safe fetch.
 */
import { useCallback, useState } from 'react';
import type { WebSearchSettingView, WebSearchProviderKind } from '../../api/contract/index.ts';
import { errorSentence } from '../mutation-toast.ts';
import { formatDate, toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Button,
  Callout,
  Checkbox,
  Inline,
  PasswordField,
  RadioGroup,
  SettingsSection,
  Skeleton,
  Stack,
  StateView,
  Text,
  TextField,
  useToast,
} from '@cuckcode/ui';
import {
  WEB_SEARCH_CHOICES,
  webSearchChanged,
  webSearchDraftOf,
  webSearchProblem,
  webSearchRequest,
  type WebSearchDraft,
} from './web-search-form.ts';
import { useSetWebSearch, useTestWebSearch, useWebSearchSetting } from './use-governance.ts';

function WebSearchForm({ view }: { readonly view: WebSearchSettingView }) {
  const t = useCopy();
  const toast = useToast();
  const save = useSetWebSearch();
  const test = useTestWebSearch();
  const [draft, setDraft] = useState<WebSearchDraft>(() => webSearchDraftOf(view));
  const changed = webSearchChanged(draft, view);
  const problem = webSearchProblem(draft);
  const disabled = !view.canChange || save.isPending;
  const set = (patch: Partial<WebSearchDraft>) => {
    setDraft({ ...draft, ...patch });
    save.reset();
    test.reset();
  };
  const outcome = test.data;
  return (
    <SettingsSection
      id="governance-web-search"
      headingLevel={3}
      title={t('governance.web.provider.label')}
      description={t('governance.web.provider.description')}
    >
      <Stack gap="4">
        {view.canChange ? null : <Text tone="muted">{t('governance.web.readOnly')}</Text>}
        <Text size="sm" tone="subtle">
          {view.source === 'saved' && view.updatedAt !== null
            ? t('governance.web.source.saved', { date: formatDate(view.updatedAt) })
            : view.source === 'environment'
              ? t('governance.web.source.environment')
              : t('governance.web.source.default')}
        </Text>
        <RadioGroup<WebSearchProviderKind>
          id="governance-web-provider"
          label={t('governance.web.provider.label')}
          value={draft.provider}
          disabled={disabled}
          options={WEB_SEARCH_CHOICES.map((value) => ({ value, label: t(`governance.web.provider.${value}`) }))}
          onChange={(provider) => {
            set({ provider });
          }}
        />
        {draft.provider === 'searxng' ? (
          <TextField
            id="governance-web-searxng"
            type="url"
            autoComplete="off"
            label={t('governance.web.searxng.label')}
            description={t('governance.web.searxng.description')}
            placeholder={t('governance.web.searxng.placeholder')}
            value={draft.url}
            disabled={disabled}
            onChange={(url) => {
              set({ url });
            }}
            {...(problem === null ? {} : { error: t(`governance.web.${problem}`) })}
          />
        ) : null}
        {draft.provider === 'brave' ? (
          <Stack gap="2">
            <PasswordField
              id="governance-web-brave"
              autoComplete="new-password"
              label={t('governance.web.brave.label')}
              description={
                view.braveKeyHint === null
                  ? t('governance.web.brave.description')
                  : t('governance.web.brave.saved', { hint: view.braveKeyHint })
              }
              value={draft.key}
              disabled={disabled || draft.clearKey}
              onChange={(key) => {
                set({ key });
              }}
            />
            {view.braveKeyHint === null ? null : (
              <Checkbox
                id="governance-web-brave-clear"
                label={t('governance.web.brave.clear')}
                checked={draft.clearKey}
                disabled={disabled}
                onChange={(clearKey) => {
                  set({ clearKey, key: '' });
                }}
              />
            )}
          </Stack>
        ) : null}
        {draft.provider === 'autohub' ? (
          <Stack gap="1">
            <Text size="sm">{t('governance.web.autohub.description')}</Text>
            {view.hubLinked ? null : (
              <Text size="sm" tone="warning">
                {t('governance.web.autohub.notLinked')}
              </Text>
            )}
          </Stack>
        ) : null}
        {draft.provider === 'none' ? (
          <Text size="sm" tone="subtle">
            {t('governance.web.off')}
          </Text>
        ) : null}
        {save.isError ? (
          <Callout tone="danger" icon="warning" title={t('governance.web.saveFailed')}>
            {errorSentence(save.error)}
          </Callout>
        ) : null}
        {test.isError ? (
          <Callout tone="danger" icon="warning" title={t('governance.web.test.failed')}>
            {errorSentence(test.error)}
          </Callout>
        ) : null}
        {outcome === undefined ? null : (
          <Text size="sm" tone={outcome.outcome === 'ok' ? 'success' : 'warning'}>
            {t(`governance.web.outcome.${outcome.outcome}`, { count: outcome.results })}
          </Text>
        )}
        {view.canChange ? (
          <Inline gap="2" wrap>
            <Button
              variant="primary"
              disabled={!changed || problem !== null}
              loading={save.isPending}
              onClick={() => {
                save.mutate(webSearchRequest(draft), {
                  onSuccess: () => {
                    toast.show({ title: t('governance.web.savedToast'), tone: 'success' });
                  },
                });
              }}
            >
              {t('governance.web.save')}
            </Button>
            {changed ? (
              <Button
                variant="ghost"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(webSearchDraftOf(view));
                  save.reset();
                  test.reset();
                }}
              >
                {t('governance.web.reset')}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              disabled={changed || save.isPending}
              loading={test.isPending}
              onClick={() => {
                test.mutate();
              }}
            >
              {test.isPending ? t('governance.web.test.running') : t('governance.web.test.action')}
            </Button>
          </Inline>
        ) : null}
      </Stack>
    </SettingsSection>
  );
}

export function WebSearchPanel() {
  const t = useCopy();
  const query = useWebSearchSetting();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="6">
      <Text>{t('governance.web.intro')}</Text>
      <StateView<WebSearchSettingView>
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('governance.web.regionLabel')}
        errorTitle={t('governance.web.errorTitle')}
        loading={<Skeleton lines={5} />}
        isEmpty={() => false}
        empty={{ illustration: 'empty', title: t('governance.web.regionLabel'), description: t('governance.web.off') }}
      >
        {(view) => (
          <WebSearchForm
            key={`${view.updatedAt ?? 'open'}:${view.provider}:${view.hubLinked ? '1' : '0'}`}
            view={view}
          />
        )}
      </StateView>
    </Stack>
  );
}
