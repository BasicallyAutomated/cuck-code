/**
 * The agent panel's session picker: the project's open sessions (title, last activity, a dot while one answers), "New
 * session" (a fresh one in the same project: its own history, mode, model and runs-on) and Rename for the open one. All three work while the open chat answers (it runs on in the background);
 * only Delete of the answering chat waits (./DeleteSessionAction.tsx asks to stop it first).
 * Which one was open is remembered per project (../../state/agent.ts › rememberedSession). Closing is the panel's own
 * Close action; a closed session leaves the list. Pinned sessions (CodeSession.pinnedAt) come first, the newest pin
 * first, each marked "(Pinned)"; the session's header pins or unpins the open one (./PinSessionAction.tsx).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeSession } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, FormDialog, Inline, Select, TextField } from '@cuckcode/ui';
import type { AgentController } from '../../state/agent.ts';
import { DeleteSessionAction } from './DeleteSessionAction.tsx';
import { isPinned, pinnedFirst } from './pin-order.ts';
import { sessionsKey } from './session-keys.ts';

export function SessionPicker({
  agent,
  session,
  running,
  waiting = 0,
}: {
  readonly agent: AgentController;
  readonly session: CodeSession;
  readonly running: boolean;
  /** How many cards of this session wait for the person (its own count; the list says it for the others). */
  readonly waiting?: number;
}) {
  const t = useCopy();
  const { api } = useServices();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState('');
  const pinned = isPinned(session);
  const query = useQuery({
    // The title, the pin and the answering state refresh the list (a rename, a pin, a turn starting or ending).
    queryKey: [...sessionsKey(session.projectId), session.id, session.title, pinned, running, waiting],
    queryFn: ({ signal }) => api.listCodeSessions(session.projectId, { limit: 50 }, { signal }),
  });
  const open = (query.data?.data ?? []).filter((one) => one.status !== 'closed' && one.toolHost === session.toolHost);
  // The open session as it is now (its pin may be newer than the list's read).
  const current = open.map((one) => (one.id === session.id ? session : one));
  const listed = pinnedFirst(current.some((one) => one.id === session.id) ? current : [session, ...current]);
  const options = listed.map((one) => ({
    value: one.id,
    // A session's title is the person's own text, shown as it is.
    label: t('code.agent.sessions.option', {
      pinned: isPinned(one) ? t('code.agent.sessions.pinnedMark') : '',
      title: one.title === '' ? t('code.agent.sessions.untitled') : one.title,
      when: one.updatedAt.slice(0, 16).replace('T', ' '),
      // "needs you" is its own word, never the running dot: a session that waits is not one that works.
      running: (one.id === session.id ? waiting > 0 : one.status === 'waiting')
        ? `(!) ${t('code.agent.sessions.needsYou')}`
        : one.id === session.id
          ? running
            ? '●'
            : ''
          : one.status === 'running'
            ? '●'
            : '',
    }),
  }));
  return (
    <Inline gap="2" align="end" wrap>
      <Select
        label={t('code.agent.sessions.label')}
        value={session.id}
        options={options}
        onChange={(next) => {
          // switchTo, not open: a reply running here keeps running on the server and shows its dot in the list.
          if (next !== session.id) void agent.switchTo(next);
        }}
      />
      <Button variant="secondary" size="sm" icon="plus" onClick={() => void agent.newSession()}>
        {t('code.agent.sessions.new')}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        icon="edit"
        onClick={() => {
          setTitle(session.title);
          setRenaming(true);
        }}
      >
        {t('code.agent.sessions.rename')}
      </Button>
      <DeleteSessionAction
        agent={agent}
        session={session}
        running={running}
        nextId={listed.find((one) => one.id !== session.id)?.id ?? null}
      />
      <FormDialog
        open={renaming}
        onOpenChange={setRenaming}
        title={t('code.agent.sessions.renameTitle')}
        submitLabel={t('code.agent.sessions.renameSave')}
        onSubmit={() => {
          void agent.renameSession(title);
          setRenaming(false);
        }}
      >
        <TextField label={t('code.agent.sessions.label')} value={title} onChange={setTitle} />
      </FormDialog>
    </Inline>
  );
}
