/**
 * Knowledge › Systems (contract: listKnowledgeSystems … detectKnowledgeSystems; docs/architecture/knowledge-systems.md):
 * the project's named parts, each with its status, kind, roots, other names and counts. A person who may work on the
 * project confirms, ignores or sends a system back to suggested, edits it (its rules are then theirs), merges others
 * into it, deletes it, adds a new one, and detects again (new ones arrive as suggestions; their decisions stay). A
 * file's systems can be looked up, a system added to it or taken off it (a removal sticks: tagging never puts it back).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  KNOWLEDGE_SYSTEM_KINDS,
  type KnowledgeItemSystems,
  type KnowledgeSystem,
  type KnowledgeSystemInput,
  type KnowledgeSystemKind,
  type KnowledgeSystemList,
  type KnowledgeSystemStatus,
} from '../../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Inline,
  ListRow,
  Menu,
  RowList,
  Select,
  Stack,
  StateView,
  TagInput,
  Text,
  TextArea,
  TextField,
  useConfirm,
  type Tone,
} from '@cuckcode/ui';
import { rootsOf, rulesToText, systemKeyOf, textToRules } from './knowledge-index-model.ts';

const STATUS_TONE: Readonly<Record<KnowledgeSystemStatus, Tone>> = {
  confirmed: 'success',
  suggested: 'neutral',
  ignored: 'warning',
};

type Editing = { readonly mode: 'new' } | { readonly mode: 'edit'; readonly system: KnowledgeSystem };

export function Systems({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const confirm = useConfirm();
  const key = ['knowledge-systems', projectId] as const;
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => api.listKnowledgeSystems(projectId, { signal }) });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [merging, setMerging] = useState<KnowledgeSystem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const status = useMutation({
    mutationFn: (input: { readonly id: string; readonly status: KnowledgeSystemStatus }) =>
      api.setKnowledgeSystemStatus(projectId, input.id, { status: input.status }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteKnowledgeSystem(projectId, id),
    onSuccess: refresh,
  });
  const detect = useMutation({
    mutationFn: () => api.detectKnowledgeSystems(projectId),
    onSuccess: (result) => {
      setNotice(t('code.knowledge.systems.detected', { count: result.added }));
      void refresh();
    },
  });
  const failure = status.error ?? remove.error ?? detect.error;
  const keyOf = (data: KnowledgeSystemList, id: string | null) =>
    data.systems.find((system) => system.id === id)?.key ?? null;

  return (
    <StateView
      state={toAsyncState({ status: list.status, data: list.data, error: list.error }, () => {
        void list.refetch();
      })}
      label={t('code.knowledge.systems.label')}
      isEmpty={(data: KnowledgeSystemList) => data.systems.length === 0 && !data.canManage}
      empty={{
        icon: 'folder',
        title: t('code.knowledge.systems.empty.title'),
        description: t('code.knowledge.systems.empty.description'),
      }}
      errorTitle={t('code.knowledge.systems.errorTitle')}
    >
      {(data) => (
        <Stack gap="4">
          <Text tone="muted">{t('code.knowledge.systems.intro')}</Text>
          {data.canManage ? (
            <Inline gap="2">
              <Button
                variant="secondary"
                disabled={detect.isPending}
                onClick={() => {
                  detect.mutate();
                }}
              >
                {t('code.knowledge.systems.detect')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setEditing({ mode: 'new' });
                }}
              >
                {t('code.knowledge.systems.add')}
              </Button>
            </Inline>
          ) : (
            <Text tone="muted">{t('code.knowledge.systems.readOnly')}</Text>
          )}
          {notice === null ? null : <Text>{notice}</Text>}
          {failure === null ? null : <Text tone="danger">{toApiErrorBody(failure).message}</Text>}
          <RowList
            label={t('code.knowledge.systems.label')}
            empty={t('code.knowledge.systems.empty.title')}
            isEmpty={data.systems.length === 0}
          >
            {data.systems.map((system) => {
              const parent = keyOf(data, system.parentId);
              const roots = rootsOf(system);
              return (
                <ListRow
                  key={system.id}
                  title={system.key}
                  titleMono
                  description={[
                    system.name === system.key ? null : system.name,
                    system.description === '' ? null : system.description,
                  ]
                    .filter((part) => part !== null)
                    .join(' — ')}
                  badges={
                    <Inline gap="1">
                      <Badge tone={STATUS_TONE[system.status]}>
                        {t(`code.knowledge.systems.status.${system.status}`)}
                      </Badge>
                      <Badge>{t(`code.knowledge.systems.kind.${system.kind}`)}</Badge>
                    </Inline>
                  }
                  meta={[
                    {
                      id: 'counts',
                      label: t('code.knowledge.systems.counts', {
                        files: system.counts.files,
                        symbols: system.counts.symbols,
                      }),
                    },
                    ...(roots.length === 0
                      ? []
                      : [{ id: 'roots', label: t('code.knowledge.systems.roots', { roots: roots.join(', ') }) }]),
                    ...(system.aliases.length === 0
                      ? []
                      : [
                          {
                            id: 'aliases',
                            label: t('code.knowledge.systems.aliases', { aliases: system.aliases.join(', ') }),
                          },
                        ]),
                    ...(parent === null
                      ? []
                      : [{ id: 'parent', label: t('code.knowledge.systems.parent', { parent }) }]),
                  ]}
                  trailing={
                    data.canManage ? (
                      <Menu
                        label={t('code.knowledge.systems.actions', { name: system.key })}
                        icon="more"
                        align="end"
                        items={[
                          ...(system.status === 'confirmed'
                            ? []
                            : [
                                {
                                  id: 'confirm',
                                  label: t('code.knowledge.systems.confirm'),
                                  onSelect: () => {
                                    status.mutate({ id: system.id, status: 'confirmed' });
                                  },
                                },
                              ]),
                          ...(system.status === 'ignored'
                            ? []
                            : [
                                {
                                  id: 'ignore',
                                  label: t('code.knowledge.systems.ignore'),
                                  onSelect: () => {
                                    status.mutate({ id: system.id, status: 'ignored' });
                                  },
                                },
                              ]),
                          ...(system.status === 'suggested'
                            ? []
                            : [
                                {
                                  id: 'suggest',
                                  label: t('code.knowledge.systems.suggest'),
                                  onSelect: () => {
                                    status.mutate({ id: system.id, status: 'suggested' });
                                  },
                                },
                              ]),
                          {
                            id: 'edit',
                            label: t('code.knowledge.systems.edit'),
                            onSelect: () => {
                              setEditing({ mode: 'edit', system });
                            },
                          },
                          {
                            id: 'merge',
                            label: t('code.knowledge.systems.merge'),
                            onSelect: () => {
                              setMerging(system);
                            },
                          },
                          {
                            id: 'delete',
                            label: t('code.knowledge.systems.delete'),
                            onSelect: () => {
                              void confirm({
                                title: t('code.knowledge.systems.deleteConfirm.title', { name: system.key }),
                                description: t('code.knowledge.systems.deleteConfirm.description'),
                                confirmLabel: t('code.knowledge.systems.deleteConfirm.confirm'),
                                tone: 'danger',
                              }).then((yes) => {
                                if (yes) remove.mutate(system.id);
                              });
                            },
                          },
                        ]}
                      />
                    ) : undefined
                  }
                />
              );
            })}
          </RowList>
          <FileSystems projectId={projectId} systems={data.systems} canManage={data.canManage} />
          {editing === null ? null : (
            <SystemEditor
              projectId={projectId}
              editing={editing}
              systems={data.systems}
              onClose={(saved) => {
                setEditing(null);
                if (saved) {
                  setNotice(t('code.knowledge.systems.editor.saved'));
                  void refresh();
                }
              }}
            />
          )}
          {merging === null ? null : (
            <MergeDialog
              projectId={projectId}
              into={merging}
              systems={data.systems}
              onClose={(merged) => {
                setMerging(null);
                if (merged) {
                  setNotice(t('code.knowledge.systems.mergeDialog.merged'));
                  void refresh();
                }
              }}
            />
          )}
        </Stack>
      )}
    </StateView>
  );
}

function SystemEditor({
  projectId,
  editing,
  systems,
  onClose,
}: {
  readonly projectId: string;
  readonly editing: Editing;
  readonly systems: readonly KnowledgeSystem[];
  readonly onClose: (saved: boolean) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const start = editing.mode === 'edit' ? editing.system : null;
  const [key, setKey] = useState(start?.key ?? '');
  const [name, setName] = useState(start?.name ?? '');
  const [description, setDescription] = useState(start?.description ?? '');
  const [kind, setKind] = useState<KnowledgeSystemKind>(start?.kind ?? 'module');
  const [parentId, setParentId] = useState<string>(start?.parentId ?? '');
  const [aliases, setAliases] = useState<readonly string[]>(start?.aliases ?? []);
  const [rules, setRules] = useState(start === null ? '' : rulesToText(start.rules));
  const save = useMutation({
    mutationFn: (input: KnowledgeSystemInput) => api.saveKnowledgeSystem(projectId, start?.id ?? 'new', input),
    onSuccess: () => {
      onClose(true);
    },
  });
  const title =
    start === null
      ? t('code.knowledge.systems.editor.newTitle')
      : t('code.knowledge.systems.editor.title', { name: start.key });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose(false);
      }}
      title={title}
      size="md"
      footer={
        <Button
          variant="primary"
          disabled={save.isPending || systemKeyOf(key) === '' || name.trim() === ''}
          onClick={() => {
            save.mutate({
              key: systemKeyOf(key),
              name: name.trim(),
              description: description.trim(),
              kind,
              parentId: parentId === '' ? null : parentId,
              aliases,
              rules: textToRules(rules),
            });
          }}
        >
          {t('code.knowledge.systems.editor.save')}
        </Button>
      }
    >
      <Stack gap="3">
        <TextField
          label={t('code.knowledge.systems.editor.key')}
          description={t('code.knowledge.systems.editor.keyHint')}
          value={key}
          onChange={setKey}
        />
        <TextField label={t('code.knowledge.systems.editor.name')} value={name} onChange={setName} />
        <TextArea
          label={t('code.knowledge.systems.editor.description')}
          value={description}
          onChange={setDescription}
        />
        <Select<KnowledgeSystemKind>
          label={t('code.knowledge.systems.editor.kind')}
          value={kind}
          onChange={setKind}
          options={KNOWLEDGE_SYSTEM_KINDS.map((value) => ({ value, label: t(`code.knowledge.systems.kind.${value}`) }))}
        />
        <Select<string>
          label={t('code.knowledge.systems.editor.parent')}
          value={parentId}
          onChange={setParentId}
          options={[
            { value: '', label: t('code.knowledge.systems.editor.parentNone') },
            ...systems
              .filter((system) => system.id !== start?.id)
              .map((system) => ({ value: system.id, label: t('code.knowledge.systems.option', { key: system.key }) })),
          ]}
        />
        <TagInput label={t('code.knowledge.systems.editor.aliases')} value={aliases} onChange={setAliases} max={32} />
        <TextArea
          label={t('code.knowledge.systems.editor.rules')}
          description={t('code.knowledge.systems.editor.rulesHint')}
          value={rules}
          onChange={setRules}
        />
        {save.error === null ? null : <Text tone="danger">{toApiErrorBody(save.error).message}</Text>}
      </Stack>
    </Dialog>
  );
}

function MergeDialog({
  projectId,
  into,
  systems,
  onClose,
}: {
  readonly projectId: string;
  readonly into: KnowledgeSystem;
  readonly systems: readonly KnowledgeSystem[];
  readonly onClose: (merged: boolean) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const merge = useMutation({
    mutationFn: () => api.mergeKnowledgeSystems(projectId, { into: into.id, from: [...picked] }),
    onSuccess: () => {
      onClose(true);
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose(false);
      }}
      title={t('code.knowledge.systems.mergeDialog.title', { name: into.key })}
      description={t('code.knowledge.systems.mergeDialog.description', { name: into.key })}
      size="md"
      footer={
        <Button
          variant="primary"
          disabled={picked.size === 0 || merge.isPending}
          onClick={() => {
            merge.mutate();
          }}
        >
          {t('code.knowledge.systems.mergeDialog.confirm')}
        </Button>
      }
    >
      <Stack gap="2">
        {systems
          .filter((system) => system.id !== into.id)
          .map((system) => (
            <Checkbox
              key={system.id}
              label={t('code.knowledge.systems.mergeDialog.pick', { name: system.key })}
              checked={picked.has(system.id)}
              onChange={(checked) => {
                const next = new Set(picked);
                if (checked) next.add(system.id);
                else next.delete(system.id);
                setPicked(next);
              }}
            />
          ))}
        {picked.size === 0 ? <Text tone="muted">{t('code.knowledge.systems.mergeDialog.none')}</Text> : null}
        {merge.error === null ? null : <Text tone="danger">{toApiErrorBody(merge.error).message}</Text>}
      </Stack>
    </Dialog>
  );
}

function FileSystems({
  projectId,
  systems,
  canManage,
}: {
  readonly projectId: string;
  readonly systems: readonly KnowledgeSystem[];
  readonly canManage: boolean;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const [path, setPath] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const key = ['knowledge-item-systems', projectId, shown] as const;
  const item = useQuery({
    queryKey: key,
    enabled: shown !== null,
    queryFn: ({ signal }) =>
      shown === null
        ? Promise.reject(new Error('no file'))
        : api.getKnowledgeItemSystems(projectId, { path: shown }, { signal }),
  });
  const change = useMutation({
    mutationFn: (input: { readonly add: readonly string[]; readonly remove: readonly string[] }) =>
      api.setKnowledgeItemSystems(projectId, { path: shown ?? '', add: input.add, remove: input.remove }),
    onSuccess: (answer: KnowledgeItemSystems) => {
      client.setQueryData(key, answer);
      setAdding('');
    },
  });
  return (
    <Stack gap="2">
      <Text weight="semibold">{t('code.knowledge.systems.file.label')}</Text>
      <Inline gap="2">
        <TextField label={t('code.knowledge.systems.file.path')} value={path} onChange={setPath} />
        <Button
          variant="secondary"
          disabled={path.trim() === ''}
          onClick={() => {
            setShown(path.trim().replace(/^\.\//, ''));
          }}
        >
          {t('code.knowledge.systems.file.show')}
        </Button>
      </Inline>
      {shown === null ? null : (
        <StateView
          state={toAsyncState({ status: item.status, data: item.data, error: item.error }, () => {
            void item.refetch();
          })}
          label={t('code.knowledge.systems.file.label')}
          isEmpty={() => false}
          errorTitle={t('code.knowledge.systems.errorTitle')}
        >
          {(data) => (
            <Stack gap="2">
              {data.systems.length === 0 ? <Text tone="muted">{t('code.knowledge.systems.file.none')}</Text> : null}
              {data.systems.map((assignment) => (
                <Inline key={assignment.key} gap="2">
                  <Text size="sm">
                    {t('code.knowledge.systems.file.assignment', {
                      role: t(`code.knowledge.systems.file.role.${assignment.role}`),
                      key: assignment.key,
                      source: t(`code.knowledge.systems.file.source.${assignment.source}`),
                      confidence: assignment.confidence.toFixed(2),
                    })}
                  </Text>
                  {canManage ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={change.isPending}
                      onClick={() => {
                        change.mutate({ add: [], remove: [assignment.key] });
                      }}
                    >
                      {t('code.knowledge.systems.file.remove', { key: assignment.key })}
                    </Button>
                  ) : null}
                </Inline>
              ))}
              {canManage ? (
                <Inline gap="2">
                  <Select<string>
                    label={t('code.knowledge.systems.file.add')}
                    value={adding}
                    onChange={setAdding}
                    options={[
                      { value: '', label: t('code.knowledge.systems.file.pick') },
                      ...systems
                        .filter(
                          (system) =>
                            system.status !== 'ignored' &&
                            !data.systems.some((assignment) => assignment.key === system.key),
                        )
                        .map((system) => ({
                          value: system.key,
                          label: t('code.knowledge.systems.option', { key: system.key }),
                        })),
                    ]}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={adding === '' || change.isPending}
                    onClick={() => {
                      change.mutate({ add: [adding], remove: [] });
                    }}
                  >
                    {t('code.knowledge.systems.file.addButton')}
                  </Button>
                </Inline>
              ) : null}
              {change.error === null ? null : <Text tone="danger">{toApiErrorBody(change.error).message}</Text>}
            </Stack>
          )}
        </StateView>
      )}
    </Stack>
  );
}
