/**
 * The Previews panel (A2c.1, A2c.3–A2c.5): the project's live preview (its port, start command and state; Open wakes
 * it), its published pages (the live version, versions, game server), and the dialogs that set them up, publish,
 * roll back, compare and share. Everything is read through one query (./use-previews.ts) in its four states.
 */
import { useState } from 'react';
import type { LivePreview, PublishedPage } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm, toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Button,
  EmptyState,
  Heading,
  Inline,
  ListRow,
  ScrollArea,
  Skeleton,
  Stack,
  StateView,
  Text,
} from '@cuckcode/ui';
import { previewEntry, useWorkspace } from '../../state/workspace.ts';
import { LiveDialog } from './LiveDialog.tsx';
import { PublishDialog } from './PublishDialog.tsx';
import { PreviewShareDialog } from './ShareDialog.tsx';
import { useControlLive, useOpenPreview, usePreviews } from './use-previews.ts';

type Open =
  | { readonly kind: 'live' }
  | { readonly kind: 'publish'; readonly page: PublishedPage | null }
  | { readonly kind: 'share-live'; readonly live: LivePreview }
  | { readonly kind: 'share-page'; readonly page: PublishedPage }
  | null;

export function PreviewsPanel() {
  const t = useCopy();
  const { editor } = useWorkspace();
  const previews = usePreviews();
  const [open, setOpen] = useState<Open>(null);
  const close = () => {
    setOpen(null);
  };
  const state = toAsyncState(previews, () => void previews.refetch());
  return (
    <ScrollArea label={t('code.previews.region')}>
      <StateView
        state={state}
        label={t('code.previews.region')}
        errorTitle={t('code.previews.errorTitle')}
        isEmpty={(data) => data.live === null && data.pages.length === 0}
        empty={{
          icon: 'play',
          title: t('code.previews.pages.none'),
          description: t('code.previews.live.noneDescription'),
          action: (
            <Inline gap="2" wrap>
              {/* The project's own files need no setting up: the quickest way to see a change, offered here too. */}
              <Button
                variant="primary"
                icon="viewing"
                onClick={() => {
                  editor.open(previewEntry('index.html'));
                }}
              >
                {t('code.livePreview.openInEditor')}
              </Button>
              <Button
                variant="secondary"
                icon="play"
                onClick={() => {
                  setOpen({ kind: 'live' });
                }}
              >
                {t('code.previews.live.setUp')}
              </Button>
              <Button
                variant="secondary"
                icon="upload"
                onClick={() => {
                  setOpen({ kind: 'publish', page: null });
                }}
              >
                {t('code.previews.pages.publish')}
              </Button>
            </Inline>
          ),
        }}
        loading={<Skeleton lines={4} />}
      >
        {(data) => (
          <Stack gap="4" padding="3">
            <InEditorSection />
            <LiveSection
              live={data.live}
              onSetUp={() => {
                setOpen({ kind: 'live' });
              }}
              onShare={(live) => {
                setOpen({ kind: 'share-live', live });
              }}
            />
            <PagesSection
              pages={data.pages}
              onPublish={(page) => {
                setOpen({ kind: 'publish', page });
              }}
              onShare={(page) => {
                setOpen({ kind: 'share-page', page });
              }}
            />
          </Stack>
        )}
      </StateView>
      {open?.kind === 'live' ? <LiveDialog live={previews.data?.live ?? null} onClose={close} /> : null}
      {open?.kind === 'publish' ? (
        <PublishDialog
          // The page as the panel last read it: a version made live in the dialog shows there at once.
          page={
            open.page === null ? null : (previews.data?.pages.find((page) => page.id === open.page?.id) ?? open.page)
          }
          onClose={close}
        />
      ) : null}
      {open?.kind === 'share-live' ? (
        <PreviewShareDialog
          target={{ kind: 'live', projectId: open.live.projectId }}
          share={open.live.share}
          onClose={close}
        />
      ) : null}
      {open?.kind === 'share-page' ? (
        <PreviewShareDialog target={{ kind: 'page', pageId: open.page.id }} share={open.page.share} onClose={close} />
      ) : null}
    </ScrollArea>
  );
}

/** The project's own files, live in an editor tab (no build, no server): the quickest way to see a change. */
function InEditorSection() {
  const t = useCopy();
  const { editor } = useWorkspace();
  return (
    <Stack gap="2" as="section" aria-label={t('code.livePreview.sectionTitle')}>
      <Heading level={3}>{t('code.livePreview.sectionTitle')}</Heading>
      <Text size="sm" tone="subtle">
        {t('code.livePreview.sectionDescription')}
      </Text>
      <Inline gap="2" wrap>
        <Button
          variant="primary"
          icon="viewing"
          onClick={() => {
            editor.open(previewEntry('index.html'));
          }}
        >
          {t('code.livePreview.openInEditor')}
        </Button>
      </Inline>
    </Stack>
  );
}

