/**
 * P.12, "Stage in AutoHUB": the packed plugins of a project (`autohub-plugin pack` makes an `.ahplugin`), each with a
 * Stage action that asks first and then shows the hub's answer: staged (pending, nothing installed), refused with its
 * reason by code and the hub's own validation errors, or the hub unreachable. A platform admin finishes it at the hub.
 */
import type { AppLinkPluginStaged, Id } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Banner,
  Button,
  Dialog,
  formatBytes,
  ListRow,
  RowList,
  Stack,
  StateView,
  Text,
  useConfirm,
} from '@cuckcode/ui';
import { toAsyncState } from '../shell/index.ts';
import { useAppLinkPluginPackages, useAppLinkStagePlugin } from './use-app-link.ts';

function Answer({ answer }: { readonly answer: AppLinkPluginStaged }) {
  const t = useCopy();
  if (answer.state === 'staged')
    return (
      <Stack gap="2">
        <Banner
          tone="success"
          title={t('appLink.jobs.stage.staged')}
          description={t('appLink.jobs.stage.stagedDescription', {
            plugin: answer.pluginId,
            version: answer.version,
            next: answer.next,
          })}
        />
        {answer.warnings.length === 0 ? null : (
          <Text size="sm">{t('appLink.jobs.stage.warnings', { warnings: answer.warnings.join('; ') })}</Text>
        )}
      </Stack>
    );
  if (answer.state === 'app-offline')
    return (
      <Banner
        tone="danger"
        title={t('appLink.jobs.stage.offlineTitle')}
        description={t('appLink.jobs.stage.offlineReason', { why: answer.why })}
      />
    );
  return (
    <Stack gap="2">
      <Banner
        tone="danger"
        title={t('appLink.jobs.stage.refusedTitle')}
        description={t('appLink.jobs.stage.refusedReason', { code: answer.code, why: answer.why })}
      />
      {answer.errors.map((error) => (
        <Text key={error} size="sm">
          {t('appLink.jobs.stage.errorLine', { error })}
        </Text>
      ))}
    </Stack>
  );
}

export function StagePluginDialog({
  open,
  projectId,
  projectName,
  onClose,
}: {
  readonly open: boolean;
  readonly projectId: Id;
  readonly projectName: string;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const confirm = useConfirm();
  const packages = useAppLinkPluginPackages(projectId, open);
  const stage = useAppLinkStagePlugin(projectId);
  const ask = async (path: string) => {
    const yes = await confirm({
      title: t('appLink.jobs.stage.confirmTitle', { path }),
      description: t('appLink.jobs.stage.confirmDescription'),
      confirmLabel: t('appLink.jobs.stage.confirm'),
      cancelLabel: t('appLink.jobs.stage.cancel'),
    });
    if (yes) stage.mutate({ path });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !stage.isPending) onClose();
      }}
      title={t('appLink.jobs.stage.title', { project: projectName })}
      description={t('appLink.jobs.stage.description')}
      size="md"
    >
      <Stack gap="3">
        <StateView
          state={toAsyncState(packages, () => {
            void packages.refetch();
          })}
          label={t('appLink.jobs.stage.action')}
          errorTitle={t('appLink.jobs.stage.readFailed')}
        >
          {(data) => (
            <RowList
              label={t('appLink.jobs.stage.action')}
              isEmpty={data.packages.length === 0}
              empty={t('appLink.jobs.stage.none')}
            >
              {data.packages.map((item) => (
                <ListRow
                  key={item.path}
                  title={t('appLink.jobs.stage.row', { path: item.path, size: formatBytes(item.bytes) })}
                  {...(item.stageable ? {} : { description: t('appLink.jobs.stage.tooLarge') })}
                  trailing={
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!item.stageable}
                      loading={stage.isPending && stage.variables.path === item.path}
                      onClick={() => {
                        void ask(item.path);
                      }}
                    >
                      {t('appLink.jobs.stage.send')}
                    </Button>
                  }
                />
              ))}
            </RowList>
          )}
        </StateView>
        {stage.data === undefined ? null : <Answer answer={stage.data} />}
        <Button variant="secondary" disabled={stage.isPending} onClick={onClose}>
          {t('appLink.jobs.stage.close')}
        </Button>
      </Stack>
    </Dialog>
  );
}
