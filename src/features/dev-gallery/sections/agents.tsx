/**
 * The "Agents and tools" gallery section (Wave 6): the small parts (IconTile, MetaLine, ActionBar, StatusLine,
 * CardHeader, ListRow, RowList, PermissionControl, UsageRing) and what they compose (ItemCard, RunCard,
 * ToolPermissionList, MemoryList, FileStatusList, StepList, ColumnPanel in a CompareGrid, ToggleGroupList,
 * FormDialog). Fixed timestamps keep the screenshots stable.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  ActionBar,
  Badge,
  CardHeader,
  Button,
  ColumnPanel,
  CompareGrid,
  FieldsDialog,
  FileStatusList,
  FormDialog,
  Grid,
  IconTile,
  Inline,
  ListRow,
  MemoryList,
  MetaLine,
  PermissionControl,
  ItemCard,
  RowList,
  RunCard,
  Stack,
  StatusLine,
  StepList,
  Text,
  TextField,
  ToggleGroupList,
  ToolPermissionList,
  UsageRing,
  type FormFieldError,
  type PermissionValue,
  type ToggleGroupSpec,
} from '@cuckcode/ui';

const AT = {
  earlier: '2026-10-12T09:30:00Z',
  start: '2026-10-14T08:05:00Z',
  end: '2026-10-14T08:21:00Z',
} as const;

const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  markdown: 'text/markdown',
  csv: 'text/csv',
} as const;

const noop = (): void => undefined;

/** The FieldsDialog specimen's field id prefix. */
const KB_FIELDS = 'gallery-kb';

function PermissionDemo() {
  const [value, setValue] = useState<PermissionValue>('ask');
  return <PermissionControl value={value} onChange={setValue} label={t('gallery.agents.sample.permission')} />;
}

function ToolsDemo() {
  const [permissions, setPermissions] = useState<Readonly<Record<string, PermissionValue>>>({
    web: 'allow',
    code: 'ask',
    search: 'allow',
    create: 'deny',
  });
  const set = (id: string, permission: PermissionValue): void => {
    setPermissions((current) => ({ ...current, [id]: permission }));
  };
  const tool = (id: string, key: 'webSearch' | 'codeRun' | 'searchIssues' | 'createIssue', readOnly = false) => ({
    id,
    title: t(`gallery.agents.sample.${key}.title`),
    name: t(`gallery.agents.sample.${key}.name`),
    description: t(`gallery.agents.sample.${key}.description`),
    readOnly,
    permission: permissions[id] ?? 'ask',
  });
  return (
    <ToolPermissionList
      label={t('gallery.agents.sample.toolsLabel')}
      onChange={set}
      groups={[
        {
          id: 'builtin',
          title: t('gallery.agents.sample.builtin'),
          items: [tool('web', 'webSearch', true), tool('code', 'codeRun')],
        },
        {
          id: 'linear',
          title: t('gallery.agents.sample.linear'),
          items: [tool('search', 'searchIssues', true), tool('create', 'createIssue')],
        },
      ]}
    />
  );
}

function ToggleDemo() {
  const [on, setOn] = useState<Readonly<Record<string, boolean>>>({ memory: true, linear: true, github: false });
  const groups: ToggleGroupSpec[] = [
    {
      id: 'memory',
      title: t('gallery.agents.sample.toggles.memory'),
      items: [{ id: 'memory', label: t('gallery.agents.sample.toggles.useMemory'), checked: on['memory'] ?? false }],
    },
    {
      id: 'connectors',
      title: t('gallery.agents.sample.toggles.connectors'),
      items: [
        { id: 'linear', label: t('gallery.agents.sample.linear'), checked: on['linear'] ?? false },
        {
          id: 'github',
          label: t('gallery.agents.sample.toggles.github'),
          description: t('gallery.agents.sample.toggles.githubWhy'),
          checked: false,
          disabled: true,
        },
      ],
    },
    {
      id: 'knowledge',
      title: t('gallery.agents.sample.toggles.knowledge'),
      items: [],
      empty: t('gallery.agents.sample.toggles.noKnowledge'),
    },
  ];
  return (
    <ToggleGroupList
      groups={groups}
      onToggle={(_group, item, checked) => {
        setOn((current) => ({ ...current, [item]: checked }));
      }}
    />
  );
}

