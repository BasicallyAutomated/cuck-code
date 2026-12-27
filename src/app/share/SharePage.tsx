/**
 * /share?id=<id> (capability `reach.shareTarget`): "Share to…" — what another app shared to the installed web app
 * (kept by the service worker, ./shared.ts) and where it can go, as a SharePicker. Destinations are offered only for
 * the tabs this build ships (featureShips) and the content they take:
 *  - New chat / a recent conversation (chat; text or a link): the composer opens with it (`?shared=`), never sent;
 *  - New document (documents; text): a document made from it (`createDocument`), opened;
 *  - Save to Files (files with `files.upload`; files): each file uploaded and filed at the top level.
 * The share is forgotten once used. Its four states through StateView: loading, error with Retry, empty (no share, or
 * it is gone) and the picker.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ApiClient } from '../../api/index.ts';
import { useCopy } from '../../copy/index.ts';
import { SharePicker, StateView, useToast, type ShareDestinationGroup, type ShareDestinationSpec } from '@cuckcode/ui';
import { featureItemPath, featurePath, featureShips } from '../feature-links.ts';
import { paths } from '../route-paths.ts';
import { useServices } from '../services.ts';
import { formatCount, pluralForm, ShellPage, toAsyncState } from '../shell/index.ts';
import styles from '../shell/page.module.css';
import {
  forgetShared,
  readShared,
  readSharedFiles,
  SHARED_PARAM,
  sharedText,
  sharedTitle,
  type SharedItem,
} from './shared.ts';

const ID_PARAM = 'id';
const RECENT_CONVERSATIONS = 5;

const CHAT: boolean = featureShips('chat');
const DOCUMENTS: boolean = featureShips('documents');
const FILES: boolean = featureShips('files') && CAPABILITIES.files.upload;

/** Where a share can be saved (ids of the picker's destinations, not routes). */
const DESTINATION = { document: 'save-document', files: 'save-files' } as const;
type Destination = (typeof DESTINATION)[keyof typeof DESTINATION];

/** Uploads each file and files it at the top level; resolves how many arrived. */
async function saveFiles(api: ApiClient, files: readonly File[]): Promise<number> {
  let saved = 0;
  for (const file of files) {
    const outcome = await api.upload(file, { name: file.name, ...(file.type === '' ? {} : { mimeType: file.type }) })
      .done;
    if (outcome.kind !== 'completed') throw new Error('upload failed');
    await api.createFile({ attachmentId: outcome.attachment.id, folderId: null });
    saved += 1;
  }
  return saved;
}

export function SharePage() {
  const t = useCopy();
  const toast = useToast();
  const navigate = useNavigate();
  const { api } = useServices();
  const [params] = useSearchParams();
  const id = params.get(ID_PARAM) ?? '';
  const share = useQuery({
    queryKey: ['share', id],
    queryFn: () => readShared(id),
    enabled: id !== '',
    staleTime: Infinity,
  });
  const conversations = useQuery({
    queryKey: ['share', 'conversations'],
    queryFn: ({ signal }) => api.listConversations({ limit: RECENT_CONVERSATIONS }, { signal }),
    enabled: CHAT,
  });

  const file = useMutation({
    mutationFn: async ({ item, to }: { item: SharedItem; to: Destination }) => {
      if (to === DESTINATION.document) {
        const document = await api.createDocument({ title: sharedTitle(item) ?? '', body: sharedText(item) });
        return { path: featureItemPath('documents', document.id) ?? paths.home(), saved: 0 };
      }
      const saved = await saveFiles(api, await readSharedFiles(item));
      return { path: featurePath('files') ?? paths.home(), saved };
    },
    onSuccess: ({ path, saved }, { item }) => {
      void forgetShared(item.id);
      if (saved > 0) {
        toast.show({
          title: t(`reach.share.savedFiles.${pluralForm(saved)}`, { count: formatCount(saved) }),
          tone: 'success',
        });
      }
      void navigate(path, { replace: true });
    },
    onError: () => {
      toast.show({ title: t('reach.share.failed'), tone: 'warning' });
    },
  });

  const toChat = (path: string): void => {
    // The chat's location state (src/features/chat/navigation.ts › ChatLocationState): on a phone, /chat opens the
    // new-chat composer rather than the list, and focus goes to the composer that now holds the share.
    void navigate(`${path}?${new URLSearchParams({ [SHARED_PARAM]: id }).toString()}`, {
      replace: true,
      state: { compose: true, focus: 'composer' },
    });
  };

  const groups = (item: SharedItem): ShareDestinationGroup[] => {
    const hasText = sharedText(item) !== '';
    const pendingTo = file.isPending ? file.variables.to : null;
    const fresh: ShareDestinationSpec[] = [
      ...(CHAT && hasText
        ? [
            {
              id: 'chat',
              icon: 'newChat' as const,
              title: t('reach.share.newChat.title'),
              description: t('reach.share.newChat.description'),
              onSelect: () => {
                toChat(paths.route('chat'));
              },
            },
          ]
        : []),
      ...(DOCUMENTS && hasText
        ? [
            {
              id: DESTINATION.document,
              icon: 'document' as const,
              title: t('reach.share.document.title'),
              description: t('reach.share.document.description'),
              pending: pendingTo === DESTINATION.document,
              onSelect: () => {
                file.mutate({ item, to: DESTINATION.document });
              },
            },
          ]
        : []),
      ...(FILES && item.files.length > 0
        ? [
            {
              id: DESTINATION.files,
              icon: 'upload' as const,
              title: t('reach.share.files.title'),
              description: t('reach.share.files.description'),
              pending: pendingTo === DESTINATION.files,
              onSelect: () => {
                file.mutate({ item, to: DESTINATION.files });
              },
            },
          ]
        : []),
    ];
    // A page is ascending (oldest first): the most recent conversation first.
    const recent = [...(conversations.data?.data ?? [])].reverse().map((conversation) => ({
      id: conversation.id,
      icon: 'routeChat' as const,
      title: conversation.title,
      description: t('reach.share.conversationDescription'),
      onSelect: () => {
        toChat(paths.conversation(conversation.id));
      },
    }));
    return [
      { id: 'new', label: t('reach.share.groups.new'), destinations: fresh },
      ...(CHAT && hasText
        ? [
            {
              id: 'conversations',
              label: t('reach.share.groups.conversations'),
              destinations: recent,
              empty: t('reach.share.noConversations'),
            },
          ]
        : []),
    ];
  };

  return (
    <ShellPage title={t('shell.routes.share')}>
      <div className={styles['body']}>
        <StateView
          state={
            id === ''
              ? { status: 'success', data: null }
              : toAsyncState({ status: share.status, data: share.data, error: share.error }, () => {
                  void share.refetch();
                })
          }
          label={t('reach.share.regionLabel')}
          errorTitle={t('reach.share.errorTitle')}
          isEmpty={(item) => item === null}
          empty={{
            illustration: 'empty',
            title: t('reach.share.empty.title'),
            description: t('reach.share.empty.description'),
          }}
        >
          {(item) =>
            item === null ? null : (
              <SharePicker
                label={t('reach.share.label')}
                preview={{
                  title: item.title,
                  text: item.text,
                  url: item.url,
                  files: item.files.map((each, index) => ({
                    id: String(index),
                    name: each.name,
                    mimeType: each.type,
                    sizeBytes: each.size,
                  })),
                  skipped: item.skipped,
                }}
                groups={groups(item)}
              />
            )
          }
        </StateView>
      </div>
    </ShellPage>
  );
}

export const Component = SharePage;
