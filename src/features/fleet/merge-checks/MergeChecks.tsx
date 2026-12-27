/**
 * The fleet board's Merge checks panel (ledger A3.31; docs/architecture/build-tooling.md): per merge, the gate checks
 * it ran, each with the changed files and tests that made it due, and the ones it skipped, each with what it reads.
 * Four states over /v1/fleet/merge-checks; a server that does not record merge checks says so instead of an error.
 */
import { useCallback } from 'react';
import { Badge, Card, DescriptionList, Disclosure, Heading, Inline, Stack, StateView, Text } from '@cuckcode/ui';
import type { MergeCheck, MergeCheckRecord, MergeChecksData } from '../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { timeOf } from '../ops/words.ts';
import { useMergeChecks } from './use-merge-checks.ts';

const SHORT_SHA = 8;

export function MergeChecks() {
  const t = useCopy();
  const query = useMergeChecks();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const refused = query.status === 'error' ? toApiErrorBody(query.error) : null;
  if (refused?.code === 'not_found')
    return (
      <Card>
        <Stack gap="2">
          <Heading level={2} size="md">
            {t('mergeChecks.title')}
          </Heading>
          <Text size="sm" tone="subtle">
            {t('mergeChecks.unavailable')}
          </Text>
        </Stack>
      </Card>
    );
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <Card>
      <Stack gap="3">
        <Heading level={2} size="md">
          {t('mergeChecks.title')}
        </Heading>
        <Text size="sm" tone="subtle">
          {t('mergeChecks.intro')}
        </Text>
        <StateView
          state={state}
          label={t('mergeChecks.regionLabel')}
          isEmpty={(data: MergeChecksData) => data.merges.length === 0}
          empty={{
            icon: 'branch',
            title: t('mergeChecks.empty.title'),
            description: t('mergeChecks.empty.description'),
          }}
          errorTitle={t('mergeChecks.errorTitle')}
        >
          {(data) => (
            <Stack as="ul" gap="3">
              {data.merges.map((merge) => (
                <li key={merge.rev}>
                  <Merge merge={merge} />
                </li>
              ))}
            </Stack>
          )}
        </StateView>
      </Stack>
    </Card>
  );
}

function Merge({ merge }: { readonly merge: MergeCheckRecord }) {
  const t = useCopy();
  const ran = merge.checks.filter((check) => check.selected);
  const skipped = merge.checks.filter((check) => !check.selected);
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('mergeChecks.merge', { title: merge.title })}
      </Heading>
      <Inline gap="2" wrap>
        <Text size="sm" tone="subtle">
          {t('mergeChecks.meta', {
            rev: merge.rev.slice(0, SHORT_SHA),
            base: merge.base.slice(0, SHORT_SHA),
            files: merge.changedFiles,
            time: timeOf(merge.at),
          })}
        </Text>
        <Badge tone="accent">{t('mergeChecks.ran', { count: ran.length })}</Badge>
        <Badge tone="neutral">{t('mergeChecks.skipped', { count: skipped.length })}</Badge>
      </Inline>
      <Checks label={t('mergeChecks.ran', { count: ran.length })} checks={ran} />
      {skipped.length === 0 ? null : (
        <Disclosure showLabel={t('mergeChecks.showSkipped')} hideLabel={t('mergeChecks.hideSkipped')} lazy>
          <Checks label={t('mergeChecks.skipped', { count: skipped.length })} checks={skipped} />
        </Disclosure>
      )}
      {merge.waveOnly.length === 0 ? null : (
        <Text size="sm" tone="subtle">
          {t('mergeChecks.waveOnly', { checks: merge.waveOnly.join(', ') })}
        </Text>
      )}
      {merge.outsideGate.length === 0 ? null : (
        <Text size="sm" tone="subtle">
          {t('mergeChecks.outsideGate', { checks: merge.outsideGate.join(', ') })}
        </Text>
      )}
    </Stack>
  );
}

function Checks({ label, checks }: { readonly label: CopyText; readonly checks: readonly MergeCheck[] }) {
  const t = useCopy();
  return (
    <DescriptionList
      layout="properties"
      label={label}
      items={checks.map((check) => ({
        id: check.name,
        term: (
          <Inline gap="2" wrap>
            <Badge tone={check.selected ? 'accent' : 'neutral'}>
              {check.selected ? t('mergeChecks.run') : t('mergeChecks.skip')}
            </Badge>
            <Text size="sm">{check.name}</Text>
          </Inline>
        ),
        details: (
          <Stack gap="1">
            {check.reasons.map((reason) => (
              <Text key={reason} size="sm" tone={check.selected ? 'default' : 'subtle'}>
                {reason}
              </Text>
            ))}
            {check.scope === null ? null : (
              <Text size="sm" tone="subtle">
                {t('mergeChecks.scope', { scope: check.scope })}
              </Text>
            )}
          </Stack>
        ),
      }))}
    />
  );
}