function FormDialogDemo() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [added, setAdded] = useState<string | null>(null);
  const submit = (): void => {
    const next: FormFieldError[] = [
      ...(name.trim() === ''
        ? [{ fieldId: 'gallery-connector-name', message: t('gallery.agents.sample.dialog.nameError') }]
        : []),
      ...(url.startsWith('https://')
        ? []
        : [{ fieldId: 'gallery-connector-url', message: t('gallery.agents.sample.dialog.urlError') }]),
    ];
    setErrors(next);
    if (next.length > 0) return;
    setAdded(name.trim());
    setOpen(false);
  };
  const errorOf = (fieldId: string) => errors.find((error) => error.fieldId === fieldId)?.message;
  const nameError = errorOf('gallery-connector-name');
  const urlError = errorOf('gallery-connector-url');
  return (
    <Stack gap="2" align="start">
      <Button
        icon="plus"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('gallery.agents.sample.dialog.open')}
      </Button>
      {added === null ? null : (
        <Text size="sm" tone="muted">
          {t('gallery.agents.sample.dialog.added', { name: added })}
        </Text>
      )}
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t('gallery.agents.sample.dialog.title')}
        description={t('gallery.agents.sample.dialog.description')}
        submitLabel={t('gallery.agents.sample.dialog.submit')}
        onSubmit={submit}
        errors={errors}
      >
        <TextField
          id="gallery-connector-name"
          label={t('gallery.agents.sample.dialog.name')}
          value={name}
          onChange={setName}
          {...(nameError === undefined ? {} : { error: nameError })}
        />
        <TextField
          id="gallery-connector-url"
          type="url"
          label={t('gallery.agents.sample.dialog.url')}
          value={url}
          onChange={setUrl}
          {...(urlError === undefined ? {} : { error: urlError })}
        />
      </FormDialog>
    </Stack>
  );
}

