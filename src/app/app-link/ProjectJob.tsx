/**
 * P.5, the app's own picker (Settings › Hub connection, under each project the hub can reach): which Launch Site job
 * a project belongs to, and linking or unlinking it from here. The hub's gates decide (its owner must be allowed to
 * edit the job; an archived job's link is frozen); this app keeps the job only once the hub agreed, and from then on
 * the project's AI spend and its activity rows name it (contract: src/api/contract/app-link.ts › AppLinkProjectJob).
 *
 *   ProjectJobRow    a row per project the hub can reach: its job (linked, not linked, withheld, frozen, or the hub
 *                    could not be asked) and its actions: Link to a job… / Change job… / Unlink job (asks first)
 *   JobPicker        a dialog: the jobs the hub's owner may link a project to, searched at the hub, each with its
 *                    organization; picking one links it (./JobPicker.tsx)
 *
 * Each dialog (the picker, Publish to AutoHUB, Stage in AutoHUB, Send a file) is its own chunk, loaded when it opens and
 * mounted only while open: the section's own load is the rows (config/budgets.ts).
 */
import { lazy, Suspense, useState } from 'react';
import type { AppLinkHubJob, AppLinkProjectJob, Id } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Button, Inline, ListRow, useConfirm, useToast } from '@cuckcode/ui';
import { useAppLinkJobActions, useAppLinkProjectJob, useAppLinkPublish } from './use-app-link.ts';

const JobPicker = lazy(() => import('./JobPicker.tsx').then((module) => ({ default: module.JobPicker })));
const PublishDialog = lazy(() => import('./PublishDialog.tsx').then((module) => ({ default: module.PublishDialog })));
const SendJobFile = lazy(() => import('./SendJobFile.tsx').then((module) => ({ default: module.SendJobFile })));
const StagePluginDialog = lazy(() =>
  import('./StagePluginDialog.tsx').then((module) => ({ default: module.StagePluginDialog })),
);

/** The job as the hub described it, when it did. */
const hubJob = (job: AppLinkProjectJob): AppLinkHubJob | null =>
  job.hub !== null && job.hub.linked && 'job' in job.hub ? job.hub.job : null;

const frozen = (job: AppLinkProjectJob): boolean =>
  job.hub !== null && job.hub.linked && 'frozen' in job.hub && job.hub.frozen;

/** What the row says about the project's job. */
function describe(job: AppLinkProjectJob | undefined, t: ReturnType<typeof useCopy>): string {
  if (job === undefined) return '…';
  const shown = hubJob(job);
  if (job.linked === null) return t('appLink.jobs.none');
  if (shown !== null) {
    const line = `${t('appLink.jobs.linkedTo', { code: shown.code, title: shown.title })} · ${t('appLink.jobs.business', { business: shown.businessName })}`;
    return frozen(job) ? `${line} · ${t('appLink.jobs.frozen')}` : line;
  }
  return job.hub !== null && job.hub.linked && 'withheld' in job.hub
    ? t('appLink.jobs.withheld')
    : t('appLink.jobs.unknown');
}

