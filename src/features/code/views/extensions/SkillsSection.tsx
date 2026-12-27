/**
 * The project's skills (A5.1): every level this person sees (the project's, the organisation's, their own), with the
 * ones a higher level replaces marked. Adding offers only the levels the server says they may write; a SKILL.md is
 * imported as it is. Loading, error, empty and populated through StateView.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeSkill, CodeSkillList, SaveCodeSkillRequest, SkillLevel } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  FieldsDialog,
  Inline,
  ListRow,
  RowList,
  SettingsSection,
  Skeleton,
  Stack,
  StateView,
  type MetaItem,
} from '@cuckcode/ui';
import { extensionsKey, useExtensionFeedback } from './queries.ts';

const LEVELS: readonly SkillLevel[] = ['project', 'org', 'personal'];
const ADD_PREFIX = 'code-skill-add';
const IMPORT_PREFIX = 'code-skill-import';

export function SkillsSection({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const feedback = useExtensionFeedback(projectId, 'skills');
  const [dialog, setDialog] = useState<'add' | 'import' | null>(null);
  const skills = useQuery({
    queryKey: extensionsKey(projectId, 'skills'),
    queryFn: ({ signal }) => api.listCodeSkills(projectId, { signal }),
  });
  const close = () => {
    setDialog(null);
  };
  const saved = async (skill: CodeSkill) => {
    await feedback.refresh();
    feedback.done(t('code.extensions.skills.saved', { name: skill.name }));
    close();
  };
  const save = useMutation({
    mutationFn: (body: SaveCodeSkillRequest) => api.saveCodeSkill(projectId, body),
    onSuccess: saved,
    onError: (error) => {
      feedback.failed(t('code.extensions.skills.failed'), error);
    },
  });
  const importMd = useMutation({
    mutationFn: (body: { readonly level: SkillLevel; readonly skillMd: string }) =>
      api.importCodeSkill(projectId, body),
    onSuccess: saved,
    onError: (error) => {
      feedback.failed(t('code.extensions.skills.failed'), error);
    },
  });
  const remove = useMutation({
    mutationFn: (skill: CodeSkill) => api.deleteCodeSkill(projectId, skill.id),
    onSuccess: async (_gone, skill) => {
      await feedback.refresh();
      feedback.done(t('code.extensions.skills.removed', { name: skill.name }));
    },
    onError: (error) => {
      feedback.failed(t('code.extensions.skills.failed'), error);
    },
  });
  const writable = (list: CodeSkillList | undefined) => LEVELS.filter((level) => list?.canWrite[level] === true);
  const levelOptions = writable(skills.data).map((level) => ({
    value: level,
    label: t(`code.extensions.skills.level.${level}`),
  }));
  const actions = (
    <Inline gap="2" wrap>
      <Button
        variant="secondary"
        icon="plus"
        onClick={() => {
          setDialog('add');
        }}
        disabled={levelOptions.length === 0}
      >
        {t('code.extensions.skills.add')}
      </Button>
      <Button
        variant="ghost"
        icon="upload"
        onClick={() => {
          setDialog('import');
        }}
        disabled={levelOptions.length === 0}
      >
        {t('code.extensions.skills.import')}
      </Button>
    </Inline>
  );
  return (
    <SettingsSection
      id="code-extensions-skills"
      headingLevel={3}
      title={t('code.extensions.skills.title')}
      description={t('code.extensions.skills.description')}
    >
      <StateView
        state={toAsyncState(skills, () => void skills.refetch())}
        label={t('code.extensions.skills.title')}
        errorTitle={t('code.extensions.skills.errorTitle')}
        isEmpty={(data) => data.skills.length === 0}
        empty={{
          icon: 'tool',
          title: t('code.extensions.skills.empty'),
          description: t('code.extensions.skills.emptyDescription'),
          action: actions,
        }}
        loading={<Skeleton lines={3} />}
      >
        {(data) => (
          <Stack gap="3">
            <RowList label={t('code.extensions.skills.listLabel')}>
              {data.skills.map((skill) => (
                <ListRow
                  key={skill.id}
                  title={`/${skill.name}`}
                  titleMono
                  description={skill.description}
                  meta={metaOf(skill, t)}
                  badges={
                    <Inline>
                      <Badge tone={skill.level === 'org' ? 'accent' : 'neutral'}>
                        {t(`code.extensions.skills.level.${skill.level}`)}
                      </Badge>
                      {data.shadowed.some((entry) => entry.id === skill.id) ? (
                        <Badge tone="warning">{t('code.extensions.skills.shadowed')}</Badge>
                      ) : null}
                      {skill.disableModelInvocation ? <Badge>{t('code.extensions.skills.personOnly')}</Badge> : null}
                      {skill.userInvocable ? null : <Badge>{t('code.extensions.skills.notInMenu')}</Badge>}
                    </Inline>
                  }
                  {...(data.canWrite[skill.level]
                    ? {
                        trailing: (
                          <Button
                            variant="ghost"
                            size="sm"
                            icon="trash"
                            loading={remove.isPending && remove.variables.id === skill.id}
                            onClick={() => {
                              remove.mutate(skill);
                            }}
                          >
                            {t('code.extensions.skills.remove')}
                          </Button>
                        ),
                      }
                    : {})}
                />
              ))}
            </RowList>
            {actions}
          </Stack>
        )}
      </StateView>
      {dialog === 'add' ? (
        <FieldsDialog
          idPrefix={ADD_PREFIX}
          title={t('code.extensions.skills.dialog.title')}
          submitLabel={t('code.extensions.skills.dialog.submit')}
          pending={save.isPending}
          onClose={close}
          fields={[
            { key: 'level', label: t('code.extensions.skills.dialog.level'), options: levelOptions },
            {
              key: 'name',
              label: t('code.extensions.skills.dialog.name'),
              description: t('code.extensions.skills.dialog.nameDescription'),
              required: t('code.extensions.skills.dialog.nameRequired'),
            },
            {
              key: 'description',
              label: t('code.extensions.skills.dialog.description'),
              description: t('code.extensions.skills.dialog.descriptionDescription'),
              required: t('code.extensions.skills.dialog.descriptionRequired'),
              rows: 2,
            },
            {
              key: 'body',
              label: t('code.extensions.skills.dialog.body'),
              required: t('code.extensions.skills.dialog.bodyRequired'),
              rows: 8,
            },
          ]}
          onSubmit={(values) => {
            save.mutate({
              level: levelOf(values.level),
              name: values.name.trim(),
              description: values.description,
              body: values.body,
            });
          }}
        />
      ) : null}
      {dialog === 'import' ? (
        <FieldsDialog
          idPrefix={IMPORT_PREFIX}
          title={t('code.extensions.skills.importDialog.title')}
          submitLabel={t('code.extensions.skills.importDialog.submit')}
          pending={importMd.isPending}
          onClose={close}
          fields={[
            { key: 'level', label: t('code.extensions.skills.dialog.level'), options: levelOptions },
            {
              key: 'skillMd',
              label: t('code.extensions.skills.importDialog.file'),
              required: t('code.extensions.skills.importDialog.fileRequired'),
              rows: 10,
            },
          ]}
          onSubmit={(values) => {
            importMd.mutate({ level: levelOf(values.level), skillMd: values.skillMd });
          }}
        />
      ) : null}
    </SettingsSection>
  );
}

const levelOf = (value: string): SkillLevel => LEVELS.find((level) => level === value) ?? 'personal';

function metaOf(skill: CodeSkill, t: ReturnType<typeof useCopy>): MetaItem[] {
  return [
    { id: 'version', label: t('code.extensions.skills.version', { version: String(skill.version) }) },
    ...(skill.argumentHint === null ? [] : [{ id: 'hint', label: skill.argumentHint, mono: true }]),
  ];
}