function FieldsDialogDemo() {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  return (
    <Stack gap="2" align="start">
      <Button
        icon="plus"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('gallery.agents.sample.fieldsOpen')}
      </Button>
      {created === null ? null : (
        <Text size="sm" tone="muted">
          {t('gallery.agents.sample.fieldsCreated', { name: created })}
        </Text>
      )}
      {open ? (
        <FieldsDialog<'name' | 'description'>
          idPrefix={KB_FIELDS}
          title={t('gallery.agents.sample.fieldsTitle')}
          submitLabel={t('gallery.agents.sample.fieldsSubmit')}
          fields={[
            {
              key: 'name',
              label: t('gallery.agents.sample.dialog.name'),
              required: t('gallery.agents.sample.dialog.nameError'),
            },
            { key: 'description', label: t('gallery.agents.sample.fieldsDescription'), rows: 3 },
          ]}
          pending={false}
          onSubmit={(values) => {
            setCreated(values.name);
            setOpen(false);
          }}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </Stack>
  );
}

export function AgentsSection() {
  const linear = t('gallery.agents.sample.linear');
  return (
    <GallerySection name="agents" title={t('gallery.agents.title')}>
      <Specimen caption={t('gallery.agents.captions.iconTile')}>
        <Inline gap="2" wrap>
          <IconTile icon="connector" />
          <IconTile icon="run" tone="accent" />
          <IconTile icon="knowledge" tone="success" />
          <IconTile icon="memory" tone="warning" />
          <IconTile icon="error" tone="danger" />
          <IconTile icon="space" size="sm" />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.metaLine')}>
        <MetaLine
          items={[
            { id: 'model', label: t('gallery.agents.sample.model'), icon: 'assistant' },
            { id: 'tools', label: t('gallery.agents.sample.tools') },
            { id: 'name', label: t('gallery.agents.sample.toolName'), mono: true },
            { id: 'updated', label: t('gallery.agents.sample.updated'), time: AT.earlier },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.actionBar')}>
        <ActionBar
          label={t('gallery.agents.sample.actionsFor', { name: linear })}
          actions={[
            { id: 'edit', label: t('gallery.agents.sample.edit'), icon: 'edit', onSelect: noop },
            { id: 'check', label: t('gallery.agents.sample.check'), onSelect: noop, variant: 'ghost' },
            { id: 'remove', label: t('gallery.agents.sample.remove'), icon: 'trash', iconOnly: true, onSelect: noop },
          ]}
          overflow={[
            { id: 'rename', label: t('gallery.agents.sample.rename'), onSelect: noop },
            { id: 'duplicate', label: t('gallery.agents.sample.duplicate'), onSelect: noop },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.statusLine')}>
        <Stack gap="3">
          <StatusLine status={{ tone: 'success', label: t('gallery.agents.sample.connected') }} />
          <StatusLine status={{ tone: 'accent', label: t('gallery.agents.sample.indexing'), progress: 0.4 }} />
          <StatusLine status={{ tone: 'neutral', label: t('gallery.agents.sample.queued'), progress: null }} />
          <StatusLine
            status={{ tone: 'danger', label: t('gallery.agents.sample.failed'), icon: 'warning' }}
            detail={t('gallery.agents.sample.detail')}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.resourceHeader')}>
        <CardHeader
          size="sm"
          title={linear}
          icon="connector"
          status={{ tone: 'warning', label: t('gallery.agents.sample.needsAuth') }}
          onOpen={noop}
          openLabel={t('gallery.agents.sample.open')}
          trailing={<Badge tone="accent">{t('gallery.agents.sample.beta')}</Badge>}
        />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.resourceCard')}>
        <Grid as="ul" minColumn="md" gap="4">
          <ItemCard
            as="li"
            title={linear}
            description={t('gallery.agents.sample.linearDescription')}
            icon="connector"
            status={{ tone: 'success', label: t('gallery.agents.sample.connected') }}
            meta={[
              { id: 'url', label: t('gallery.agents.sample.linearUrl'), mono: true },
              { id: 'tools', label: t('gallery.agents.sample.tools') },
              { id: 'auth', label: t('gallery.agents.sample.oauth') },
            ]}
            onOpen={noop}
            openLabel={t('gallery.agents.sample.open')}
            actionsLabel={t('gallery.agents.sample.actionsFor', { name: linear })}
            actions={[{ id: 'check', label: t('gallery.agents.sample.check'), onSelect: noop }]}
            overflow={[{ id: 'remove', label: t('gallery.agents.sample.remove'), onSelect: noop, danger: true }]}
          />
          <ItemCard
            as="li"
            title={t('gallery.agents.sample.researcher')}
            description={t('gallery.agents.sample.researcherDescription')}
            icon="assistant"
            meta={[
              { id: 'model', label: t('gallery.agents.sample.model') },
              { id: 'tools', label: t('gallery.agents.sample.tools') },
            ]}
            actionsLabel={t('gallery.agents.sample.actionsFor', { name: t('gallery.agents.sample.researcher') })}
            actions={[
              { id: 'edit', label: t('gallery.agents.sample.edit'), icon: 'edit', onSelect: noop },
              { id: 'duplicate', label: t('gallery.agents.sample.duplicate'), onSelect: noop, variant: 'ghost' },
            ]}
          />
          <ItemCard
            as="li"
            title={t('gallery.agents.sample.handbook')}
            description={t('gallery.agents.sample.handbookDescription')}
            icon="knowledge"
            status={{ tone: 'accent', label: t('gallery.agents.sample.indexing'), progress: 0.65 }}
            meta={[
              { id: 'docs', label: t('gallery.agents.sample.documents') },
              { id: 'updated', label: t('gallery.agents.sample.updated'), time: AT.earlier },
            ]}
          />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.listRow')}>
        <RowList label={t('gallery.agents.sample.rows')}>
          <ListRow
            title={linear}
            description={t('gallery.agents.sample.linearDescription')}
            meta={[{ id: 'tools', label: t('gallery.agents.sample.tools') }]}
            leading={<IconTile icon="connector" size="sm" />}
            trailing={<Button size="sm">{t('gallery.agents.sample.check')}</Button>}
          />
          <ListRow
            title={t('gallery.agents.sample.github')}
            status={{ tone: 'warning', label: t('gallery.agents.sample.needsAuth') }}
            leading={<IconTile icon="connector" size="sm" />}
          />
          <ListRow
            title={t('gallery.agents.sample.toolName')}
            titleMono
            description={t('gallery.agents.sample.searchIssues.description')}
          />
        </RowList>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.rowList')}>
        <RowList label={t('gallery.agents.sample.rows')} isEmpty empty={t('gallery.agents.sample.empty')} />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.permissionControl')}>
        <PermissionDemo />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.toolPermissionList')}>
        <ToolsDemo />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.memoryList')}>
        <MemoryList
          label={t('gallery.agents.sample.memories')}
          items={[
            { id: 'm1', text: t('gallery.agents.sample.memory1'), updatedAt: AT.earlier },
            {
              id: 'm2',
              text: t('gallery.agents.sample.memory2'),
              updatedAt: AT.start,
              source: t('gallery.agents.sample.memorySource'),
            },
            { id: 'm3', text: t('gallery.agents.sample.memory3'), updatedAt: AT.end },
          ]}
          onEdit={noop}
          onForget={noop}
        />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.fileStatusList')}>
        <FileStatusList
          label={t('gallery.agents.sample.files')}
          items={[
            {
              id: 'f1',
              name: t('gallery.agents.sample.fileReady'),
              mimeType: MIME.pdf,
              sizeBytes: 2_480_000,
              status: { tone: 'success', label: t('gallery.agents.sample.ready') },
              detail: t('gallery.agents.sample.passages'),
              actions: [{ id: 'remove', label: t('gallery.agents.sample.remove'), onSelect: noop, danger: true }],
            },
            {
              id: 'f2',
              name: t('gallery.agents.sample.fileIndexing'),
              mimeType: MIME.docx,
              sizeBytes: 840_000,
              status: { tone: 'accent', label: t('gallery.agents.sample.indexing'), progress: 0.4 },
            },
            {
              id: 'f3',
              name: t('gallery.agents.sample.fileQueued'),
              mimeType: MIME.markdown,
              sizeBytes: 12_400,
              status: { tone: 'neutral', label: t('gallery.agents.sample.queued'), progress: null },
            },
            {
              id: 'f4',
              name: t('gallery.agents.sample.fileFailed'),
              mimeType: MIME.csv,
              sizeBytes: 5_600_000,
              status: { tone: 'danger', label: t('gallery.agents.sample.failed') },
              detail: t('gallery.agents.sample.readFailed'),
              actions: [{ id: 'remove', label: t('gallery.agents.sample.remove'), onSelect: noop, danger: true }],
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.stepList')}>
        <StepList
          label={t('gallery.agents.sample.steps')}
          steps={[
            { id: 's1', title: t('gallery.agents.sample.step1'), status: 'done', time: AT.start },
            { id: 's2', title: t('gallery.agents.sample.step2'), status: 'done', time: AT.end },
            { id: 's3', title: t('gallery.agents.sample.step3'), status: 'running' },
            { id: 's6', title: t('gallery.agents.sample.step6'), status: 'failed' },
            { id: 's4', title: t('gallery.agents.sample.step4'), status: 'pending' },
            { id: 's5', title: t('gallery.agents.sample.step5'), status: 'skipped' },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.runCard')}>
        <Grid as="ul" minColumn="md" gap="4">
          <RunCard
            as="li"
            title={t('gallery.agents.sample.run1')}
            status="running"
            progress={0.55}
            currentStep={t('gallery.agents.sample.step3')}
            createdAt={AT.start}
            onOpen={noop}
            openLabel={t('gallery.agents.sample.open')}
            actionsLabel={t('gallery.agents.sample.actionsFor', { name: t('gallery.agents.sample.run1') })}
            actions={[{ id: 'cancel', label: t('gallery.agents.sample.cancel'), onSelect: noop }]}
          />
          <RunCard
            as="li"
            title={t('gallery.agents.sample.run2')}
            status="succeeded"
            progress={1}
            createdAt={AT.start}
            finishedAt={AT.end}
            summary={t('gallery.agents.sample.run2Summary')}
            actionsLabel={t('gallery.agents.sample.actionsFor', { name: t('gallery.agents.sample.run2') })}
            actions={[{ id: 'open', label: t('gallery.agents.sample.openResult'), onSelect: noop, variant: 'primary' }]}
          />
          <RunCard
            as="li"
            title={t('gallery.agents.sample.run3')}
            status="failed"
            progress={0.3}
            createdAt={AT.earlier}
            finishedAt={AT.start}
            error={t('gallery.agents.sample.run3Error')}
          />
          <RunCard as="li" title={t('gallery.agents.sample.run4')} status="queued" progress={0} createdAt={AT.end} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.usageRing')}>
        <Inline gap="3" align="center" wrap>
          <UsageRing value={30} max={100} label={t('gallery.agents.sample.ring30')} />
          <UsageRing value={85} max={100} label={t('gallery.agents.sample.ring85')} />
          <UsageRing value={97} max={100} label={t('gallery.agents.sample.ring97')} />
          <UsageRing value={30} max={100} label={t('gallery.agents.sample.ring30')} size="md" />
          <UsageRing value={97} max={100} label={t('gallery.agents.sample.ring97')} size="md" />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.columnPanel')}>
        <ColumnPanel
          title={t('gallery.agents.sample.modelA')}
          status={{ tone: 'success', label: t('gallery.agents.sample.done') }}
          meta={[
            { id: 'latency', label: t('gallery.agents.sample.latency') },
            { id: 'tokens', label: t('gallery.agents.sample.tokens') },
          ]}
          maxHeight="viewport"
        >
          <Text as="p" size="sm">
            {t('gallery.agents.sample.long')}
          </Text>
        </ColumnPanel>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.compareGrid')}>
        <CompareGrid label={t('gallery.agents.sample.compare')} columns={3}>
          <ColumnPanel
            title={t('gallery.agents.sample.modelA')}
            status={{ tone: 'success', label: t('gallery.agents.sample.done') }}
            meta={[
              { id: 'latency', label: t('gallery.agents.sample.latency') },
              { id: 'tokens', label: t('gallery.agents.sample.tokens') },
            ]}
            actionsLabel={t('gallery.agents.sample.actionsFor', { name: t('gallery.agents.sample.modelA') })}
            actions={[
              { id: 'copy', label: t('gallery.agents.sample.copy'), icon: 'copy', iconOnly: true, onSelect: noop },
            ]}
          >
            <Text as="p" size="sm">
              {t('gallery.agents.sample.answerA')}
            </Text>
          </ColumnPanel>
          <ColumnPanel
            title={t('gallery.agents.sample.modelB')}
            status={{ tone: 'accent', label: t('gallery.agents.sample.streaming') }}
            busy
          >
            <Text as="p" size="sm">
              {t('gallery.agents.sample.answerB')}
            </Text>
          </ColumnPanel>
          <ColumnPanel
            title={t('gallery.agents.sample.modelC')}
            status={{ tone: 'danger', label: t('gallery.agents.sample.failed') }}
          >
            <Text as="p" size="sm" tone="danger">
              {t('gallery.agents.sample.answerC')}
            </Text>
          </ColumnPanel>
        </CompareGrid>
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.toggleGroupList')}>
        <ToggleDemo />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.formDialog')}>
        <FormDialogDemo />
      </Specimen>
      <Specimen caption={t('gallery.agents.captions.fieldsDialog')}>
        <FieldsDialogDemo />
      </Specimen>
      {/* @gen:specimens:agents */}
    </GallerySection>
  );
}
