/**
 * Rename, pin and delete a conversation (CAPABILITIES.chat.conversationActions). One hook gives the menu items for
 * a conversation — the same items in the list's ContextMenu and the conversation header's More menu (the visible
 * path) — and the rename dialog to render. Delete asks first (useConfirm: focus starts on Cancel).
 *
 * After each change the conversation list and record are refreshed from the server (pins sort the list); a deleted
 * conversation's history leaves the cache (the chat runtime drops its rows with it), and when it was the open one
 * the page goes back to /chat. Every outcome is announced; failures say why (errors.code.*).
 *
 * A chat on sessions (../sessions/chats.ts) is its session's: Rename and Pin change the session, Archive archives it,
 * and Delete moves it to the Trash for 30 days (design notes 2026-12-02 § C) with Undo in the toast; never a
 * hard delete.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { ConversationSummary } from '../../../api/contract/index.ts';
import { paths } from '../../../app/route-paths.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useAnnounce, useConfirm, useToast, type MenuItemSpec } from '@cuckcode/ui';
import { PROJECTLESS_CHATS_QUERY_KEY } from '../../../app/code/projects.ts';
import { isSessionChat } from '../sessions/chats.ts';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { messengerKeys } from '../messenger/queries.ts';
import { useChatRuntime } from '../state/hooks.ts';
import { chatKeys } from '../state/queries.ts';
import { RenameDialog, type Renaming } from './RenameDialog.tsx';

export interface ConversationActions {
  /** The menu items for one conversation. */
  readonly itemsFor: (
    conversation: Pick<ConversationSummary, 'id' | 'title' | 'pinned'> & { readonly onSession?: true },
  ) => MenuItemSpec[];
  /** The rename dialog (render it once, anywhere). */
  readonly dialog: ReactNode;
}

