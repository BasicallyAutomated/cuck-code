/** Starters and galleries (A5.8): the starters a person may use, by level, and a project started from one. */
import { useState } from 'react';
import {
  Badge,
  Button,
  ListRow,
  RowList,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  StateView,
  Text,
  TextField,
  useToast,
} from '@cuckcode/ui';
import { pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useLoaded } from '../forks/useLoaded.ts';
import { useStarters, type GalleryStarter, type StarterKind, type StarterLevel } from './source.ts';

type LevelFilter = StarterLevel | 'all';
type KindFilter = StarterKind | 'all';

export function StartersView() {
  const t = useCopy();
  const source = useStarters();
  const [level, setLevel] = useState<LevelFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [state] = useLoaded(['starters', level, kind, search], () =>
    source.gallery({ level: level === 'all' ? undefined : level, kind: kind === 'all' ? undefined : kind, search }),
  );
  return (
    <ScrollArea label={t('code.starters.label')} focusable>
      <Stack gap="3">
        <Text tone="muted">{t('code.starters.intro')}</Text>
        <SegmentedControl
          label={t('code.starters.level')}
          value={level}
          options={(['all', 'personal', 'org', 'hub'] as const).map((value) => ({
            value,
            label: t(`code.starters.levels.${value}`),
          }))}
          onChange={setLevel}
        />
        <Select
          label={t('code.starters.kind')}
          value={kind}
          options={(['all', 'project', 'automation', 'front-page'] as const).map((value) => ({
            value,
            label: t(`code.starters.kinds.${value}`),
          }))}
          onChange={setKind}
        />
        <TextField label={t('code.starters.search')} type="search" value={search} onChange={setSearch} />
        <StateView
          state={state}
          label={t('code.starters.label')}
          errorTitle={t('code.starters.errorTitle')}
          loading={<Text tone="muted">{t('code.starters.loading')}</Text>}
          isEmpty={(data) => data.length === 0}
          empty={{
            icon: 'archive',
            title: t('code.starters.emptyTitle'),
            description: t('code.starters.emptyDescription'),
          }}
        >
          {(data) => (
            <RowList label={t('code.starters.label')}>
              {data.map((starter) => (
                <StarterRow key={starter.id} starter={starter} />
              ))}
            </RowList>
          )}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}

function StarterRow({ starter }: { readonly starter: GalleryStarter }) {
  const t = useCopy();
  const toast = useToast();
  const source = useStarters();
  const [name, setName] = useState(starter.title);
  return (
    <ListRow
      title={starter.title}
      description={starter.description}
      badges={
        <>
          <Badge tone="neutral">{t(`code.starters.levels.${starter.level}`)}</Badge>
          <Badge tone="neutral">
            {t(`code.starters.files.${pluralForm(starter.fileCount)}`, { count: starter.fileCount })}
          </Badge>
        </>
      }
      trailing={
        // Nothing starts an automation or a Front Page from a starter yet (no consumer): said, not hidden.
        starter.kind !== 'project' ? (
          <Text tone="muted">{t('code.starters.notYet')}</Text>
        ) : (
          <Stack gap="2">
            <TextField label={t('code.starters.projectName')} value={name} onChange={setName} />
            <Button
              aria-label={t('code.starters.useLabel', { title: starter.title })}
              disabled={name.trim() === ''}
              onClick={() => {
                void source.start(starter.id, name.trim()).then((result) => {
                  if (result.ok)
                    toast.show({
                      title: t('code.starters.started', { name: name.trim(), count: result.files }),
                      tone: 'success',
                    });
                  else
                    toast.show({
                      title: t('code.starters.startFailed', {
                        reason: t(`code.starters.refusal.${result.reason}` as 'code.starters.refusal.invalid'),
                      }),
                      tone: 'danger',
                    });
                });
              }}
            >
              {t('code.starters.use')}
            </Button>
          </Stack>
        )
      }
    />
  );
}
