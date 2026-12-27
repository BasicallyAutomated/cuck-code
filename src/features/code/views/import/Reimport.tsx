/**
 * "Import again" (A2d.8): an updated copy of a project already imported, from any source. Only what is new or
 * changed is copied and proposed; the started job replaces this one in the URL, so its progress and report follow.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Callout, Inline, Stack, Text } from '@cuckcode/ui';
import type { CodeImportItem, CodeImportJob } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { draftProblem, emptyDraft, toRequest, type ImportDraft, importFailureText } from './drafts.ts';
import { SourcePicker } from './SourcePicker.tsx';

export function Reimport({
  importId,
  item,
  onStarted,
}: {
  readonly importId: string;
  readonly item: CodeImportItem;
  readonly onStarted: (job: CodeImportJob) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const [draft, setDraft] = useState<ImportDraft>({
    ...emptyDraft(1),
    name: item.name,
    kind: item.sourceKind === 'hub' ? 'zip' : item.sourceKind,
  });
  const [shown, setShown] = useState(false);
  const start = useMutation({
    mutationFn: async () => {
      const [project] = await toRequest(api, [draft], () => undefined);
      if (project === undefined) throw new Error('No source was chosen.');
      return api.reimportCodeProject(importId, item.id, { source: project.source });
    },
    onSuccess: onStarted,
  });
  const problem = draftProblem(draft);
  const failure = start.error === null ? null : toApiErrorBody(start.error);
  return (
    <Stack gap="3">
      <Text size="sm" tone="muted">
        {t('code.imports.job.reimport.intro')}
      </Text>
      <SourcePicker
        draft={draft}
        id={`reimport-${item.id}`}
        offerHarness={item.sourceKind === 'harness'}
        onChange={(patch) => {
          setDraft((current) => ({ ...current, ...patch, name: item.name }));
        }}
        {...(shown && problem !== null ? { error: t(problem) } : {})}
      />
      <Inline gap="2">
        <Button
          variant="primary"
          loading={start.isPending}
          onClick={() => {
            setShown(true);
            if (problem === null) start.mutate();
          }}
        >
          {t('code.imports.job.reimport.submit')}
        </Button>
      </Inline>
      {failure === null || start.isPending ? null : (
        <Callout tone="danger" icon="warning" title={t('code.imports.job.reimport.failed')}>
          <Text size="sm">{importFailureText(failure, t)}</Text>
        </Callout>
      )}
    </Stack>
  );
}
