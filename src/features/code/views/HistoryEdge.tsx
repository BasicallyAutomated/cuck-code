/**
 * The top of a coding session's transcript (ChatTranscript's `header`): a long session's history comes a page at a
 * time (../state/agent.ts › loadOlder), and here the person loads the earlier page (also when they scroll near the
 * top) and sees it loading (the button stays, busy, with a status line beside it) or failing (with Retry). Nothing once
 * the session's start is loaded. Its states keep one height, so its changes do not move the rows below: a failed page's
 * line wraps on a narrow screen (a phone) where "Load earlier" does not, so the edge always holds that line's room, an
 * unseen copy of it under the control (the reader at the very top keeps their place to the pixel: paging.spec).
 *
 * Focus is handed on, never dropped to the page (keyboard.spec › history edge): when the control that had it goes away
 * ("Load earlier" replaced by the failed page's Retry, or Retry by the busy "Load earlier"), the control in its place
 * takes it. `ref` is the edge itself (Ctrl+Home goes to its control: `focusEdgeControl`).
 */
import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Button, ErrorState, Inline, Text } from '@cuckcode/ui';
import { isFocusLost } from '../../../app/shell/focus.ts';
import { useCopy } from '../../../copy/index.ts';
import { focusEdgeControl } from './history-edge-focus.ts';
import type { ApiErrorBody } from '../../../api/contract/index.ts';
import type { AgentController, AgentState } from '../state/agent.ts';
import styles from '../code.module.css';

/** The failed page's line before any page failed: the room it takes (its words are the server error's). */
const SIZING_ERROR: ApiErrorBody = { code: 'server', message: '', retryable: true, requestId: '' };
const noop = (): void => undefined;

export function HistoryEdge({
  agent,
  state,
  ref,
}: {
  readonly agent: Pick<AgentController, 'loadOlder'>;
  readonly state: Pick<AgentState, 'older' | 'loadingOlder' | 'olderError' | 'messages'>;
  readonly ref?: Ref<HTMLDivElement>;
}) {
  const t = useCopy();
  const edge = useRef<HTMLDivElement | null>(null);
  /** The edge's control that last had focus while it still had it. */
  const focused = useRef<HTMLElement | null>(null);
  const failed = state.olderError !== null;
  // The last failure's words size the edge from then on (a longer message wraps to more lines).
  const [sizing, setSizing] = useState<ApiErrorBody>(SIZING_ERROR);
  if (state.olderError !== null && state.olderError !== sizing) setSizing(state.olderError);
  // The control that had focus went away with this change: the one in its place takes it.
  useLayoutEffect(() => {
    const had = focused.current;
    if (had === null || had.isConnected || !isFocusLost()) return;
    focused.current = null;
    focusEdgeControl(edge.current);
  }, [failed, state.loadingOlder, state.older]);
  const present = state.messages.length > 0;
  // Which control has focus is read off the edge's own focus events (they bubble as focusin/focusout).
  useEffect(() => {
    const element = edge.current;
    if (element === null) return undefined;
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) focused.current = event.target;
    };
    const onFocusOut = (event: FocusEvent) => {
      const left = event.target;
      // Left for somewhere else (not taken away with its control): nothing to hand on.
      queueMicrotask(() => {
        if (left instanceof HTMLElement && left.isConnected && focused.current === left) focused.current = null;
      });
    };
    element.addEventListener('focusin', onFocusIn);
    element.addEventListener('focusout', onFocusOut);
    return () => {
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('focusout', onFocusOut);
    };
  }, [present, failed, state.loadingOlder, state.older]);
  if (!present) return null;
  const control = failed ? (
    <ErrorState
      compact
      title={t('code.agent.history.earlierFailed')}
      error={state.olderError}
      onRetry={() => void agent.loadOlder()}
    />
  ) : state.older === null && !state.loadingOlder ? null : (
    // The whole session is here (most sessions): nothing to say above its first message.
    <Inline gap="2" align="center">
      <Button
        size="sm"
        variant="ghost"
        icon="history"
        loading={state.loadingOlder}
        onClick={() => void agent.loadOlder()}
      >
        {t('code.agent.history.loadEarlier')}
      </Button>
      {state.loadingOlder ? (
        <div role="status">
          <Text tone="muted" size="sm">
            {t('code.agent.history.loadingEarlier')}
          </Text>
        </div>
      ) : null}
    </Inline>
  );
  if (control === null) return null;
  return (
    <div
      ref={(element) => {
        edge.current = element;
        if (typeof ref === 'function') ref(element);
        else if (ref !== null && ref !== undefined) ref.current = element;
      }}
      className={styles['history-edge']}
    >
      <div className={styles['history-edge-cell']}>{control}</div>
      {failed ? null : (
        // The failed line's room, unseen and out of reach (after the control: the edge's first button is its own).
        <div aria-hidden="true" inert className={styles['history-edge-sizer']}>
          <ErrorState compact title={t('code.agent.history.earlierFailed')} error={sizing} onRetry={noop} />
        </div>
      )}
    </div>
  );
}
