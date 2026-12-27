/**
 * The Internet tab (A4b.3; SSH targets own the "Network" tab): what the project's sandbox may reach, and the log of what it asked for. Its only way
 * out is the project's egress proxy, which refuses private addresses and the server itself whatever the setting,
 * and writes every request down (./NetworkLog.tsx). A project manager changes the setting here; everyone who can
 * see the project reads it and the log. The page-asset hosts (`PAGE_ASSET_HOSTS`, 2026-11-29) are listed with their
 * switch: the agent's browser may GET a page's fonts and libraries from them even with the network off.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  isNetworkHost,
  MAX_NETWORK_HOSTS,
  PAGE_ASSET_HOSTS,
  type CodeProject,
  type CodeProjectNetwork,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Button,
  Callout,
  Inline,
  RadioGroup,
  ScrollArea,
  SettingsSection,
  Skeleton,
  Stack,
  StateView,
  Switch,
  TagInput,
  Text,
  useToast,
} from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { NetworkLog } from './NetworkLog.tsx';

const egressKey = (projectId: string) => [...CODE_QUERY_KEY, 'egress', projectId] as const;
/** The log is re-read this often while the tab is open (an install shows up as it runs). */
const REFRESH_MS = 15_000;
const MODES: readonly CodeProjectNetwork[] = ['off', 'registries', 'custom'];

export function NetworkView() {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const egress = useQuery({
    queryKey: egressKey(project.id),
    queryFn: ({ signal }) => api.listCodeProjectEgress(project.id, { signal }),
    refetchInterval: REFRESH_MS,
  });
  const state = toAsyncState(egress, () => void egress.refetch());
  return (
    <ScrollArea label={t('code.network.label')} focusable>
      <StateView
        state={state}
        label={t('code.network.region')}
        errorTitle={t('code.network.unavailable')}
        loading={<Skeleton lines={6} />}
      >
        {(data) => (
          <Stack gap="4" padding="3">
            <Text tone="muted">{t('code.network.intro')}</Text>
            {data.enforcement === 'local' ? (
              <Callout tone="warning" icon="warning" title={t('code.network.localTitle')}>
                {t('code.network.localBody')}
              </Callout>
            ) : null}
            {/* Keyed by the saved settings: a save elsewhere (another tab, another person) resets the form. */}
            <NetworkSettings key={JSON.stringify(savedOf(project))} project={project} canChange={data.canChange} />
            <NetworkLog
              egress={data}
              refreshing={egress.isFetching}
              onRefresh={() => {
                void egress.refetch();
              }}
            />
          </Stack>
        )}
      </StateView>
    </ScrollArea>
  );
}

interface Draft {
  readonly network: CodeProjectNetwork;
  readonly networkAllow: readonly string[];
  readonly networkBlock: readonly string[];
  readonly networkAssets: boolean;
}

const savedOf = (project: CodeProject): Draft => ({
  network: project.settings.network,
  networkAllow: project.settings.networkAllow,
  networkBlock: project.settings.networkBlock,
  networkAssets: project.settings.networkAssets,
});

function NetworkSettings({ project, canChange }: { readonly project: CodeProject; readonly canChange: boolean }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const saved = savedOf(project);
  const [draft, setDraft] = useState<Draft>(saved);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const invalid = [...draft.networkAllow, ...draft.networkBlock].some((host) => !isNetworkHost(host));
  const save = useMutation({
    mutationFn: () => api.updateCodeProject(project.id, { settings: draft }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: CODE_QUERY_KEY });
      toast.show({ title: t('code.network.saved'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.network.saveFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const validate = (host: string) => (isNetworkHost(host) ? null : t('code.network.invalidHost'));
  const lower = (text: string) => text.toLowerCase().split(/[\s,]+/);
  const disabled = !canChange || save.isPending;
  return (
    <SettingsSection
      id="code-network-settings"
      title={t('code.network.settingsTitle')}
      description={t('code.network.settingsDescription')}
    >
      <Stack gap="3">
        {canChange ? null : <Text tone="muted">{t('code.network.readOnly')}</Text>}
        <RadioGroup
          id="code-network-mode"
          label={t('code.network.mode')}
          hideLabel
          disabled={disabled}
          value={draft.network}
          options={MODES.map((mode) => ({
            value: mode,
            label: t(`code.network.modes.${mode}.label`),
            description: t(`code.network.modes.${mode}.description`),
          }))}
          onChange={(network) => {
            setDraft({ ...draft, network });
          }}
        />
        <TagInput
          id="code-network-allow"
          label={t('code.network.allow')}
          description={t('code.network.allowDescription')}
          placeholder={t('code.network.allowPlaceholder')}
          disabled={disabled}
          value={draft.networkAllow}
          max={MAX_NETWORK_HOSTS}
          split={lower}
          validate={validate}
          onChange={(networkAllow) => {
            setDraft({ ...draft, networkAllow });
          }}
        />
        <TagInput
          id="code-network-block"
          label={t('code.network.block')}
          description={t('code.network.blockDescription')}
          placeholder={t('code.network.blockPlaceholder')}
          disabled={disabled}
          value={draft.networkBlock}
          max={MAX_NETWORK_HOSTS}
          split={lower}
          validate={validate}
          onChange={(networkBlock) => {
            setDraft({ ...draft, networkBlock });
          }}
        />
        {draft.network === 'off' && draft.networkAllow.length + draft.networkBlock.length > 0 ? (
          <Text tone="muted">{t('code.network.offHostsNote')}</Text>
        ) : null}
        <Stack gap="2">
          <Text weight="semibold">{t('code.network.assetsTitle')}</Text>
          <Switch
            id="code-network-assets"
            label={t('code.network.assetsSwitch')}
            description={t('code.network.assetsDescription')}
            disabled={disabled}
            checked={draft.networkAssets}
            onChange={(networkAssets) => {
              setDraft({ ...draft, networkAssets });
            }}
          />
          <Text size="sm" tone="muted" id="code-network-assets-hosts">
            {t('code.network.assetsHosts')}
          </Text>
          <Inline gap="3" wrap>
            {PAGE_ASSET_HOSTS.map((host) => (
              <Text key={host} size="sm" mono tone={draft.networkAssets ? 'default' : 'subtle'}>
                {host}
              </Text>
            ))}
          </Inline>
        </Stack>
        {canChange ? (
          <Inline gap="2" wrap>
            <Button
              variant="primary"
              disabled={!changed || invalid}
              loading={save.isPending}
              onClick={() => {
                save.mutate();
              }}
            >
              {t('code.network.save')}
            </Button>
            {changed ? (
              <Button
                variant="ghost"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(saved);
                }}
              >
                {t('code.network.reset')}
              </Button>
            ) : null}
          </Inline>
        ) : null}
      </Stack>
    </SettingsSection>
  );
}
