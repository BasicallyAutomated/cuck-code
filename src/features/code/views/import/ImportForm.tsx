/**
 * The import form (A2d.1): one project, or several (bulk), each with a name, the scope it belongs to and its source —
 * a zip, a folder (every file through the chunked uploads, `ApiClient.upload`, with its path), a git URL or a folder
 * on the server (server admins). Then the blocks step (A2d.3, ./BlocksStep.tsx): what the projects are kept from,
 * chosen before any AI runs and sent with each project. The files go up first, then one request starts the job; the
 * server checks every source and block again and says what it refuses. One column on a phone, the same fields on a
 * wide screen.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Callout, Card, Checkbox, Heading, Inline, RadioGroup, Stack, Text, TextField } from '@cuckcode/ui';
import type { CodeImportJob } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  draftProblem,
  emptyDraft,
  MAX_DRAFTS,
  toRequest,
  uploadCount,
  type DraftProblem,
  type ImportDraft,
  importFailureText,
} from './drafts.ts';
import { blocksOf, blocksReady, emptyBlocks, type BlocksDraft } from './blocks.ts';
import { BlocksStep } from './BlocksStep.tsx';
import { SourcePicker } from './SourcePicker.tsx';

export function ImportForm({ onStarted }: { readonly onStarted: (job: CodeImportJob) => void }) {
  const t = useCopy();
  const { api } = useServices();
  const [drafts, setDrafts] = useState<readonly ImportDraft[]>([emptyDraft(1)]);
  const [blocks, setBlocks] = useState<BlocksDraft>(emptyBlocks);
  // The AI analysis costs tokens: on by default (as before), off sends `analysis: false` and nothing calls a model.
  const [analysis, setAnalysis] = useState(true);
  const chosen = blocksOf(blocks);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(0);
  const update = (key: number, patch: Partial<ImportDraft>) => {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  };
  const start = useMutation({
    mutationFn: async () => {
      setDone(0);
      const projects = await toRequest(api, drafts, () => {
        setDone((count) => count + 1);
      });
      // Every project of the import keeps the same blocks as its own (none chosen: none sent), and the same choice of
      // the AI analysis (sent only when it is off).
      const sent = projects.map((project) => ({
        ...project,
        ...(chosen.blocks.length === 0 ? {} : { blocks: chosen.blocks }),
        ...(analysis ? {} : { analysis: false }),
      }));
      return api.createCodeImport({ projects: sent });
    },
    onSuccess: onStarted,
  });
  const failure = start.error === null ? null : toApiErrorBody(start.error);
  const problems = drafts.map(draftProblem);
  const total = uploadCount(drafts);
  return (
    <Stack gap="4">
      <Text tone="muted">{t('code.imports.form.intro')}</Text>
      <Stack as="ol" gap="3">
        {drafts.map((draft, index) => (
          <DraftCard
            key={draft.key}
            draft={draft}
            n={index + 1}
            problem={shown ? (problems[index] ?? null) : null}
            onChange={(patch) => {
              update(draft.key, patch);
            }}
            {...(drafts.length > 1
              ? {
                  onRemove: () => {
                    setDrafts((current) => current.filter((item) => item.key !== draft.key));
                  },
                }
              : {})}
          />
        ))}
      </Stack>
      <div>
        <Button
          variant="secondary"
          icon="plus"
          disabled={drafts.length >= MAX_DRAFTS || start.isPending}
          onClick={() => {
            setDrafts((current) => [...current, emptyDraft(Math.max(...current.map((item) => item.key)) + 1)]);
          }}
        >
          {t('code.imports.form.add')}
        </Button>
      </div>
      <BlocksStep
        draft={blocks}
        disabled={start.isPending}
        onChange={(patch) => {
          setBlocks((current) => ({ ...current, ...patch }));
        }}
      />
      <Checkbox
        id="import-analysis"
        label={t('code.imports.form.analysis')}
        description={t('code.imports.form.analysisDescription')}
        checked={analysis}
        disabled={start.isPending}
        onChange={setAnalysis}
      />
      <Inline gap="2" wrap>
        <Button
          variant="primary"
          disabled={start.isPending}
          onClick={() => {
            setShown(true);
            if (problems.every((problem) => problem === null) && blocksReady(chosen)) start.mutate();
          }}
        >
          {t('code.imports.form.submit')}
        </Button>
      </Inline>
      {failure === null || start.isPending ? null : (
        <Callout tone="danger" icon="warning" title={t('code.imports.form.failed')}>
          <Text size="sm">{importFailureText(failure, t)}</Text>
        </Callout>
      )}
      {start.isPending && total > 0 ? (
        <Text size="sm" tone="muted">
          {t('code.imports.form.uploading', { done: formatCount(done), total: formatCount(total) })}
        </Text>
      ) : null}
    </Stack>
  );
}

function DraftCard({
  draft,
  n,
  problem,
  onChange,
  onRemove,
}: {
  readonly draft: ImportDraft;
  readonly n: number;
  readonly problem: DraftProblem | null;
  readonly onChange: (patch: Partial<ImportDraft>) => void;
  readonly onRemove?: () => void;
}) {
  const t = useCopy();
  const id = (field: string) => `import-${String(draft.key)}-${field}`;
  const sourceError = problem !== null && problem !== 'code.imports.form.nameRequired' ? t(problem) : undefined;
  return (
    <Card as="li" label={t('code.imports.form.project', { n })}>
      <Stack gap="3">
        <Inline gap="2" align="center" justify="between" wrap>
          <Heading level={2} size="sm">
            {t('code.imports.form.project', { n })}
          </Heading>
          {onRemove === undefined ? null : (
            <Button variant="ghost" icon="close" onClick={onRemove}>
              {t('code.imports.form.remove', { n })}
            </Button>
          )}
        </Inline>
        <TextField
          id={id('name')}
          label={t('code.imports.form.name')}
          value={draft.name}
          onChange={(name) => {
            onChange({ name });
          }}
          required
          autoComplete="off"
          {...(problem === 'code.imports.form.nameRequired' ? { error: t(problem) } : {})}
        />
        <RadioGroup
          id={id('scope')}
          label={t('code.imports.form.scope')}
          orientation="horizontal"
          value={draft.scope}
          onChange={(scope) => {
            onChange({ scope });
          }}
          options={[
            { value: 'org', label: t('code.imports.form.scopeOrg') },
            { value: 'personal', label: t('code.imports.form.scopePersonal') },
          ]}
        />
        <SourcePicker
          draft={draft}
          id={id('source')}
          onChange={onChange}
          {...(sourceError === undefined ? {} : { error: sourceError })}
        />
      </Stack>
    </Card>
  );
}
