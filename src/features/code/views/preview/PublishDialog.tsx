/**
 * Publishing a build (A2c.3): the folder is checked first ("works as a page / needs a service", A0.6) and Publish is
 * offered only when it passes. For a page already published: its versions, each one made live in a click (rollback
 * and forward), and a comparison of any two.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { BuildCheck, PublishedPage } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm, toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  Dialog,
  Divider,
  Heading,
  Inline,
  ListRow,
  Select,
  Skeleton,
  Stack,
  StateView,
  Text,
  TextField,
  formatBytes,
  useToast,
} from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { useFailure, usePreviewsKey, useRefreshPreviews } from './use-previews.ts';

export function PublishDialog(props: { readonly page: PublishedPage | null; readonly onClose: () => void }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { project } = useWorkspace();
  const refresh = useRefreshPreviews();
  const failure = useFailure();
  const { page } = props;
  const [dir, setDir] = useState('dist');
  const [name, setName] = useState(page?.name ?? project.name);
  const [note, setNote] = useState('');
  const [check, setCheck] = useState<BuildCheck | null>(null);
  const checking = useMutation({
    mutationFn: () => api.checkBuild(project.id, { dir }),
    onSuccess: setCheck,
    onError: failure,
  });
  const publish = useMutation({
    mutationFn: () =>
      api.publishBuild(project.id, { pageId: page?.id ?? null, dir, name, note: note === '' ? null : note }),
    onSuccess: (published) => {
      toast.show({
        tone: 'success',
        title: t('code.previews.publish.published', { version: published.currentVersion ?? 0 }),
      });
      refresh();
      props.onClose();
    },
    onError: failure,
  });
  const checked = check !== null && check.dir === dir;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={
        page === null ? t('code.previews.publish.title') : t('code.previews.publish.titleVersion', { name: page.name })
      }
      description={t('code.previews.publish.description')}
      size="lg"
      footer={
        <Inline gap="2" wrap>
          <Button
            variant="secondary"
            loading={checking.isPending}
            onClick={() => {
              checking.mutate();
            }}
          >
            {t('code.previews.publish.check')}
          </Button>
          <Button
            variant="primary"
            icon="upload"
            loading={publish.isPending}
            disabled={!checked || check.verdict !== 'page'}
            onClick={() => {
              publish.mutate();
            }}
          >
            {t('code.previews.publish.publish')}
          </Button>
        </Inline>
      }
    >
      <Stack gap="3">
        <TextField
          label={t('code.previews.publish.folder')}
          description={t('code.previews.publish.folderHint')}
          value={dir}
          onChange={setDir}
          required
        />
        {page === null ? (
          <TextField label={t('code.previews.publish.name')} value={name} onChange={setName} required />
        ) : null}
        <TextField label={t('code.previews.publish.note')} value={note} onChange={setNote} />
        {checked ? <CheckResult check={check} /> : null}
        {page !== null && page.versions.length > 0 ? <Versions page={page} /> : null}
      </Stack>
    </Dialog>
  );
}

function CheckResult(props: { readonly check: BuildCheck }) {
  const t = useCopy();
  const { check } = props;
  const works = check.verdict === 'page';
  return (
    <Callout
      tone={works ? 'success' : 'danger'}
      icon={works ? 'check' : 'warning'}
      title={works ? t('code.previews.publish.works') : t('code.previews.publish.needsService')}
    >
      <Stack gap="2">
        <Text tone="muted">
          {t(`code.previews.publish.size.${pluralForm(check.files)}`, {
            count: formatCount(check.files),
            size: formatBytes(check.bytes),
          })}
        </Text>
        {check.findings.length > 0 ? (
          <Stack gap="1" role="list" aria-label={t('code.previews.publish.findings')}>
            {check.findings.map((finding) => (
              <ListRow
                key={`${finding.code}:${finding.file}`}
                title={t(`code.previews.finding.${finding.code}`)}
                {...(finding.file === ''
                  ? {}
                  : {
                      description:
                        finding.line === null
                          ? finding.file
                          : t('code.previews.finding.at', { file: finding.file, line: finding.line }),
                    })}
                badges={
                  <Badge
                    tone={
                      finding.severity === 'blocks' ? 'danger' : finding.severity === 'warns' ? 'warning' : 'neutral'
                    }
                  >
                    {t(`code.previews.severity.${finding.severity}`)}
                  </Badge>
                }
              />
            ))}
          </Stack>
        ) : null}
      </Stack>
    </Callout>
  );
}

function Versions(props: { readonly page: PublishedPage }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const refresh = useRefreshPreviews();
  const failure = useFailure();
  const { page } = props;
  const newest = page.versions[0]?.version ?? 1;
  const [from, setFrom] = useState(String(page.versions[1]?.version ?? newest));
  const [to, setTo] = useState(String(newest));
  const [compareOn, setCompareOn] = useState(false);
  const makeLive = useMutation({
    mutationFn: (version: number) => api.setBuildVersion(page.id, { version }),
    onSuccess: (updated) => {
      toast.show({
        tone: 'success',
        title: t('code.previews.publish.madeLive', { version: updated.currentVersion ?? 0 }),
      });
      refresh();
    },
    onError: failure,
  });
  const options = page.versions.map((version) => ({
    value: String(version.version),
    label: t('code.previews.publish.version', { version: version.version }),
  }));
  return (
    <Stack gap="2">
      <Divider />
      <Heading level={3}>{t('code.previews.publish.versions')}</Heading>
      <Stack gap="1" role="list">
        {page.versions.map((version) => (
          <ListRow
            key={version.version}
            title={t('code.previews.publish.version', { version: version.version })}
            {...(version.note === null ? {} : { description: version.note })}
            meta={[
              { id: 'at', label: t('code.previews.publish.publishedAt'), time: version.createdAt },
              {
                id: 'files',
                label: t(`code.previews.publish.size.${pluralForm(version.files)}`, {
                  count: formatCount(version.files),
                  size: formatBytes(version.bytes),
                }),
              },
            ]}
            trailing={
              version.version === page.currentVersion ? (
                <Badge tone="success">{t('code.previews.publish.live')}</Badge>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={makeLive.isPending && makeLive.variables === version.version}
                  onClick={() => {
                    makeLive.mutate(version.version);
                  }}
                >
                  {t('code.previews.publish.makeLive')}
                </Button>
              )
            }
          />
        ))}
      </Stack>
      {page.versions.length > 1 ? (
        <Inline gap="2" align="end" wrap>
          <Select label={t('code.previews.publish.compareFrom')} value={from} options={options} onChange={setFrom} />
          <Select label={t('code.previews.publish.compareTo')} value={to} options={options} onChange={setTo} />
          <Button
            variant="secondary"
            icon="compare"
            onClick={() => {
              setCompareOn(true);
            }}
          >
            {t('code.previews.publish.compare')}
          </Button>
        </Inline>
      ) : null}
      {compareOn ? <Comparison pageId={page.id} from={Number(from)} to={Number(to)} /> : null}
    </Stack>
  );
}

function Comparison(props: { readonly pageId: string; readonly from: number; readonly to: number }) {
  const t = useCopy();
  const { api } = useServices();
  const key = usePreviewsKey();
  const query = useQuery({
    queryKey: [...key, 'compare', props.pageId, props.from, props.to],
    queryFn: ({ signal }) => api.compareBuilds(props.pageId, { from: props.from, to: props.to }, { signal }),
  });
  return (
    <StateView
      state={toAsyncState(query, () => void query.refetch())}
      label={t('code.previews.publish.comparison')}
      isEmpty={(data) => data.added.length + data.removed.length + data.changed.length === 0}
      empty={{ icon: 'compare', title: t('code.previews.publish.same') }}
      loading={<Skeleton lines={2} />}
    >
      {(data) => (
        <Stack gap="1" aria-label={t('code.previews.publish.comparison')}>
          <Text>
            {t(`code.previews.publish.added.${pluralForm(data.added.length)}`, {
              count: formatCount(data.added.length),
            })}
          </Text>
          <Text>
            {t(`code.previews.publish.removed.${pluralForm(data.removed.length)}`, {
              count: formatCount(data.removed.length),
            })}
          </Text>
          <Text>
            {t(`code.previews.publish.changed.${pluralForm(data.changed.length)}`, {
              count: formatCount(data.changed.length),
            })}
          </Text>
          {[...data.added, ...data.changed].slice(0, 20).map((file) => (
            <Text key={file} mono size="sm" tone="muted">
              {file}
            </Text>
          ))}
        </Stack>
      )}
    </StateView>
  );
}
