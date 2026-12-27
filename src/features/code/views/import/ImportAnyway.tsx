/**
 * "Import anyway for this project" (2026-11-30): shown on a project the safety scan refused for its licences
 * alone (`error.licences`). It says which licences and that only this project lets them through (its own licence
 * setting becomes Warn); the button asks the server (`importCodeProjectAnyway`), whose answer, the job running again,
 * replaces this one in the cache so its progress follows. A block for anything else names no licences: no offer.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Callout, Inline, Stack, Text } from '@cuckcode/ui';
import type { CodeImportItem, LicenceClass } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatList, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { importKey } from './import-queries.ts';

export function ImportAnyway({
  importId,
  item,
  licences,
}: {
  readonly importId: string;
  readonly item: CodeImportItem;
  readonly licences: readonly LicenceClass[];
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const start = useMutation({
    mutationFn: () => api.importCodeProjectAnyway(importId, item.id),
    onSuccess: (job) => {
      client.setQueryData(importKey(importId), job);
    },
  });
  const failure = start.error === null ? null : toApiErrorBody(start.error);
  return (
    <Stack gap="2">
      <Callout tone="warning" icon="warning" title={t('code.imports.job.anyway.title')}>
        <Text size="sm">
          {t('code.imports.job.anyway.body', {
            list: formatList(licences.map((licenceClass) => t(`code.settings.licenceClass.${licenceClass}`))),
            name: item.name,
          })}
        </Text>
      </Callout>
      <Inline gap="2">
        <Button
          variant="primary"
          loading={start.isPending}
          onClick={() => {
            start.mutate();
          }}
        >
          {t('code.imports.job.anyway.submit')}
        </Button>
      </Inline>
      {failure === null || start.isPending ? null : (
        <Callout tone="danger" icon="warning" title={t('code.imports.job.anyway.failed')}>
          <Text size="sm">{failure.message}</Text>
        </Callout>
      )}
    </Stack>
  );
}
