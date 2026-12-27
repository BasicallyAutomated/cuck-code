/**
 * /code?import=claude: "Transfer from Claude Code" (src/api/contract/claude-transfer.ts). The terminal way first (the
 * CLI's `transfer` exports Claude Code's state and applies it in one go), then the bundle upload: choose the project,
 * the bundle a `transfer export` wrote, what of it goes (the pick step, D11: every item by part, all checked; an
 * unchecked one is taken out of the bundle before it is sent, ./bundle-pick.ts), and the two options; the answer is
 * the transfer's "From Claude Code" summary.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Callout, Checkbox, CodeBlock, FileDropzone, Heading, Inline, Select, Stack, Text } from '@cuckcode/ui';
import { CLAUDE_TRANSFER_PARTS, type ClaudeTransfer } from '../../../../api/contract/index.ts';
import { ApiFailure } from '../../../../api/errors.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { projectsQuery } from '../../queries.ts';
import { readBundle, withoutItems, type ReadBundle } from './bundle-pick.ts';
import { TransferPick } from './TransferPick.tsx';
import { EXPORT_COMMAND, TRANSFER_COMMAND } from './transfer-commands.ts';
import { claudeTransfersKey } from './transfer-queries.ts';
import { TransferSummary } from './TransferSummary.tsx';

async function uploaded(api: ApiClient, file: File): Promise<string> {
  const outcome = await api.upload(file, { name: file.name }).done;
  if (outcome.kind === 'completed') return outcome.attachment.id;
  if (outcome.kind === 'error') throw new ApiFailure(outcome.error);
  throw new Error('The upload was cancelled.');
}

export function TransferForm({ onOpenProject }: { readonly onOpenProject: (projectId: string) => void }) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const projects = useQuery(projectsQuery(api));
  const [projectId, setProjectId] = useState('');
  const [bundle, setBundle] = useState<File | null>(null);
  const [read, setRead] = useState<
    { readonly state: 'idle' | 'reading' | 'failed' } | { readonly state: 'ready'; readonly bundle: ReadBundle }
  >({ state: 'idle' });
  const [picked, setPicked] = useState<readonly string[]>([]);
  const choose = (file: File | null) => {
    setBundle(file);
    setRead({ state: file === null ? 'idle' : 'reading' });
    if (file === null) return;
    void file
      .arrayBuffer()
      .then((bytes) => readBundle(new Uint8Array(bytes)))
      .then(
        (opened) => {
          setRead({ state: 'ready', bundle: opened });
          setPicked(opened.items.map((item) => item.key));
        },
        () => {
          setRead({ state: 'failed' });
        },
      );
  };
  const [userInstructions, setUserInstructions] = useState(false);
  const [indexKnowledge, setIndexKnowledge] = useState(true);
  const [shown, setShown] = useState(false);
  const options = (projects.data?.data ?? []).map((project) => ({
    value: project.id,
    label: t('code.claudeTransfer.projectOption', { name: project.name }),
  }));
  const chosen = projectId === '' ? (options[0]?.value ?? '') : projectId;
  const apply = useMutation({
    mutationFn: async (): Promise<ClaudeTransfer> => {
      if (bundle === null) throw new Error('no bundle');
      // The pick step: what was unchecked leaves the bundle before anything is sent.
      const dropped = read.state === 'ready' ? read.bundle.items.filter((item) => !picked.includes(item.key)) : [];
      const sent =
        read.state === 'ready' && dropped.length > 0
          ? new File([(await withoutItems(read.bundle, dropped)).slice()], bundle.name, { type: 'application/zip' })
          : bundle;
      const uploadId = await uploaded(api, sent);
      return api.importClaudeTransfer(chosen, {
        uploadId,
        indexKnowledge,
        ...(userInstructions ? { parts: CLAUDE_TRANSFER_PARTS } : {}),
      });
    },
    onSuccess: (transfer) => {
      void client.invalidateQueries({ queryKey: claudeTransfersKey(transfer.projectId) });
    },
  });
  const failure = apply.error === null ? null : toApiErrorBody(apply.error);
  return (
    <Stack gap="4">
      <Text tone="muted">{t('code.claudeTransfer.intro')}</Text>
      <Stack gap="2">
        <Heading level={2} size="md">
          {t('code.claudeTransfer.cliTitle')}
        </Heading>
        <Text size="sm">{t('code.claudeTransfer.cliBody')}</Text>
        <CodeBlock language="sh" code={TRANSFER_COMMAND}>
          {TRANSFER_COMMAND}
        </CodeBlock>
        <Text size="sm">{t('code.claudeTransfer.cliExport')}</Text>
        <CodeBlock language="sh" code={EXPORT_COMMAND}>
          {EXPORT_COMMAND}
        </CodeBlock>
      </Stack>
      {options.length === 0 && projects.status === 'success' ? (
        <Callout tone="neutral" icon="info">
          <Text size="sm">{t('code.claudeTransfer.noProjects')}</Text>
        </Callout>
      ) : (
        <Stack gap="3">
          <Select
            id="claude-transfer-project"
            label={t('code.claudeTransfer.project')}
            value={chosen}
            options={options}
            onChange={setProjectId}
            {...(shown && chosen === '' ? { error: t('code.claudeTransfer.projectRequired') } : {})}
          />
          <Stack gap="1">
            <FileDropzone
              id="claude-transfer-bundle"
              label={t('code.claudeTransfer.bundle')}
              accept={['.zip', 'application/zip']}
              multiple={false}
              onFiles={(files) => {
                choose(files[0] ?? null);
              }}
              {...(shown && bundle === null ? { error: t('code.claudeTransfer.bundleRequired') } : {})}
            />
            {bundle === null ? null : <Text size="sm">{bundle.name}</Text>}
          </Stack>
          {read.state === 'idle' ? null : (
            <TransferPick
              state={read.state}
              items={read.state === 'ready' ? read.bundle.items : []}
              picked={picked}
              onChange={setPicked}
            />
          )}
          <Checkbox
            id="claude-transfer-user"
            label={t('code.claudeTransfer.userInstructions')}
            description={t('code.claudeTransfer.userInstructionsDescription')}
            checked={userInstructions}
            onChange={setUserInstructions}
          />
          <Checkbox
            id="claude-transfer-knowledge"
            label={t('code.claudeTransfer.indexKnowledge')}
            description={t('code.claudeTransfer.indexKnowledgeDescription')}
            checked={indexKnowledge}
            onChange={setIndexKnowledge}
          />
          <Inline gap="2" wrap>
            <Button
              variant="primary"
              icon="transfer"
              disabled={apply.isPending || read.state === 'reading' || read.state === 'failed'}
              onClick={() => {
                setShown(true);
                if (chosen !== '' && bundle !== null) apply.mutate();
              }}
            >
              {t('code.claudeTransfer.submit')}
            </Button>
          </Inline>
          {apply.isPending ? (
            <Text size="sm" tone="muted">
              {t('code.claudeTransfer.uploading')}
            </Text>
          ) : null}
          {failure === null || apply.isPending ? null : (
            <Callout tone="danger" icon="warning" title={t('code.claudeTransfer.failed')}>
              <Text size="sm">{failure.message}</Text>
            </Callout>
          )}
        </Stack>
      )}
      {apply.data === undefined ? null : (
        <Callout tone="success" icon="check" title={t('code.claudeTransfer.done')}>
          <Stack gap="3">
            <TransferSummary transfer={apply.data} />
            <Inline gap="2">
              <Button
                variant="secondary"
                icon="arrowRight"
                onClick={() => {
                  onOpenProject(apply.data.projectId);
                }}
              >
                {t('code.claudeTransfer.openProject')}
              </Button>
            </Inline>
          </Stack>
        </Callout>
      )}
    </Stack>
  );
}
