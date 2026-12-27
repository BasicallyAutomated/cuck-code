/**
 * Import from other harness (2026-12-01): one dialog, opened from Import's one entry
 * (./ImportPage.tsx), where was.
 *
 *  1. The harness: Claude Code, then every import source the server lists (`listHarnessImportSources`: Codex,
 *     OpenCode), one that cannot be read here shown with why and not offered.
 *  2. What comes in:
 *     - Claude Code: its transfer, unchanged (`onClaude` opens /code?import=claude: the terminal command, or a bundle
 *       uploaded and picked from, ../claude-transfer/TransferForm.tsx);
 *     - Codex / OpenCode: which of its projects, the name it gets here and what comes with it (its files, chats,
 *       instruction files and config), then one import of it (`createCodeImport`, a `harness` source); `onStarted`
 *       opens the job, which says what came in and offers "Continue in …".
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Box,
  Button,
  Callout,
  Checkbox,
  Dialog,
  Inline,
  RadioGroup,
  Select,
  Stack,
  StateView,
  Text,
  TextField,
} from '@cuckcode/ui';
import type {
  CodeImportJob,
  HarnessImportProject,
  HarnessImportSource,
  HarnessImportSourceId,
  Id,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, pluralForm, toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { ChatPicker } from './ChatPicker.tsx';
import { FolderlessImport } from './FolderlessImport.tsx';
import { importFailureText } from './drafts.ts';

/** The harnesses offered, in this order: Claude Code's own transfer, then the server's import sources. */
type Picked = 'claude-code' | HarnessImportSourceId;
const ORDER: readonly HarnessImportSourceId[] = ['codex', 'opencode'];

export function HarnessImportDialog({
  open,
  onOpenChange,
  onClaude,
  onStarted,
  onOpenChat,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Claude Code picked: its transfer's own page. */
  readonly onClaude: () => void;
  /** A Codex or OpenCode import started: its job. */
  readonly onStarted: (job: CodeImportJob) => void;
  /** A folderless chat that came in as a projectless chat: open it. Absent: no Open button. */
  readonly onOpenChat?: (sessionId: Id) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const sources = useQuery({
    queryKey: [...CODE_QUERY_KEY, 'harness-import-sources'],
    queryFn: ({ signal }) => api.listHarnessImportSources({ signal }),
    enabled: open,
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('code.imports.harnessImport.title')}
      description={t('code.imports.harnessImport.dialogDescription')}
      size="md"
    >
      <StateView
        state={toAsyncState(sources, () => void sources.refetch())}
        label={t('code.imports.harnessImport.region')}
        errorTitle={t('code.imports.harnessImport.error')}
      >
        {(data) => (
          <HarnessImportForm
            sources={[...data.sources].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id))}
            onClaude={onClaude}
            onStarted={onStarted}
            {...(onOpenChat === undefined ? {} : { onOpenChat })}
            onCancel={() => {
              onOpenChange(false);
            }}
          />
        )}
      </StateView>
    </Dialog>
  );
}

function HarnessImportForm({
  sources,
  onClaude,
  onStarted,
  onOpenChat,
  onCancel,
}: {
  readonly sources: readonly HarnessImportSource[];
  readonly onClaude: () => void;
  readonly onStarted: (job: CodeImportJob) => void;
  readonly onOpenChat?: (sessionId: Id) => void;
  readonly onCancel: () => void;
}) {
  const t = useCopy();
  const [picked, setPicked] = useState<Picked>('claude-code');
  const source = sources.find((entry) => entry.id === picked) ?? null;
  return (
    <Stack gap="4">
      <RadioGroup<Picked>
        id="harness-import-harness"
        label={t('code.imports.harnessImport.harness')}
        value={picked}
        onChange={setPicked}
        options={[
          {
            value: 'claude-code',
            label: t('code.imports.harnessImport.option', { name: t('code.claudeTransfer.label') }),
            description: t('code.claudeTransfer.chooseDescription'),
          },
          ...sources.map((entry) => ({
            value: entry.id,
            label:
              entry.availability.state === 'available'
                ? t('code.imports.harnessImport.option', { name: entry.name })
                : t('code.imports.harnessImport.optionUnavailable', { name: entry.name }),
            description:
              entry.availability.state === 'available'
                ? t('code.imports.harnessImport.optionDescription')
                : t('code.imports.form.harnessDetail', { detail: entry.availability.detail }),
            disabled: entry.availability.state !== 'available',
          })),
        ]}
      />
      {source === null ? (
        <Inline gap="2" justify="end" wrap>
          <Button variant="secondary" onClick={onCancel}>
            {t('code.imports.harnessImport.cancel')}
          </Button>
          <Button icon="arrowRight" onClick={onClaude}>
            {t('code.imports.harnessImport.claudeContinue')}
          </Button>
        </Inline>
      ) : (
        <SourceImport
          key={source.id}
          source={source}
          onStarted={onStarted}
          {...(onOpenChat === undefined ? {} : { onOpenChat })}
          onCancel={onCancel}
        />
      )}
    </Stack>
  );
}

