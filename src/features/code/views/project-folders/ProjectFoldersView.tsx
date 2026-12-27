/**
 * The project folder section (A1.21–A1.23): where the project's files go, whether the reader's sessions may write
 * outside its folder, the files sessions left outside every project folder (who, when, with "move to …" and
 * "delete"), and the writes outside it with their reasons. Four states through StateView; the board is read again
 * every few seconds, so a write outside shows while the session runs.
 */
import {
  formatBytes,
  Badge,
  Button,
  Inline,
  ListRow,
  RowList,
  ScrollArea,
  SettingsSection,
  Stack,
  StateView,
  Text,
  TextField,
  FormDialog,
  useConfirm,
  useToast,
  type Tone,
} from '@cuckcode/ui';
import { useState } from 'react';
import type {
  ProjectFolderBoard,
  ProjectFolderStray,
  ProjectFolderWriteOutcome,
} from '../../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { useFolderActions, useFolderBoard } from './use-project-folders.ts';

const OUTCOME_TONE: Record<ProjectFolderWriteOutcome, Tone> = {
  written: 'success',
  failed: 'warning',
  refused_no_permission: 'danger',
  refused_no_reason: 'danger',
};

const KINDS = ['plan', 'note', 'artifact', 'output', 'repository'] as const;
const baseName = (file: string) => file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1);

export function ProjectFoldersView() {
  const { project } = useWorkspace();
  return <ProjectFolders projectId={project.id} />;
}

/** The section for `projectId` (the panel passes the open project's). */
export function ProjectFolders({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const board = useFolderBoard(projectId);
  const state = toAsyncState(board, () => void board.refetch());
  return (
    <ScrollArea label={t('projectFolders.label')} focusable>
      <StateView state={state} label={t('projectFolders.regionLabel')} errorTitle={t('projectFolders.errorTitle')}>
        {(data) => <Board board={data} />}
      </StateView>
    </ScrollArea>
  );
}

function Board({ board }: { readonly board: ProjectFolderBoard }) {
  const t = useCopy();
  return (
    <Stack gap="4">
      <Text tone="muted">{t('projectFolders.intro')}</Text>
      <FolderNameSection board={board} />
      <SettingsSection id="project-folder-layout" title={t('projectFolders.layout.title')}>
        <RowList label={t('projectFolders.layout.title')}>
          {KINDS.map((kind) => (
            <ListRow key={kind} title={t(`projectFolders.layout.${kind}`)} description={`${board.folders[kind]}/`} />
          ))}
          <ListRow
            title={t('projectFolders.layout.scratch', { days: String(board.scratchRetentionDays) })}
            description={`${board.folders.scratch}/`}
          />
        </RowList>
      </SettingsSection>
      <OutsideSection board={board} />
      <StraysSection board={board} />
      <WritesSection board={board} />
    </Stack>
  );
}

/** The project's folder (relative to the projects root) and "Rename folder" (the files stay; refused while answering). */
function FolderNameSection({ board }: { readonly board: ProjectFolderBoard }) {
  const t = useCopy();
  const toast = useToast();
  const { rename } = useFolderActions(board.projectId);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [empty, setEmpty] = useState(false);
  const close = () => {
    setOpen(false);
    setEmpty(false);
  };
  return (
    <SettingsSection id="project-folder-name" title={t('projectFolders.name.title')}>
      <Stack gap="2">
        <Text>{board.folder ?? t('projectFolders.name.default')}</Text>
        {board.canManage ? (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setName(board.folder === null ? '' : (board.folder.split('/').pop() ?? ''));
                setOpen(true);
              }}
            >
              {t('projectFolders.name.rename')}
            </Button>
          </div>
        ) : null}
      </Stack>
      {open ? (
        <FormDialog
          open
          onOpenChange={(next) => {
            if (!next) close();
          }}
          title={t('projectFolders.name.dialog.title')}
          submitLabel={t('projectFolders.name.dialog.submit')}
          pending={rename.isPending}
          errors={
            empty ? [{ fieldId: 'project-folder-new-name', message: t('projectFolders.name.dialog.required') }] : []
          }
          onSubmit={() => {
            if (name.trim() === '') {
              setEmpty(true);
              return;
            }
            rename.mutate(name.trim(), {
              onSuccess: () => {
                toast.show({ title: t('projectFolders.name.renamed'), tone: 'success' });
                close();
              },
              onError: (error) => {
                const code = toApiErrorBody(error).code;
                toast.show({
                  title: t('projectFolders.name.failed'),
                  description: code === 'conflict' ? t('projectFolders.name.refused') : t(`errors.code.${code}`),
                  tone: 'danger',
                });
                close();
              },
            });
          }}
        >
          <TextField
            id="project-folder-new-name"
            label={t('projectFolders.name.dialog.name')}
            value={name}
            onChange={(value) => {
              setName(value);
              if (value.trim() !== '') setEmpty(false);
            }}
            required
            autoComplete="off"
          />
        </FormDialog>
      ) : null}
    </SettingsSection>
  );
}