/** One reachable project's Launch Site job, as a row of the jobs list, with its actions. */
export function ProjectJobRow({ projectId, projectName }: { readonly projectId: Id; readonly projectName: string }) {
  const t = useCopy();
  const confirm = useConfirm();
  const job = useAppLinkProjectJob(projectId, true);
  const { link, unlink } = useAppLinkJobActions(projectId);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const toast = useToast();
  const publish = useAppLinkPublish(projectId);
  const [publishing, setPublishing] = useState(false);
  const [staging, setStaging] = useState(false);
  const data = job.data;
  const titleId = `app-link-project-job-${projectId}`;
  const askUnlink = async () => {
    const yes = await confirm({
      title: t('appLink.jobs.unlinkConfirm.title', { project: projectName }),
      description: t('appLink.jobs.unlinkConfirm.description'),
      confirmLabel: t('appLink.jobs.unlinkConfirm.confirm'),
      cancelLabel: t('appLink.jobs.unlinkConfirm.cancel'),
      tone: 'danger',
    });
    if (yes) unlink.mutate();
  };
  // `network`: this one publish may install the project's dependencies first (offered after a needs-install failure).
  // `businessId`: the organization the person picked when the hub asked which one (choose-organization).
  const startPublish = (network: boolean, businessId?: string) => {
    setPublishing(true);
    publish.mutate(
      {
        title: projectName,
        ...(network ? { network: true } : {}),
        ...(businessId === undefined ? {} : { businessId }),
      },
      {
        onSuccess: (published) => {
          setPublishing(false);
          toast.show({
            title: t('appLink.jobs.publish.done'),
            description: t('appLink.jobs.publish.doneDescription', {
              project: projectName,
              version: String(published.version),
            }),
            tone: 'success',
          });
        },
      },
    );
  };
  const publishButton = (
    <Button
      size="sm"
      variant="ghost"
      aria-describedby={titleId}
      loading={publish.isPending}
      onClick={() => {
        startPublish(false);
      }}
    >
      {t('appLink.jobs.publish.action')}
    </Button>
  );
  const actions =
    data === undefined ? (
      job.isError ? (
        <Button
          size="sm"
          variant="ghost"
          aria-describedby={titleId}
          onClick={() => {
            void job.refetch();
          }}
        >
          {t('appLink.jobs.retry')}
        </Button>
      ) : null
    ) : (
      <Inline gap="2" wrap>
        {publishButton}
        <Button
          size="sm"
          variant="ghost"
          aria-describedby={titleId}
          onClick={() => {
            setStaging(true);
          }}
        >
          {t('appLink.jobs.stage.action')}
        </Button>
        {data.linked === null || frozen(data) ? null : (
          <Button
            size="sm"
            variant="ghost"
            aria-describedby={titleId}
            onClick={() => {
              setSending(true);
            }}
          >
            {t('appLink.jobs.files.action')}
          </Button>
        )}
        {frozen(data) ? null : (
          <Button
            size="sm"
            variant="secondary"
            aria-describedby={titleId}
            onClick={() => {
              setPicking(true);
            }}
          >
            {data.linked === null ? t('appLink.jobs.pick') : t('appLink.jobs.change')}
          </Button>
        )}
        {data.linked === null || frozen(data) ? null : (
          <Button
            size="sm"
            variant="ghost"
            aria-describedby={titleId}
            loading={unlink.isPending}
            onClick={() => {
              void askUnlink();
            }}
          >
            {t('appLink.jobs.unlink')}
          </Button>
        )}
      </Inline>
    );
  return (
    <>
      <ListRow
        title={projectName}
        titleId={titleId}
        description={job.isError ? t('appLink.jobs.readFailed') : describe(data, t)}
        trailing={actions}
      />
      <Suspense fallback={null}>
        {publishing ? (
          <PublishDialog
            open
            projectId={projectId}
            projectName={projectName}
            outcome={{ pending: publish.isPending, failed: publish.isError }}
            onPublishWithNetwork={() => {
              startPublish(true);
            }}
            onPublishInto={(businessId) => {
              startPublish(false, businessId);
            }}
            onClose={() => {
              setPublishing(false);
              publish.reset();
            }}
          />
        ) : null}
        {staging ? (
          <StagePluginDialog
            open
            projectId={projectId}
            projectName={projectName}
            onClose={() => {
              setStaging(false);
            }}
          />
        ) : null}
        {sending ? (
          <SendJobFile
            projectId={projectId}
            projectName={projectName}
            {...(data === undefined ? {} : { dataFolder: data.projectFolder })}
            open
            onClose={() => {
              setSending(false);
            }}
          />
        ) : null}
        {picking ? (
          <JobPicker
            open
            projectName={projectName}
            current={data?.linked?.launchSiteJobId ?? null}
            busy={link.isPending}
            onClose={() => {
              setPicking(false);
            }}
            onPick={(picked) => {
              link.mutate(
                { launchSiteJobId: picked.id, businessId: picked.businessId },
                {
                  onSuccess: () => {
                    setPicking(false);
                  },
                },
              );
            }}
          />
        ) : null}
      </Suspense>
    </>
  );
}
