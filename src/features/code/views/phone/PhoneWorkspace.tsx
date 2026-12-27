/**
 * One project's workspace on a phone (A2.38, § Phones in portrait › the coding agent from the phone): chat first. The
 * header and one view at a time — Chat (the conversation and the composer, nothing else: 2026-11-26), Changes (one file's diff at a time), Terminal (read only, the key bar), Files (read
 * only, a file scrolling in both directions by touch), Preview (the project's pages live, the desk's Preview editor
 * tab: 2026-11-30), Session (the desk's agent Session tab: the session picker with New session and Rename, where
 * it runs, its focus, and Close) and More (the lanes' agent sections — the plan, the crew, the supervisor — and the
 * openers: Previews, Internet, Data trail, Runs) — switched from the tab row. No editing and no typing into a terminal
 * here.
 */
import { useState, type ReactNode } from 'react';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { IconButton, Inline } from '@cuckcode/ui';
import { PhoneSession, type PhoneView, type PhoneViewSpec } from '@cuckcode/chat-ui';
import { panelsFor } from '../../panels/registry.ts';
import { pendingParts } from '../../state/agent.ts';
import { previewEntry, useAgentState, useWorkspace } from '../../state/workspace.ts';
import { CloseSessionAction } from '../AgentPanel.tsx';
import { EditorEntryView } from '../EditorGroup.tsx';
import { FocusPicker } from '../areas/FocusPicker.tsx';
import { ExplorerView } from '../explorer/ExplorerView.tsx';
import { RunsOnControl } from '../runs-on/RunsOn.tsx';
import { PhoneChanges } from './PhoneChanges.tsx';
import { PhoneChat } from './PhoneChat.tsx';
import { PhoneTerminal } from './PhoneTerminal.tsx';
import { OpenSessionPin } from '../sessions/OpenSessionPin.tsx';
import { OpenSessionSettings } from '../sessions/SessionSettings.tsx';
import { SessionPicker } from '../sessions/SessionPicker.tsx';
import code from '../../code.module.css';
import styles from './phone.module.css';

/** The page the Preview view opens on before one was picked (the Previews panel's "Open in editor" opens the same). */
const DEFAULT_PREVIEW_PAGE = 'index.html';

function PhoneFiles() {
  const t = useCopy();
  const { editor } = useWorkspace();
  const active = editor.entries.find((entry) => entry.id === editor.activeId) ?? null;
  if (active?.kind !== 'file') return <ExplorerView />;
  // A bounded column: the viewer takes what the back row leaves, so the editor scrolls inside it (a column that grew
  // with the text was clipped by the view, and nothing scrolled: 2026-11-30).
  return (
    <div className={styles['files']}>
      <Inline>
        <IconButton
          icon="arrowLeft"
          label={t('code.compact.backToFiles')}
          onClick={() => {
            editor.close(active.id);
          }}
        />
      </Inline>
      <div className={styles['viewer']}>
        <EditorEntryView entry={active} readOnly />
      </div>
    </div>
  );
}

/** The live preview of the page last opened in it (the explorer's "Open in live preview", the Previews panel). */
function PhonePreview() {
  const { editor } = useWorkspace();
  const opened = editor.entries.find((entry) => entry.kind === 'preview');
  return (
    <div className={styles['viewer']}>
      <EditorEntryView entry={opened ?? previewEntry(DEFAULT_PREVIEW_PAGE)} />
    </div>
  );
}

/** The desk's agent Session tab, phone-shaped: the same parts, one column that scrolls. */
function PhoneSessionView() {
  const { agent } = useWorkspace();
  const state = useAgentState(agent);
  const session = state.session;
  if (session === null) return null;
  return (
    <div className={styles['more']}>
      <SessionPicker agent={agent} session={session} running={state.running} />
      <Inline>
        <CloseSessionAction labelled disabled={state.running} onClose={() => agent.closeSession()} />
      </Inline>
      <RunsOnControl sessionId={session.id} running={state.running} />
      <FocusPicker key={session.id} session={session} disabled={state.running} />
    </div>
  );
}