function OutsideSection({ board }: { readonly board: ProjectFolderBoard }) {
  const t = useCopy();
  const toast = useToast();
  const { outside } = useFolderActions(board.projectId);
  return (
    <SettingsSection id="project-folder-outside" title={t('projectFolders.outside.title')}>
      <Stack gap="2">
        <Text>{t(board.mayWriteOutside ? 'projectFolders.outside.allowed' : 'projectFolders.outside.notAllowed')}</Text>
        <div>
          <Button
            variant="secondary"
            loading={outside.isPending}
            onClick={() => {
              outside.mutate(
                { userId: board.viewerId, allowed: !board.mayWriteOutside },
                {
                  onSuccess: () => toast.show({ title: t('projectFolders.outside.changed'), tone: 'success' }),
                  onError: (error) =>
                    toast.show({
                      title: t('projectFolders.outside.failed'),
                      description: t(`errors.code.${toApiErrorBody(error).code}`),
                      tone: 'danger',
                    }),
                },
              );
            }}
          >
            {t(board.mayWriteOutside ? 'projectFolders.outside.stop' : 'projectFolders.outside.allow')}
          </Button>
        </div>
      </Stack>
    </SettingsSection>
  );
}

function StraysSection({ board }: { readonly board: ProjectFolderBoard }) {
  const t = useCopy();
  return (
    <SettingsSection id="project-folder-strays" title={t('projectFolders.strays.title')}>
      {board.strays.length === 0 ? (
        <Text tone="muted">{t('projectFolders.strays.empty')}</Text>
      ) : (
        <RowList label={t('projectFolders.strays.title')}>
          {board.strays.map((stray) => (
            <StrayRow key={stray.id} stray={stray} board={board} />
          ))}
        </RowList>
      )}
    </SettingsSection>
  );
}

function StrayRow({ stray, board }: { readonly stray: ProjectFolderStray; readonly board: ProjectFolderBoard }) {
  const t = useCopy();
  const toast = useToast();
  const confirm = useConfirm();
  const { move, remove } = useFolderActions(board.projectId);
  const failed = (error: unknown) =>
    toast.show({
      title: t('projectFolders.strays.failed'),
      description: t(`errors.code.${toApiErrorBody(error).code}`),
      tone: 'danger',
    });
  const folder = `${board.folders[stray.suggestedKind]}/`;
  const description =
    stray.via === 'declared' && stray.reason !== null
      ? t('projectFolders.strays.declared', { reason: stray.reason })
      : stray.actionable
        ? null
        : t('projectFolders.strays.elsewhere');
  return (
    <ListRow
      title={stray.path}
      titleMono
      {...(description === null ? {} : { description })}
      meta={[
        { id: 'session', label: t('projectFolders.strays.session', { id: stray.sessionId.slice(0, 8) }) },
        { id: 'seen', label: t('projectFolders.strays.seen'), time: stray.seenAt },
        { id: 'size', label: t('projectFolders.strays.size', { size: formatBytes(stray.sizeBytes) }) },
      ]}
      trailing={
        stray.actionable && board.canManage ? (
          <Inline gap="2">
            <Button
              variant="secondary"
              size="sm"
              loading={move.isPending}
              onClick={() => {
                move.mutate(
                  { strayId: stray.id, body: {} },
                  {
                    onSuccess: () => toast.show({ title: t('projectFolders.strays.moved'), tone: 'success' }),
                    onError: failed,
                  },
                );
              }}
            >
              {t('projectFolders.strays.moveTo', { folder })}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void confirm({
                  title: t('projectFolders.strays.deleteTitle', { name: baseName(stray.path) }),
                  description: t('projectFolders.strays.deleteBody'),
                  confirmLabel: t('projectFolders.strays.delete'),
                  tone: 'danger',
                }).then((yes) => {
                  if (yes) {
                    remove.mutate(stray.id, {
                      onSuccess: () => toast.show({ title: t('projectFolders.strays.deleted'), tone: 'success' }),
                      onError: failed,
                    });
                  }
                });
              }}
            >
              {t('projectFolders.strays.delete')}
            </Button>
          </Inline>
        ) : null
      }
    />
  );
}

function WritesSection({ board }: { readonly board: ProjectFolderBoard }) {
  const t = useCopy();
  return (
    <SettingsSection id="project-folder-writes" title={t('projectFolders.writes.title')}>
      {board.writes.length === 0 ? (
        <Text tone="muted">{t('projectFolders.writes.empty')}</Text>
      ) : (
        <RowList label={t('projectFolders.writes.title')}>
          {board.writes.map((write) => (
            <ListRow
              key={write.id}
              title={write.path}
              titleMono
              description={write.reason ?? t('projectFolders.writes.noReason')}
              badges={
                <Badge tone={OUTCOME_TONE[write.outcome]}>{t(`projectFolders.writes.outcome.${write.outcome}`)}</Badge>
              }
              meta={[
                { id: 'session', label: t('projectFolders.strays.session', { id: write.sessionId.slice(0, 8) }) },
                { id: 'tool', label: write.tool },
                { id: 'at', label: t('projectFolders.strays.seen'), time: write.at },
              ]}
            />
          ))}
        </RowList>
      )}
    </SettingsSection>
  );
}
