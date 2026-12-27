/**
 * A project's areas (docs/design/DESIGN.md § Shared memory › Areas): each part of a monorepo (a plugin, an app, a
 * package) with its status. A person confirms a suggestion (only confirmed areas scope notes, instructions and the
 * session focus), ignores one, adds a folder by hand, looks again (new folders only: decisions stay), and promotes a
 * confirmed area to its own project linked in place (its notes move with it), or moves those notes back.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ProjectArea, ProjectAreaStatus } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, pluralForm, toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  Inline,
  Stack,
  StateView,
  Text,
  TextField,
  useToast,
} from '@cuckcode/ui';
import { areasKey } from './keys.ts';

const TONE: Readonly<Record<ProjectAreaStatus, 'neutral' | 'accent' | 'success'>> = {
  suggested: 'accent',
  confirmed: 'success',
  ignored: 'neutral',
};

function AreaRow({
  area,
  canManage,
  busy,
  onStatus,
  onPromote,
  onDemote,
}: {
  readonly area: ProjectArea;
  readonly canManage: boolean;
  readonly busy: boolean;
  readonly onStatus: (status: ProjectAreaStatus) => void;
  readonly onPromote: () => void;
  readonly onDemote: () => void;
}) {
  const t = useCopy();
  const promoted = area.promotedProjectId !== null;
  return (
    <Stack gap="1">
      <Inline gap="2" wrap>
        {/* The name and folder are the project's own text, shown as they are. */}
        <Text weight="semibold">{area.name as CopyText}</Text>
        <Text size="sm" tone="muted">
          {area.path as CopyText}
        </Text>
        <Badge tone={TONE[area.status]}>{t(`code.areas.manage.status.${area.status}`)}</Badge>
        <Badge>{t(`code.areas.manage.kind.${area.kind}`)}</Badge>
        {promoted ? <Badge tone="accent">{t('code.areas.manage.promoted')}</Badge> : null}
      </Inline>
      {canManage ? (
        <Inline gap="2" wrap>
          {area.status !== 'confirmed' ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                onStatus('confirmed');
              }}
            >
              {t('code.areas.manage.confirm')}
            </Button>
          ) : null}
          {area.status === 'suggested' && !promoted ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                onStatus('ignored');
              }}
            >
              {t('code.areas.manage.ignore')}
            </Button>
          ) : null}
          {area.status === 'ignored' ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                onStatus('suggested');
              }}
            >
              {t('code.areas.manage.restore')}
            </Button>
          ) : null}
          {area.status === 'confirmed' && !promoted ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={onPromote}>
              {t('code.areas.manage.promote')}
            </Button>
          ) : null}
          {promoted ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={onDemote}>
              {t('code.areas.manage.demote')}
            </Button>
          ) : null}
        </Inline>
      ) : null}
    </Stack>
  );
}

export function AreasDialog({
  projectId,
  open,
  onOpenChange,
}: {
  readonly projectId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState('');
  const [promoting, setPromoting] = useState<ProjectArea | null>(null);
  const query = useQuery({
    queryKey: areasKey(projectId),
    queryFn: ({ signal }) => api.listCodeProjectAreas(projectId, { signal }),
    enabled: open,
  });

  const run = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    try {
      await work();
      await client.invalidateQueries({ queryKey: areasKey(projectId) });
    } catch (error) {
      toast.show({
        title: t('code.areas.manage.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };
  const moved = (count: number) =>
    toast.show({ title: t(`code.areas.manage.moved.${pluralForm(count)}`, { count: formatCount(count) }) });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('code.areas.manage.title')}
      description={t('code.areas.manage.description')}
      size="md"
    >
      <Stack gap="3">
        <StateView
          state={toAsyncState(
            { status: query.status, data: query.data, error: query.error },
            () => void query.refetch(),
          )}
          label={t('code.areas.manage.title')}
          errorTitle={t('code.areas.manage.errorTitle')}
          isEmpty={(list) => list.areas.length === 0}
          empty={{ title: t('code.areas.manage.empty'), icon: 'folder' }}
          loading={
            <Text size="sm" tone="muted">
              {t('code.areas.manage.loading')}
            </Text>
          }
        >
          {(list) => (
            <Stack gap="3">
              {list.areas.map((area) => (
                <AreaRow
                  key={area.id}
                  area={area}
                  canManage={list.canManage}
                  busy={busy}
                  onStatus={(status) => void run(() => api.updateCodeProjectArea(projectId, area.id, { status }))}
                  onPromote={() => {
                    setPromoting(area);
                  }}
                  onDemote={() =>
                    void run(async () => moved((await api.demoteCodeProjectArea(projectId, area.id)).movedMemories))
                  }
                />
              ))}
            </Stack>
          )}
        </StateView>
        <Inline gap="2" align="end" wrap>
          <TextField
            label={t('code.areas.manage.path')}
            description={t('code.areas.manage.pathHint')}
            value={folder}
            onChange={setFolder}
          />
          <Button
            variant="secondary"
            disabled={busy || folder.trim() === ''}
            onClick={() =>
              void run(async () => {
                await api.addCodeProjectArea(projectId, { path: folder.trim() });
                setFolder('');
              })
            }
          >
            {t('code.areas.manage.add')}
          </Button>
          <Button
            variant="ghost"
            icon="search"
            disabled={busy}
            onClick={() => void run(() => api.detectCodeProjectAreas(projectId))}
          >
            {t('code.areas.manage.detect')}
          </Button>
        </Inline>
      </Stack>
      <ConfirmDialog
        open={promoting !== null}
        onOpenChange={(next) => {
          if (!next) setPromoting(null);
        }}
        title={t('code.areas.manage.promoteTitle', { name: promoting?.name ?? '' })}
        description={t('code.areas.manage.promoteDescription')}
        confirmLabel={t('code.areas.manage.promote')}
        onConfirm={async () => {
          const area = promoting;
          if (area === null) return;
          await run(async () => moved((await api.promoteCodeProjectArea(projectId, area.id, {})).movedMemories));
        }}
      />
    </Dialog>
  );
}