/** A Codex or OpenCode project: which one, its name here, what comes with it, then one import. */
function SourceImport({
  source,
  onStarted,
  onOpenChat,
  onCancel,
}: {
  readonly source: HarnessImportSource;
  readonly onStarted: (job: CodeImportJob) => void;
  readonly onOpenChat?: (sessionId: Id) => void;
  readonly onCancel: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const importable = source.projects.filter((project) => project.importable);
  const [key, setKey] = useState(importable[0]?.key ?? '');
  const [name, setName] = useState(importable[0]?.name ?? '');
  const [analysis, setAnalysis] = useState(true);
  const [shown, setShown] = useState(false);
  const project = importable.find((entry) => entry.key === key) ?? null;
  // The chats ticked (every listed one to begin with); a project's own list is what it offers.
  const listed = project?.chatList ?? [];
  const [ticked, setTicked] = useState<readonly string[]>(() => (importable[0]?.chatList ?? []).map((chat) => chat.id));
  const pickedSome = listed.length > 0 && ticked.length < listed.length;
  const start = useMutation({
    mutationFn: (chosen: HarnessImportProject) =>
      api.createCodeImport({
        projects: [
          {
            name: name.trim(),
            scope: 'org',
            source: {
              kind: 'harness',
              harness: source.id,
              project: chosen.key,
              ...(pickedSome ? { chats: ticked } : {}),
            },
            ...(analysis ? {} : { analysis: false }),
          },
        ],
      }),
    onSuccess: onStarted,
  });
  const failure = start.error === null ? null : toApiErrorBody(start.error);
  // OpenCode's folderless chats: no folder to import, only chats, which come in as projectless ones.
  const loose = project?.folderless === true;
  const count = (kind: 'chats' | 'instructions' | 'config', n: number) =>
    t(`code.imports.harnessImport.${kind}.${pluralForm(n)}`, { count: formatCount(n) });
  return (
    <Stack gap="3">
      {importable.length === 0 ? (
        <Text size="sm" tone="muted">
          {t('code.imports.form.harnessNoProjects', { name: source.name })}
        </Text>
      ) : (
        <>
          <Select<string>
            id="harness-import-project"
            label={t('code.imports.form.harnessProject')}
            value={key}
            onChange={(next) => {
              const chosen = importable.find((entry) => entry.key === next);
              if (chosen === undefined) return;
              if (name.trim() === '' || name === project?.name) setName(chosen.name);
              setKey(next);
              setTicked((chosen.chatList ?? []).map((chat) => chat.id));
            }}
            options={importable.map((entry) => ({
              value: entry.key,
              label:
                entry.folderless === true
                  ? t('code.imports.harnessImport.folderless.option', {
                      name: entry.name,
                      chats: formatCount(entry.chats),
                    })
                  : t('code.imports.form.harnessProjectOption', {
                      name: entry.name,
                      chats: formatCount(entry.chats),
                      path: entry.path,
                    }),
            }))}
          />
          {project !== null && loose ? (
            <FolderlessImport
              key={project.key}
              source={source}
              project={project}
              {...(onOpenChat === undefined ? {} : { onOpenChat })}
              onCancel={onCancel}
            />
          ) : null}
          {loose ? null : (
            <>
              <TextField
                id="harness-import-name"
                label={t('code.imports.form.name')}
                value={name}
                onChange={setName}
                required
                autoComplete="off"
                {...(shown && name.trim() === '' ? { error: t('code.imports.form.nameRequired') } : {})}
              />
              {project === null ? null : (
                <Stack gap="1">
                  <Text size="sm" weight="semibold">
                    {t('code.imports.harnessImport.comes')}
                  </Text>
                  <Stack as="ul" gap="1">
                    <Box as="li">
                      <Text size="sm">{t('code.imports.harnessImport.files', { path: project.path })}</Text>
                    </Box>
                    <Box as="li">
                      <Text size="sm">{count('chats', project.chats)}</Text>
                    </Box>
                    <Box as="li">
                      <Text size="sm">{count('instructions', project.instructionFiles.length)}</Text>
                    </Box>
                    <Box as="li">
                      <Text size="sm">{count('config', project.configFiles.length)}</Text>
                    </Box>
                  </Stack>
                </Stack>
              )}
              {project === null || listed.length === 0 ? null : (
                <ChatPicker
                  key={project.key}
                  chats={listed}
                  total={project.chats}
                  value={ticked}
                  onChange={setTicked}
                  disabled={start.isPending}
                />
              )}
              <Checkbox
                id="harness-import-analysis"
                label={t('code.imports.form.analysis')}
                description={t('code.imports.form.analysisDescription')}
                checked={analysis}
                disabled={start.isPending}
                onChange={setAnalysis}
              />
            </>
          )}
        </>
      )}
      {source.storage === null ? null : (
        <Text size="sm" tone="muted">
          {t('code.imports.form.harnessStorage', { name: source.name, storage: source.storage })}
        </Text>
      )}
      {failure === null || start.isPending ? null : (
        <Callout tone="danger" icon="warning" title={t('code.imports.form.failed')}>
          <Text size="sm">{importFailureText(failure, t)}</Text>
        </Callout>
      )}
      {loose ? null : (
        <Inline gap="2" justify="end" wrap>
          <Button variant="secondary" onClick={onCancel}>
            {t('code.imports.harnessImport.cancel')}
          </Button>
          <Button
            disabled={project === null || (listed.length > 0 && ticked.length === 0)}
            loading={start.isPending}
            onClick={() => {
              setShown(true);
              if (project !== null && name.trim() !== '') start.mutate(project);
            }}
          >
            {t('code.imports.harnessImport.submit', { name: source.name })}
          </Button>
        </Inline>
      )}
    </Stack>
  );
}
