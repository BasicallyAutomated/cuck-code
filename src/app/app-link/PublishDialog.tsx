/**
 * P.9, the Publish to AutoHUB dialog: what the publish is doing now (building, packing, sending N of M pieces, the hub
 * publishing it) while it runs, and, when it fails, why: the engine's words (a build that needs `npm install` says
 * so, a build that failed shows the tail of its output, a site over 512 MiB and the hub's storage limit are named).
 * A build that needs `npm install` offers to try again with the network (this publish only). Builds up to 512 MiB travel a piece of at most 8 MiB at a time, counted here as they go. It closes only when the
 * publish has ended. When the hub asks which organization (the person is in several with Cuck Code on), it offers one
 * button per organization the hub listed, and publishes into the one pressed.
 */
import type { AppLinkPublishProgress, Id } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Banner, Button, Dialog, ProgressBar, Stack, Text } from '@cuckcode/ui';
import { useAppLinkPublishProgress } from './use-app-link.ts';

export interface PublishOutcome {
  readonly pending: boolean;
  readonly failed: boolean;
}

export function PublishDialog({
  open,
  projectId,
  projectName,
  outcome,
  onPublishWithNetwork,
  onPublishInto,
  onClose,
}: {
  readonly open: boolean;
  readonly projectId: Id;
  readonly projectName: string;
  readonly outcome: PublishOutcome;
  /** Publishes again with the network for this one publish (the install a build that needs it has to run). */
  readonly onPublishWithNetwork: () => void;
  /** Publishes again into the organization the person picked (the hub asked which one). */
  readonly onPublishInto: (businessId: string) => void;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const progress = useAppLinkPublishProgress(projectId, open && (outcome.pending || outcome.failed));
  const publish: AppLinkPublishProgress | null = progress.data?.publish ?? null;
  // The engine's own words for why it failed; the refusals a person can act on have catalog sentences: a build that
  // needs its dependencies installed, a site over the hub's 512 MiB, and the organization's storage limit at the hub
  // (named as such, so it is not taken for a broken build).
  const reason =
    publish?.state !== 'failed'
      ? null
      : publish.code === 'needs-install'
        ? t('appLink.jobs.publish.needsInstall')
        : publish.code === 'too-large'
          ? t('appLink.jobs.publish.tooLarge')
          : publish.code === 'network-refused'
            ? t('appLink.jobs.publish.networkRefused')
            : publish.code === 'business-storage-limit'
              ? t('appLink.jobs.publish.storageLimit')
              : publish.code === 'choose-organization'
                ? t('appLink.jobs.publish.chooseOrganization')
                : publish.code === 'not-a-member'
                  ? t('appLink.jobs.publish.notMember')
                  : publish.code === 'no-such-project'
                    ? t('appLink.jobs.publish.notShared')
                    : t('appLink.jobs.publish.failedReason', { reason: publish.message ?? '' });
  // A build that needs `npm install` can be tried again with the network, for this publish only.
  const canInstall = publish?.state === 'failed' && publish.code === 'needs-install' && !outcome.pending;
  // The hub asked which organization: one button per organization it listed.
  const choices =
    publish?.state === 'failed' && publish.code === 'choose-organization' && !outcome.pending
      ? (publish.organizations ?? [])
      : [];
  const phase = publish?.state === 'building' ? publish.phase : 'building';
  const sending = phase === 'sending' && publish !== null && publish.piecesTotal > 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !outcome.pending) onClose();
      }}
      title={t('appLink.jobs.publish.dialogTitle', { project: projectName })}
      description={t('appLink.jobs.publish.dialogDescription')}
      size="md"
    >
      <Stack gap="3">
        {!outcome.failed ? (
          <>
            <Text size="sm">{t(`appLink.jobs.publish.phase.${outcome.pending ? phase : 'done'}`)}</Text>
            <ProgressBar
              label={t('appLink.jobs.publish.progressLabel')}
              value={sending ? publish.piecesSent : null}
              max={sending ? publish.piecesTotal : 100}
              size="sm"
            />
            {sending ? (
              <Text size="sm">
                {t('appLink.jobs.publish.pieces', {
                  sent: String(publish.piecesSent),
                  total: String(publish.piecesTotal),
                })}
              </Text>
            ) : null}
          </>
        ) : (
          <Banner
            tone="danger"
            title={t('appLink.jobs.publish.failedTitle')}
            description={reason ?? t('appLink.jobs.publish.failed')}
          />
        )}
        {canInstall ? (
          <>
            <Text size="sm" tone="muted">
              {t('appLink.jobs.publish.withNetworkHint')}
            </Text>
            <Button variant="primary" onClick={onPublishWithNetwork}>
              {t('appLink.jobs.publish.withNetwork')}
            </Button>
          </>
        ) : null}
        {choices.map((organization) => (
          <Button
            key={organization.id}
            variant="primary"
            onClick={() => {
              onPublishInto(organization.id);
            }}
          >
            {t('appLink.jobs.publish.publishInto', { organization: organization.name })}
          </Button>
        ))}
        <Button variant="secondary" disabled={outcome.pending} onClick={onClose}>
          {t('appLink.jobs.publish.close')}
        </Button>
      </Stack>
    </Dialog>
  );
}
