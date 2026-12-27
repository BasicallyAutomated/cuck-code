/**
 * The picker's Delete action for the open session: a confirm dialog that names it, then `deleteCodeSession`, which
 * moves it to the Trash for 30 days (design notes 2026-12-02 § C; the projects page's Trash restores it or deletes
 * it forever: ./ShelfSection.tsx). The list refreshes at once, the panel moves on to the next session (or a fresh one
 * when it was the last), and the toast's Undo restores it and opens it again. While the session answers, the dialog
 * asks to stop it first (the server refuses otherwise). A server refusal (an answering session, a chat that still uses
 * it) is shown with its own reason.
 */
import { useQueryClient } from '@tanstack/react-query';
import type { CodeSession } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { errorSentence } from '../../../../app/mutation-toast.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { Button, ConfirmDialog, useToast } from '@cuckcode/ui';
import { useState } from 'react';
import type { AgentController } from '../../state/agent.ts';
import { sessionsKey } from './session-keys.ts';
import { useShelfRefresh } from './use-session-lifecycle.ts';

export function DeleteSessionAction({
  agent,
  session,
  running,
  nextId,
}: {
  readonly agent: AgentController;
  readonly session: CodeSession;
  readonly running: boolean;
  /** The session to open once this one is gone (null: none left, a fresh one starts). */
  readonly nextId: string | null;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const refresh = useShelfRefresh();
  const [asking, setAsking] = useState(false);
  const title = session.title === '' ? t('code.agent.sessions.untitled') : session.title;

  const remove = async (): Promise<void> => {
    try {
      await api.deleteCodeSession(session.id);
    } catch (error) {
      const body = toApiErrorBody(error);
      // The server's own reason for a refusal ("stop it first", "delete that chat instead"); other codes use the catalog.
      const description =
        body.code === 'validation' && body.message !== '' ? (body.message as CopyText) : errorSentence(error);
      toast.show({ title: t('code.agent.sessions.deleteFailed'), description, tone: 'danger' });
      throw error;
    }
    client.setQueriesData<{ readonly data: readonly CodeSession[] }>(
      { queryKey: sessionsKey(session.projectId) },
      (list) => (list === undefined ? list : { ...list, data: list.data.filter((one) => one.id !== session.id) }),
    );
    refresh(session.projectId);
    toast.show({
      title: t('code.agent.sessions.deleted', { title }),
      tone: 'success',
      action: {
        label: t('code.agent.sessions.undoDelete'),
        onClick: () => {
          void api.restoreCodeSession(session.id).then(
            async () => {
              refresh(session.projectId);
              await agent.open(session.id);
            },
            () => {
              toast.show({ title: t('code.shelf.failed'), tone: 'danger' });
            },
          );
        },
      },
    });
    if (nextId === null) await agent.newSession();
    else await agent.open(nextId);
  };

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        icon="trash"
        onClick={() => {
          setAsking(true);
        }}
      >
        {t('code.agent.sessions.delete')}
      </Button>
      {running ? (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={t('code.agent.sessions.deleteRunningTitle')}
          description={t('code.agent.sessions.deleteRunningDescription', { title })}
          confirmLabel={t('code.agent.sessions.stop')}
          onConfirm={() => {
            agent.stop();
          }}
        />
      ) : (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={t('code.agent.sessions.deleteTitle', { title })}
          description={t('code.agent.sessions.deleteDescription', { title })}
          confirmLabel={t('code.agent.sessions.deleteConfirm')}
          onConfirm={remove}
        />
      )}
    </>
  );
}
