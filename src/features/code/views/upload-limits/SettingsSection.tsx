/**
 * Settings › Projects & data › Uploads and imports (2026-12-10: a limit is changed here, never in a file). A server admin's: the largest file to upload, the storage per
 * organisation, the largest project to import, the most files in one and how long one may run. Each shows the server's
 * default; "No limit" is 0. Saved, they apply to the next upload or import at once (server/features/storage/upload-limits.ts).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { SetUploadLimitsRequest, UploadLimits, UploadLimitValues } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Checkbox, Inline, NumberField, Stack, StateView, Text, useToast } from '@cuckcode/ui';
import { amountOf, draftOf, requestOf, type LimitDraft, type LimitKey } from './limits-draft.ts';
import { UPLOAD_LIMITS_QUERY_KEY } from './use-upload-limit.ts';

const QUERY_KEY = UPLOAD_LIMITS_QUERY_KEY;

/** Each limit's copy keys, in the order shown. */
const ROWS = [
  { key: 'uploadMaxBytes', label: 'uploadMax' },
  { key: 'storageQuotaBytes', label: 'storageQuota' },
  { key: 'importMaxBytes', label: 'importMax' },
  { key: 'importMaxFiles', label: 'importFiles' },
  { key: 'importDeadlineSeconds', label: 'importHours' },
] as const satisfies readonly { readonly key: LimitKey; readonly label: string }[];

export function Component() {
  const t = useCopy();
  const { api } = useServices();
  const limits = useQuery({ queryKey: QUERY_KEY, queryFn: ({ signal }) => api.getUploadLimits({ signal }) });
  const { refetch } = limits;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="3">
      <Text tone="muted">{t('code.uploadLimits.description')}</Text>
      <StateView<UploadLimits>
        state={toAsyncState({ status: limits.status, data: limits.data, error: limits.error }, retry)}
        label={t('code.uploadLimits.region')}
        errorTitle={t('code.uploadLimits.loadFailed')}
      >
        {(loaded) => <LimitsForm loaded={loaded} />}
      </StateView>
    </Stack>
  );
}

function LimitsForm({ loaded }: { readonly loaded: UploadLimits }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Readonly<Record<LimitKey, LimitDraft>>>(() => draftOf(loaded.effective));
  const [pending, setPending] = useState(false);
  const readOnly = !loaded.canEdit;

  const save = (request: SetUploadLimitsRequest) => {
    setPending(true);
    api
      .setUploadLimits(request)
      .then((next) => {
        queryClient.setQueryData(QUERY_KEY, next);
        setDraft(draftOf(next.effective));
        toast.show({ title: t('code.uploadLimits.saved'), tone: 'success' });
      })
      .catch((error: unknown) => {
        toast.show({
          title: t('code.uploadLimits.failed'),
          description: t(`errors.code.${toApiErrorBody(error).code}`),
          tone: 'danger',
        });
      })
      .finally(() => {
        setPending(false);
      });
  };

  const defaultText = (key: LimitKey, value: number) => {
    if (key === 'importDeadlineSeconds') return t('code.uploadLimits.hoursValue', { value: amountOf(key, value) });
    if (value === 0) return t('code.uploadLimits.unlimited');
    if (key.endsWith('Bytes')) return t('code.uploadLimits.gbValue', { value: amountOf(key, value) });
    return t('code.uploadLimits.filesValue', { value: formatCount(value) });
  };

  return (
    <Stack gap="4">
      {ROWS.map((row) => {
        const value = draft[row.key];
        const label = t(`code.uploadLimits.${row.label}`);
        const unlimitable = row.key !== 'importDeadlineSeconds';
        const sized = row.key.endsWith('Bytes');
        return (
          <Stack key={row.key} gap="1">
            <Inline gap="3" align="end" wrap>
              <NumberField
                id={`upload-limits-${row.key}`}
                label={sized ? t('code.uploadLimits.gigabytes', { label }) : label}
                description={t('code.uploadLimits.serverDefault', {
                  value: defaultText(row.key, loaded.defaults[row.key]),
                })}
                value={value.noLimit ? null : value.amount}
                min={sized ? 0.1 : 1}
                step={sized ? 1 : row.key === 'importMaxFiles' ? 1000 : 1}
                disabled={readOnly || value.noLimit}
                onChange={(amount) => {
                  setDraft({ ...draft, [row.key]: { ...value, amount } });
                }}
              />
              {unlimitable ? (
                <Checkbox
                  id={`upload-limits-${row.key}-none`}
                  label={t('code.uploadLimits.noLimit')}
                  checked={value.noLimit}
                  disabled={readOnly}
                  onChange={(noLimit) => {
                    setDraft({ ...draft, [row.key]: { ...value, noLimit } });
                  }}
                />
              ) : null}
            </Inline>
            <Text size="sm" tone="muted">
              {t(`code.uploadLimits.${row.label}Description`)}
            </Text>
          </Stack>
        );
      })}
      {readOnly ? null : (
        <Inline gap="2" wrap>
          <Button
            variant="primary"
            disabled={pending || requestOf(draft) === null}
            onClick={() => {
              const request = requestOf(draft);
              if (request !== null) save(request);
            }}
          >
            {t('code.uploadLimits.save')}
          </Button>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => {
              save(resetAll(loaded.effective));
            }}
          >
            {t('code.uploadLimits.reset')}
          </Button>
        </Inline>
      )}
    </Stack>
  );
}

/** Every limit back to the server's default. */
const resetAll = (values: UploadLimitValues): SetUploadLimitsRequest =>
  Object.fromEntries(Object.keys(values).map((key) => [key, null]));
