/**
 * What's new (capability `help.whatsNew`; its own lazy chunk): the release notes in a Dialog (ChangelogList), newest
 * first, unread ones marked. "Mark all as read" clears the dots at once; closing marks them read too (they were on
 * screen). Pictures from a remote changelog load through the media proxy; local ones are the site's own files.
 */
import { useMemo } from 'react';
import { WHATS_NEW } from '../../../config/help.ts';
import { useCopy } from '../../copy/index.ts';
import { compareVersions } from '../../lib/help-content.ts';
import { ChangelogList, Dialog, StateView, type ChangelogRelease } from '@cuckcode/ui';
import { useRemoteImages } from '../remote-images.ts';
import { toAsyncState, useShellLayout } from '../shell/index.ts';
import { useWhatsNew } from './use-whats-new.ts';

export interface WhatsNewDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const NO_URLS: readonly string[] = [];

export function WhatsNewDialog({ open, onClose }: WhatsNewDialogProps) {
  const t = useCopy();
  const { layout } = useShellLayout();
  const { releases, unread, query, markReadUpTo } = useWhatsNew({ load: true });
  const shown = useMemo(() => releases?.slice(0, WHATS_NEW.maxReleases), [releases]);
  const remoteUrls = useMemo(
    () => shown?.flatMap((release) => (release.image?.remote === true ? [release.image.src] : [])) ?? NO_URLS,
    [shown],
  );
  const pictures = useRemoteImages(remoteUrls);

  const markAllRead = () => {
    const newest = unread.toSorted(compareVersions).at(-1);
    if (newest !== undefined) markReadUpTo(newest);
  };

  const toEntry = (release: NonNullable<typeof shown>[number]): ChangelogRelease => {
    const image = release.image;
    const src = image === null ? undefined : image.remote ? pictures.get(image.src) : image.src;
    return {
      version: release.version,
      date: release.date,
      sections: release.sections,
      ...(image === null || src === undefined
        ? {}
        : {
            image: {
              src,
              alt: image.alt === '' ? t('help.whatsNew.picture', { version: release.version }) : image.alt,
            },
          }),
    };
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        markAllRead();
        onClose();
      }}
      title={t('help.whatsNew.title')}
      size={layout === 'compact' ? 'full' : 'md'}
    >
      <StateView
        state={toAsyncState({ status: query.status, data: shown, error: query.error }, () => void query.refetch())}
        label={t('help.whatsNew.label')}
        errorTitle={t('help.whatsNew.errorTitle')}
      >
        {(list) => (
          <ChangelogList
            label={t('help.whatsNew.label')}
            releases={list.map(toEntry)}
            unread={unread}
            onMarkAllRead={markAllRead}
          />
        )}
      </StateView>
    </Dialog>
  );
}
