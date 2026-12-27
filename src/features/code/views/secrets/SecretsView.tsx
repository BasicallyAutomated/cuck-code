/**
 * The project's secrets (A3.14, DESIGN § Additions 6): what its commands receive as environment variables, by name.
 * A value is WRITE-ONLY here: the form sends it once and nothing ever shows it again (the server answers names and
 * metadata only), so replacing a secret means typing the new value. The organisation's secrets the project inherits
 * are listed with it; whoever manages the organisation adds and removes those in the second section.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ProjectSecret, ProjectSecretList } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  EmptyState,
  FormDialog,
  Inline,
  ListRow,
  PasswordField,
  RowList,
  ScrollArea,
  SettingsSection,
  Stack,
  Text,
  TextField,
  useConfirm,
  useToast,
  type FormFieldError,
  type MetaItem,
} from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';

/** Mirrors the server's rule (src/api/worker/http/code.ts › SECRET_NAME_PATTERN), for an early answer in the form. */
const NAME = /^(?!CC_)[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MIN_VALUE = 8;

type Scope = ProjectSecret['scope'];

const secretsKey = (projectId: string) => [...CODE_QUERY_KEY, 'secrets', projectId] as const;
const ORG_SECRETS_KEY = [...CODE_QUERY_KEY, 'org-secrets'] as const;

export function SecretsView() {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const projectSecrets = useQuery({
    queryKey: secretsKey(project.id),
    queryFn: ({ signal }) => api.listCodeProjectSecrets(project.id, { signal }),
  });
  // Only someone who may see the organisation's secrets gets a list; anyone else's answer is an error, and the
  // section is simply not drawn.
  const orgSecrets = useQuery({
    queryKey: ORG_SECRETS_KEY,
    queryFn: ({ signal }) => api.listOrgSecrets({ signal }),
    enabled: project.scope === 'org',
    retry: false,
  });
  return (
    <ScrollArea label={t('code.secrets.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.secrets.intro')}</Text>
        {projectSecrets.isError ? (
          <EmptyState
            icon="security"
            title={t('code.secrets.unavailable.title')}
            description={t(`errors.code.${toApiErrorBody(projectSecrets.error).code}`)}
          />
        ) : projectSecrets.data === undefined ? null : (
          <SecretSection id="code-secrets-project" scope="project" list={projectSecrets.data} projectId={project.id} />
        )}
        {orgSecrets.data?.canManage === true ? (
          <SecretSection id="code-secrets-org" scope="org" list={orgSecrets.data} projectId={project.id} />
        ) : null}
      </Stack>
    </ScrollArea>
  );
}

function SecretSection({
  id,
  scope,
  list,
  projectId,
}: {
  readonly id: string;
  readonly scope: Scope;
  readonly list: ProjectSecretList;
  readonly projectId: string;
}) {
  const t = useCopy();
  const toast = useToast();
  const confirm = useConfirm();
  const { api } = useServices();
  const client = useQueryClient();
  const [editing, setEditing] = useState<{ readonly name: string | null } | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: [...CODE_QUERY_KEY] });
  const remove = useMutation({
    mutationFn: (name: string) =>
      scope === 'project' ? api.deleteCodeProjectSecret(projectId, name) : api.deleteOrgSecret(name),
    onSuccess: async (_null, name) => {
      await refresh();
      toast.show({ title: t('code.secrets.removed', { name }), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.secrets.removeFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const askRemove = async (name: string): Promise<void> => {
    const yes = await confirm({
      title: t('code.secrets.removeConfirm.title', { name }),
      description: t('code.secrets.removeConfirm.description'),
      confirmLabel: t('code.secrets.removeConfirm.confirm'),
      tone: 'danger',
    });
    if (yes) remove.mutate(name);
  };
  const ownItems = scope === 'org' ? list.items.filter((item) => item.scope === 'org') : list.items;
  const manageable = (item: ProjectSecret) => list.canManage && item.scope === scope;
  return (
    <SettingsSection
      id={id}
      title={scope === 'project' ? t('code.secrets.projectTitle') : t('code.secrets.orgTitle')}
      description={scope === 'project' ? t('code.secrets.projectDescription') : t('code.secrets.orgDescription')}
    >
      <Stack gap="3">
        <RowList label={t('code.secrets.listLabel')} isEmpty={ownItems.length === 0}>
          {ownItems.map((item) => (
            <ListRow
              key={`${item.scope}:${item.name}`}
              title={item.name}
              titleMono
              {...(item.description === '' ? {} : { description: item.description })}
              meta={metaOf(item, t)}
              badges={
                <Inline>
                  {item.scope === 'org' && scope === 'project' ? <Badge>{t('code.secrets.fromOrg')}</Badge> : null}
                  {item.overridden ? <Badge tone="warning">{t('code.secrets.overridden')}</Badge> : null}
                  {item.source === 'import' ? <Badge tone="accent">{t('code.secrets.imported')}</Badge> : null}
                </Inline>
              }
              {...(manageable(item)
                ? {
                    trailing: (
                      <Inline>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditing({ name: item.name });
                          }}
                        >
                          {t('code.secrets.replace')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="trash"
                          loading={remove.isPending && remove.variables === item.name}
                          onClick={() => {
                            void askRemove(item.name);
                          }}
                        >
                          {t('code.secrets.remove')}
                        </Button>
                      </Inline>
                    ),
                  }
                : {})}
            />
          ))}
        </RowList>
        {ownItems.length === 0 ? <Text tone="muted">{t('code.secrets.empty')}</Text> : null}
        {list.canManage ? (
          <div>
            <Button
              variant="secondary"
              icon="plus"
              onClick={() => {
                setEditing({ name: null });
              }}
            >
              {t('code.secrets.add')}
            </Button>
          </div>
        ) : (
          <Text tone="muted">{t('code.secrets.readOnly')}</Text>
        )}
      </Stack>
      {editing === null ? null : (
        <SecretDialog
          scope={scope}
          projectId={projectId}
          fixedName={editing.name}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={refresh}
        />
      )}
    </SettingsSection>
  );
}

function metaOf(item: ProjectSecret, t: ReturnType<typeof useCopy>): MetaItem[] {
  const meta: MetaItem[] = [
    item.updatedBy === null
      ? { id: 'updated', label: t('code.secrets.updated'), time: item.updatedAt }
      : { id: 'updated', label: t('code.secrets.updatedBy', { name: item.updatedBy }), time: item.updatedAt },
  ];
  meta.push(
    item.lastUsedAt === null
      ? { id: 'used', label: t('code.secrets.neverUsed') }
      : { id: 'used', label: t('code.secrets.lastUsed'), time: item.lastUsedAt },
  );
  return meta;
}

function SecretDialog({
  scope,
  projectId,
  fixedName,
  onClose,
  onSaved,
}: {
  readonly scope: Scope;
  readonly projectId: string;
  /** Replacing this secret (its name is fixed); null: adding one. */
  readonly fixedName: string | null;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void>;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const [name, setName] = useState(fixedName ?? '');
  const [value, setValue] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const save = useMutation({
    mutationFn: () => {
      const body = { value, ...(description.trim() === '' ? {} : { description: description.trim() }) };
      return scope === 'project' ? api.putCodeProjectSecret(projectId, name, body) : api.putOrgSecret(name, body);
    },
    onSuccess: async (saved) => {
      // The value leaves memory with the dialog; nothing about it is kept.
      setValue('');
      await onSaved();
      toast.show({ title: t('code.secrets.saved', { name: saved.name }), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      toast.show({
        title: t('code.secrets.saveFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const submit = () => {
    const found: FormFieldError[] = [];
    if (!NAME.test(name)) found.push({ fieldId: 'code-secret-name', message: t('code.secrets.nameInvalid') });
    if (value.length < MIN_VALUE) {
      found.push({ fieldId: 'code-secret-value', message: t('code.secrets.valueTooShort', { min: MIN_VALUE }) });
    }
    setErrors(found);
    if (found.length === 0) save.mutate();
  };
  const errorOf = (fieldId: string) => errors.find((error) => error.fieldId === fieldId)?.message;
  const nameError = errorOf('code-secret-name');
  const valueError = errorOf('code-secret-value');
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={fixedName === null ? t('code.secrets.addTitle') : t('code.secrets.replaceTitle', { name: fixedName })}
      description={t('code.secrets.dialogDescription')}
      submitLabel={fixedName === null ? t('code.secrets.add') : t('code.secrets.replace')}
      pending={save.isPending}
      errors={errors}
      onSubmit={submit}
    >
      <Stack gap="4">
        {fixedName === null ? (
          <TextField
            id="code-secret-name"
            label={t('code.secrets.name')}
            description={t('code.secrets.nameDescription')}
            value={name}
            onChange={setName}
            autoComplete="off"
            {...(nameError === undefined ? {} : { error: nameError })}
          />
        ) : null}
        <PasswordField
          id="code-secret-value"
          label={t('code.secrets.value')}
          description={t('code.secrets.valueDescription')}
          value={value}
          onChange={setValue}
          autoComplete="new-password"
          {...(valueError === undefined ? {} : { error: valueError })}
        />
        <TextField
          id="code-secret-description"
          label={t('code.secrets.description')}
          value={description}
          onChange={setDescription}
          autoComplete="off"
        />
      </Stack>
    </FormDialog>
  );
}
