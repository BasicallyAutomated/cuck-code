/**
 * Share a conversation by link (capability `sharing.conversations`; contract src/api/contract/sharing.ts): an
 * IconButton in the conversation's header, shown to roles with `conversations.share`, that opens the library's
 * ShareDialog — what holders may do (view, or view and continue), who may open it (the organisation, or anyone
 * when the role has `conversations.sharePublic`), Create / Update link, Stop sharing. The link points at the
 * `shared` tab (`/shared/<token>`); the server enforces the organisation's sharing policy and the permissions.
 * `viewOnly` (a chat on sessions, shared by its session id: never copied into another person's chats) offers no
 * "continue": its links are view links.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type {
  ConversationShare,
  ConversationSummary,
  ShareAccess,
  ShareConversationRequest,
  ShareVisibility,
} from '../../../api/contract/index.ts';
import { featureItemPath } from '../../../app/feature-links.ts';
import { errorSentence } from '../../../app/mutation-toast.ts';
import { useServices } from '../../../app/services.ts';
import { formatCount, formatDate, pluralForm } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { IconButton, ShareDialog, useToast, type CopyText } from '@cuckcode/ui';

const SHARE_QUERY_KEY = ['chat', 'share'] as const;
const SHARE_MUTATION_KEY = ['chat', 'share', 'change'] as const;

type ShareChange = { readonly kind: 'share'; readonly body: ShareConversationRequest } | { readonly kind: 'revoke' };

/** The link's absolute URL (the shared tab's page; without that tab, the token alone). */
function linkUrl(token: string): string {
  const path = featureItemPath('shared', token);
  return path === null ? token : new URL(path, document.baseURI).href;
}

/** What is shared: a conversation, or a chat on sessions by its session id. */
type Shared = Pick<ConversationSummary, 'id' | 'title'>;

export function ShareAction({
  conversation,
  viewOnly = false,
}: {
  readonly conversation: Shared;
  readonly viewOnly?: boolean;
}) {
  const t = useCopy();
  // The one local person may share (L.11: no organisation roles to ask).
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        icon="share"
        label={t('sharing.action')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? (
        <ShareConversationDialog
          conversation={conversation}
          viewOnly={viewOnly}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function ShareConversationDialog({
  conversation,
  viewOnly,
  onClose,
}: {
  readonly conversation: Shared;
  readonly viewOnly: boolean;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const queryKey = [...SHARE_QUERY_KEY, conversation.id] as const;
  const share = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.getConversationShare(conversation.id, { signal }),
  });
  const link = share.data?.link;
  const [access, setAccess] = useState<ShareAccess | null>(null);
  const [visibility, setVisibility] = useState<ShareVisibility | null>(null);
  const shownAccess = viewOnly ? 'view' : (access ?? link?.access ?? 'view');
  const shownVisibility = visibility ?? link?.visibility ?? 'org';
  const [error, setError] = useState<CopyText | null>(null);

  const change = useMutation({
    mutationKey: SHARE_MUTATION_KEY,
    mutationFn: (request: ShareChange): Promise<ConversationShare> =>
      request.kind === 'share'
        ? api.shareConversation(conversation.id, request.body)
        : api.unshareConversation(conversation.id),
    onMutate: () => {
      setError(null);
    },
    onError: (failure) => {
      setError(errorSentence(failure));
    },
    onSuccess: (answer, request, _context, { client }) => {
      client.setQueryData(queryKey, answer);
      toast.show({
        title:
          request.kind === 'revoke'
            ? t('sharing.revoked')
            : link === null || link === undefined
              ? t('sharing.shared')
              : t('sharing.updated'),
        tone: 'success',
      });
    },
  });

  const pending = change.isPending ? change.variables.kind : null;
  const accessChoice = {
    label: t('sharing.access.label'),
    value: shownAccess,
    onChange: (value: string) => {
      setAccess(value === 'continue' ? 'continue' : 'view');
    },
    options: [
      { value: 'view', label: t('sharing.access.view'), description: t('sharing.access.viewHint') },
      { value: 'continue', label: t('sharing.access.continue'), description: t('sharing.access.continueHint') },
    ],
  };
  return (
    <ShareDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('sharing.title', { title: conversation.title })}
      description={t('sharing.description')}
      link={
        share.status === 'pending'
          ? undefined
          : link === null || link === undefined
            ? null
            : {
                url: linkUrl(link.token),
                meta: [
                  {
                    id: 'snapshot',
                    icon: 'clock',
                    label: t('sharing.meta.snapshot', { date: formatDate(link.snapshotAt) }),
                  },
                  {
                    id: 'views',
                    icon: 'viewing',
                    label: t(`sharing.meta.views.${pluralForm(link.viewCount)}`, {
                      count: formatCount(link.viewCount),
                    }),
                  },
                ],
              }
      }
      choices={[
        // A chat on sessions is shared to view only: no "continue" to choose.
        ...(viewOnly ? [] : [accessChoice]),
        {
          label: t('sharing.visibility.label'),
          value: shownVisibility,
          onChange: (value) => {
            setVisibility(value === 'anyone' ? 'anyone' : 'org');
          },
          options: [
            {
              value: 'org',
              label: t('sharing.visibility.orgPlain'),
            },
            {
              value: 'anyone',
              label: t('sharing.visibility.anyone'),
            },
          ],
        },
      ]}
      onShare={() => {
        change.mutate({ kind: 'share', body: { access: shownAccess, visibility: shownVisibility } });
      }}
      onUpdate={() => {
        change.mutate({ kind: 'share', body: { access: shownAccess, visibility: shownVisibility } });
      }}
      onRevoke={() => {
        change.mutate({ kind: 'revoke' });
      }}
      pending={pending === 'share' ? 'share' : pending === 'revoke' ? 'revoke' : null}
      error={share.status === 'error' ? errorSentence(share.error) : error}
    />
  );
}
