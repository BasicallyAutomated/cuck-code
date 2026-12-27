/**
 * Who wrote a line (A2.30; DESIGN § Worktrees, git and agents › Provenance): the open file's line (the one the
 * editor's caret rests on, or one typed in), looked up through
 * `getCodeBlame`, answers its commit and, when an agent wrote it, the session's `Cuck-Session` trailer with the model,
 * the reviewer, the lane and the co-authors. "Open the transcript" opens that session's conversation
 * (./SessionTranscript.tsx). The data comes in through `lookUp` and `loadTranscript`, so ./BlameView.tsx wires it to
 * the API and the walk (tests/browser/git) to a repository's answers.
 */
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ApiErrorBody, CodeBlame, Id, Message } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Button, EmptyState, ErrorState, Inline, NumberField, Stack, Text } from '@cuckcode/ui';
import { SessionTranscript } from './SessionTranscript.tsx';

export interface BlamePanelProps {
  /** The open file; null: no file is open. */
  readonly path: string | null;
  /** The line the editor's caret is on: the panel follows it (looked up once the caret rests). Null: no caret. */
  readonly cursorLine?: number | null;
  readonly lookUp: (line: number) => Promise<CodeBlame>;
  readonly loadTranscript: (sessionId: Id) => Promise<readonly Message[]>;
}

type Answer =
  | { readonly status: 'idle' }
  | { readonly status: 'pending' }
  | { readonly status: 'error'; readonly error: ApiErrorBody }
  | { readonly status: 'ready'; readonly blame: CodeBlame };

/** How long the caret rests on a line before it is looked up. */
export const FOLLOW_DELAY_MS = 300;

/** The short form of a commit id, as git prints it. */
const shortCommit = (commit: string): string => commit.slice(0, 7);

function BlameAnswer({ blame, onOpen }: { readonly blame: CodeBlame; readonly onOpen: (sessionId: Id) => void }) {
  const t = useCopy();
  if (blame.commit === null) return <Text tone="muted">{t('code.blame.notCommitted')}</Text>;
  const { sessionId } = blame;
  return (
    <Stack gap="2">
      <Text mono size="sm">
        {t('code.blame.commit', { commit: shortCommit(blame.commit) })}
      </Text>
      {sessionId === null ? (
        <Text size="sm">{t('code.blame.byPerson')}</Text>
      ) : (
        <>
          <Inline gap="2" wrap>
            <Badge tone="accent">{t('code.blame.byAgent')}</Badge>
          </Inline>
          {blame.model === null ? null : <Text size="sm">{t('code.blame.model', { model: blame.model })}</Text>}
          {blame.reviewer === null ? null : (
            <Text size="sm">{t('code.blame.reviewer', { reviewer: blame.reviewer })}</Text>
          )}
          {blame.laneId === null ? null : <Text size="sm">{t('code.blame.lane', { lane: blame.laneId })}</Text>}
          <Button
            variant="secondary"
            icon="history"
            onClick={() => {
              onOpen(sessionId);
            }}
          >
            {t('code.blame.openTranscript')}
          </Button>
        </>
      )}
      {blame.coAuthors.length === 0 ? null : (
        <Text size="sm" tone="muted">
          {t('code.blame.coAuthors', { names: blame.coAuthors.map((person) => person.name).join(', ') })}
        </Text>
      )}
    </Stack>
  );
}

export function BlamePanel({ path, cursorLine = null, lookUp, loadTranscript }: BlamePanelProps) {
  const t = useCopy();
  const [line, setLine] = useState<number | null>(cursorLine ?? 1);
  const [answer, setAnswer] = useState<Answer>({ status: 'idle' });
  const [open, setOpen] = useState<Id | null>(null);
  // The caret moved to another line: the field shows it, and it is looked up once the caret rests there.
  const [followed, setFollowed] = useState<number | null>(null);
  if (cursorLine !== null && cursorLine !== followed) {
    setFollowed(cursorLine);
    setLine(cursorLine);
  }
  // Only the newest look-up answers: the caret moving on makes an older answer stale.
  const latest = useRef(0);
  const lookUpLine = (wanted: number): void => {
    latest.current += 1;
    const ticket = latest.current;
    setAnswer({ status: 'pending' });
    lookUp(wanted).then(
      (blame) => {
        if (ticket === latest.current) setAnswer({ status: 'ready', blame });
      },
      (error: unknown) => {
        if (ticket === latest.current) setAnswer({ status: 'error', error: toApiErrorBody(error) });
      },
    );
  };
  const rested = useEffectEvent((wanted: number) => {
    lookUpLine(wanted);
  });
  // Only a caret move (or another file) starts a look-up.
  useEffect(() => {
    if (followed === null || path === null) return;
    const timer = setTimeout(() => {
      rested(followed);
    }, FOLLOW_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [followed, path]);

  if (path === null) {
    return (
      <EmptyState
        icon="history"
        title={t('code.blame.noFile.title')}
        description={t('code.blame.noFile.description')}
      />
    );
  }

  const run = (): void => {
    if (line === null || answer.status === 'pending') return;
    lookUpLine(line);
  };

  return (
    <Stack gap="3" padding="2" as="section">
      <Text size="sm" tone="muted" truncate>
        {t('code.blame.file', { path })}
      </Text>
      <Inline gap="2" align="end" wrap>
        <NumberField label={t('code.blame.line')} value={line} onChange={setLine} min={1} />
        <Button variant="secondary" loading={answer.status === 'pending'} disabled={line === null} onClick={run}>
          {t('code.blame.lookUp')}
        </Button>
      </Inline>
      {answer.status === 'error' ? (
        <ErrorState compact title={t('code.blame.errorTitle')} error={answer.error} onRetry={run} />
      ) : answer.status === 'ready' ? (
        <BlameAnswer blame={answer.blame} onOpen={setOpen} />
      ) : null}
      <SessionTranscript
        sessionId={open}
        load={loadTranscript}
        onClose={() => {
          setOpen(null);
        }}
      />
    </Stack>
  );
}