/** `activeId`: the open conversation (deleting it goes back to /chat). */
export function useConversationActions(activeId: string | null): ConversationActions {
  const t = useCopy();
  const announce = useAnnounce();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const runtime = useChatRuntime();
  const { api } = runtime.services;
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const refresh = useCallback(
    (id: string) => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
      void queryClient.invalidateQueries({ queryKey: PROJECTLESS_CHATS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: chatKeys.conversation(id) });
      if (CAPABILITIES.messaging.enabled)
        void queryClient.invalidateQueries({ queryKey: messengerKeys.conversations() });
    },
    [queryClient],
  );

  const failed = useCallback(
    (error: unknown) => {
      announce(
        t('chat.sidebar.announce.failed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
        'assertive',
      );
    },
    [announce, t],
  );

  const setPinned = useCallback(
    async (id: string, pinned: boolean) => {
      try {
        await api.updateConversation(id, { pinned });
        refresh(id);
        announce(pinned ? t('chat.sidebar.announce.pinned') : t('chat.sidebar.announce.unpinned'));
      } catch (error) {
        failed(error);
      }
    },
    [api, refresh, announce, t, failed],
  );

  /** Asks, then deletes (a failure is announced). */
  const remove = useCallback(
    async (id: string, title: string) => {
      const sure = await confirm({
        title: t('chat.sidebar.delete.title'),
        description: t('chat.sidebar.delete.description', { title }),
        confirmLabel: t('chat.sidebar.delete.confirm'),
        tone: 'danger',
      });
      if (!sure) return;
      try {
        await api.deleteConversation(id);
      } catch (error) {
        failed(error);
        return;
      }
      if (id === activeId) void navigate(paths.route('chat'), { replace: true });
      // Its history leaves the cache; the runtime drops its rows with it (unless a reply still streams there).
      queryClient.removeQueries({ queryKey: chatKeys.messages(id) });
      queryClient.removeQueries({ queryKey: chatKeys.conversation(id) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
      if (CAPABILITIES.messaging.enabled)
        void queryClient.invalidateQueries({ queryKey: messengerKeys.conversations() });
      announce(t('chat.sidebar.announce.deleted'));
    },
    [confirm, t, api, failed, activeId, navigate, queryClient, announce],
  );

  /** A chat on sessions: archived (it leaves the list; the projects page's Archived brings it back). */
  const archive = useCallback(
    async (id: string) => {
      try {
        await api.updateCodeSession(id, { archived: true });
      } catch (error) {
        failed(error);
        return;
      }
      refresh(id);
      if (id === activeId) void navigate(paths.route('chat'), { replace: true });
      announce(t('chat.sidebar.announce.archived'));
    },
    [api, failed, refresh, activeId, navigate, announce, t],
  );

  /** A chat on sessions: asks, then moves it to the Trash, with Undo in the toast. */
  const trash = useCallback(
    async (id: string, title: string) => {
      const sure = await confirm({
        title: t('chat.sidebar.trash.title'),
        description: t('chat.sidebar.trash.description', { title }),
        confirmLabel: t('chat.sidebar.trash.confirm'),
        tone: 'danger',
      });
      if (!sure) return;
      try {
        await api.deleteCodeSession(id);
      } catch (error) {
        failed(error);
        return;
      }
      refresh(id);
      if (id === activeId) void navigate(paths.route('chat'), { replace: true });
      toast.show({
        title: t('chat.sidebar.announce.trashed', { title }),
        tone: 'success',
        action: {
          label: t('chat.sidebar.trash.undo'),
          onClick: () => {
            void api.restoreCodeSession(id).then(
              () => {
                refresh(id);
                announce(t('chat.sidebar.announce.restored'));
              },
              (error: unknown) => {
                failed(error);
              },
            );
          },
        },
      });
    },
    [confirm, t, api, failed, refresh, activeId, navigate, toast, announce],
  );

  const setSessionPinned = useCallback(
    async (id: string, pinned: boolean) => {
      try {
        await api.updateCodeSession(id, { pinned });
        refresh(id);
        announce(pinned ? t('chat.sidebar.announce.pinned') : t('chat.sidebar.announce.unpinned'));
      } catch (error) {
        failed(error);
      }
    },
    [api, refresh, announce, t, failed],
  );

  const itemsFor = useCallback(
    (
      conversation: Pick<ConversationSummary, 'id' | 'title' | 'pinned'> & { readonly onSession?: true },
    ): MenuItemSpec[] =>
      isSessionChat(conversation)
        ? [
            {
              id: 'rename',
              label: t('chat.sidebar.actions.rename'),
              icon: 'edit',
              onSelect: () => {
                setRenaming({ id: conversation.id, title: conversation.title, onSession: true });
              },
            },
            {
              id: 'pin',
              label: conversation.pinned ? t('chat.sidebar.actions.unpin') : t('chat.sidebar.actions.pin'),
              icon: 'pin',
              onSelect: () => {
                void setSessionPinned(conversation.id, !conversation.pinned);
              },
            },
            {
              id: 'archive',
              label: t('chat.sidebar.actions.archive'),
              icon: 'archive',
              onSelect: () => {
                void archive(conversation.id);
              },
            },
            { id: 'separator', separator: true },
            {
              id: 'delete',
              label: t('chat.sidebar.actions.trash'),
              icon: 'trash',
              danger: true,
              onSelect: () => {
                void trash(conversation.id, conversation.title);
              },
            },
          ]
        : [
            {
              id: 'rename',
              label: t('chat.sidebar.actions.rename'),
              icon: 'edit',
              onSelect: () => {
                setRenaming({ id: conversation.id, title: conversation.title });
              },
            },
            {
              id: 'pin',
              label: conversation.pinned ? t('chat.sidebar.actions.unpin') : t('chat.sidebar.actions.pin'),
              icon: 'pin',
              onSelect: () => {
                void setPinned(conversation.id, !conversation.pinned);
              },
            },
            { id: 'separator', separator: true },
            {
              id: 'delete',
              label: t('chat.sidebar.actions.delete'),
              icon: 'trash',
              danger: true,
              onSelect: () => {
                void remove(conversation.id, conversation.title);
              },
            },
          ],
    [t, setPinned, remove, setSessionPinned, archive, trash],
  );

  const save = async (): Promise<void> => {
    if (!renaming) return;
    const title = renaming.title.trim();
    if (title === '') return;
    setSaving(true);
    try {
      if (renaming.onSession === true) await api.updateCodeSession(renaming.id, { title });
      else await api.updateConversation(renaming.id, { title });
      refresh(renaming.id);
      setRenaming(null);
      announce(t('chat.sidebar.announce.renamed'));
    } catch (error) {
      failed(error);
    } finally {
      setSaving(false);
    }
  };

  const dialog = (
    <>
      <RenameDialog
        renaming={renaming}
        saving={saving}
        onChange={(title) => {
          setRenaming((current) => (current ? { ...current, title } : current));
        }}
        onCancel={() => {
          setRenaming(null);
        }}
        onSave={() => {
          void save();
        }}
        labels={{
          title: t('chat.sidebar.rename.title'),
          field: t('chat.sidebar.rename.label'),
          save: t('chat.sidebar.rename.save'),
          cancel: t('chat.sidebar.rename.cancel'),
        }}
      />
    </>
  );

  return { itemsFor, dialog };
}