export function PhoneWorkspace({ renderHeader }: { readonly renderHeader: (actions: ReactNode) => ReactNode }) {
  const t = useCopy();
  const workspace = useWorkspace();
  const { agent, switches, editor, backend } = workspace;
  const state = useAgentState(agent);
  const [view, setView] = useState<PhoneView>('chat');
  const [diffPath, setDiffPath] = useState<string | null>(null);
  const sections = panelsFor('agent', [], workspace);
  // The lanes' phone sheet openers (`<id>-phone`: a button that opens a view as a sheet) share one row.
  const openers = sections.filter(({ id }) => id.endsWith('-phone'));
  const stacked = sections.filter(({ id }) => !id.endsWith('-phone'));
  const waiting = pendingParts(state).length;
  // Previews run in the server's sandboxes (as the explorer's "Open in live preview" and the Previews panel).
  const previews = backend.kind === 'server';
  // The desk shows its Session tab for a server session only (AgentPanel's `sessionSection`).
  const sessionId = state.session?.toolHost === 'server' ? state.session.id : null;

  // A page opened in the live preview from anywhere (the Files menu, the Previews sheet) shows in the Preview view.
  const active = editor.entries.find((entry) => entry.id === editor.activeId);
  const previewing = active?.kind === 'preview' ? active.path : null;
  // Another session opened (picked, or a new one) from the Session view: its chat shows. Both follow what changed
  // while rendering (React's "adjusting state when a prop changes"), never in an effect.
  const [seen, setSeen] = useState({ previewing, sessionId });
  if (seen.previewing !== previewing || seen.sessionId !== sessionId) {
    setSeen({ previewing, sessionId });
    if (previewing !== null && previewing !== seen.previewing) setView('preview');
    else if (seen.sessionId !== null && sessionId !== null && sessionId !== seen.sessionId) setView('chat');
  }

  const openDiff = (path: string): void => {
    setDiffPath(path);
    setView('changes');
  };

  const more =
    sections.length === 0 ? null : (
      <div className={styles['more']}>
        {stacked.map(({ id, Panel }) => (
          <Panel key={id} />
        ))}
        {openers.length === 0 ? null : (
          <div className={styles['more-openers']}>
            {openers.map(({ id, Panel }) => (
              <Panel key={id} />
            ))}
          </div>
        )}
      </div>
    );

  const views: PhoneViewSpec[] = [
    {
      value: 'chat',
      panel: (
        <PhoneChat
          onViewDiff={switches.git ? openDiff : () => undefined}
          {...(more === null
            ? {}
            : {
                onOpenPlan: () => {
                  setView('more');
                },
              })}
        />
      ),
      count: waiting,
      countDescription: t(`code.compact.approvalsCount.${pluralForm(waiting)}`, { count: formatCount(waiting) }),
    },
    ...(switches.git
      ? [{ value: 'changes' as const, panel: <PhoneChanges selected={diffPath} onSelect={setDiffPath} /> }]
      : []),
    { value: 'terminal', panel: <PhoneTerminal /> },
    { value: 'files', panel: <PhoneFiles /> },
    ...(previews ? [{ value: 'preview' as const, panel: <PhonePreview /> }] : []),
    ...(sessionId === null ? [] : [{ value: 'session' as const, panel: <PhoneSessionView /> }]),
    ...(more === null ? [] : [{ value: 'more' as const, panel: more }]),
  ];
  return (
    <>
      {/* The open session's pin (its picker is the Session view's). */}
      {renderHeader(
        <>
          <OpenSessionPin agent={agent} />
          <OpenSessionSettings agent={agent} />
        </>,
      )}
      <div className={code['workspace']}>
        <PhoneSession views={views} view={view} onViewChange={setView} />
      </div>
    </>
  );
}