function LiveSection(props: {
  readonly live: LivePreview | null;
  readonly onSetUp: () => void;
  readonly onShare: (live: LivePreview) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const opener = useOpenPreview((signal) =>
    api.openLivePreview(project.id, signal === undefined ? undefined : { signal }),
  );
  const stopper = useControlLive('stop');
  const restarter = useControlLive('restart');
  const { live } = props;
  return (
    <Stack gap="2" as="section" aria-label={t('code.previews.live.title')}>
      <Heading level={3}>{t('code.previews.live.title')}</Heading>
      {live === null ? (
        <EmptyState
          icon="play"
          title={t('code.previews.live.none')}
          description={t('code.previews.live.noneDescription')}
          action={
            <Button variant="secondary" onClick={props.onSetUp}>
              {t('code.previews.live.setUp')}
            </Button>
          }
        />
      ) : (
        <ListRow
          as="div"
          title={t('code.previews.live.port', { port: live.port })}
          description={live.command === null ? t('code.previews.live.manual') : live.command.join(' ')}
          status={{
            tone: live.state === 'running' ? 'success' : live.state === 'starting' ? 'accent' : 'neutral',
            label:
              live.state === 'running'
                ? t('code.previews.live.running')
                : live.state === 'starting'
                  ? t('code.previews.live.starting')
                  : t('code.previews.live.stopped'),
          }}
          meta={[{ id: 'share', label: t(`code.previews.share.${live.share.mode}`), icon: 'share' }]}
          trailing={
            <Inline gap="2" wrap>
              <Button
                variant="primary"
                icon="externalLink"
                loading={opener.isPending}
                onClick={() => {
                  opener.mutate();
                }}
              >
                {t('code.previews.live.open')}
              </Button>
              {live.state === 'stopped' ? null : (
                <Button
                  variant="secondary"
                  icon="stop"
                  loading={stopper.isPending}
                  disabled={restarter.isPending}
                  onClick={() => {
                    stopper.mutate();
                  }}
                >
                  {t('code.previews.live.stop')}
                </Button>
              )}
              {live.state === 'running' ? (
                <Button
                  variant="secondary"
                  icon="regenerate"
                  loading={restarter.isPending}
                  disabled={stopper.isPending}
                  onClick={() => {
                    restarter.mutate();
                  }}
                >
                  {t('code.previews.live.restart')}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                icon="share"
                onClick={() => {
                  props.onShare(live);
                }}
              >
                {t('code.previews.share.action')}
              </Button>
              <Button variant="ghost" onClick={props.onSetUp}>
                {t('code.previews.live.edit')}
              </Button>
            </Inline>
          }
        />
      )}
    </Stack>
  );
}

function PagesSection(props: {
  readonly pages: readonly PublishedPage[];
  readonly onPublish: (page: PublishedPage | null) => void;
  readonly onShare: (page: PublishedPage) => void;
}) {
  const t = useCopy();
  return (
    <Stack gap="2" as="section" aria-label={t('code.previews.pages.title')}>
      <Inline gap="2" justify="between" align="center" wrap>
        <Heading level={3}>{t('code.previews.pages.title')}</Heading>
        <Button
          variant="secondary"
          icon="upload"
          onClick={() => {
            props.onPublish(null);
          }}
        >
          {t('code.previews.pages.publish')}
        </Button>
      </Inline>
      {props.pages.length === 0 ? (
        <Text tone="muted">{t('code.previews.pages.noneDescription')}</Text>
      ) : (
        <Stack gap="2" role="list">
          {props.pages.map((page) => (
            <PageRow key={page.id} page={page} onPublish={props.onPublish} onShare={props.onShare} />
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function PageRow(props: {
  readonly page: PublishedPage;
  readonly onPublish: (page: PublishedPage) => void;
  readonly onShare: (page: PublishedPage) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const { page } = props;
  const opener = useOpenPreview((signal) => api.openBuild(page.id, signal === undefined ? undefined : { signal }));
  const game = page.multiplayerState;
  return (
    <ListRow
      as="li"
      title={page.name}
      description={
        page.currentVersion === null
          ? t('code.previews.pages.noVersion')
          : t('code.previews.pages.current', { version: page.currentVersion })
      }
      meta={[
        {
          id: 'versions',
          label: t(`code.previews.pages.versions.${pluralForm(page.versions.length)}`, {
            count: formatCount(page.versions.length),
          }),
          icon: 'history',
        },
        { id: 'share', label: t(`code.previews.share.${page.share.mode}`), icon: 'share' },
        ...(game === null
          ? []
          : [
              {
                id: 'game',
                label: game.running
                  ? `${t('code.previews.pages.gameRunning')} · ${t(`code.previews.pages.players.${pluralForm(game.players)}`, { count: formatCount(game.players) })}`
                  : t('code.previews.pages.gameIdle'),
                icon: 'server' as const,
              },
            ]),
      ]}
      trailing={
        <Inline gap="2" wrap>
          <Button
            variant="primary"
            icon="externalLink"
            disabled={page.currentVersion === null}
            loading={opener.isPending}
            onClick={() => {
              opener.mutate();
            }}
          >
            {t('code.previews.pages.open')}
          </Button>
          <Button
            variant="secondary"
            icon="share"
            onClick={() => {
              props.onShare(page);
            }}
          >
            {t('code.previews.share.action')}
          </Button>
          <Button
            variant="ghost"
            icon="upload"
            onClick={() => {
              props.onPublish(page);
            }}
          >
            {t('code.previews.pages.newVersion')}
          </Button>
        </Inline>
      }
    />
  );
}
