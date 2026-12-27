/**
 * The library's one copy-to-clipboard behaviour (CopyButton, CopyField, CodeBlock, MessageActions): the copy goes
 * through the UiProvider host's `copyText` (the app's one clipboard path) and starts inside the click (user
 * activation: Safari and WKWebView refuse a write after an await). The outcome is announced once (a failure
 * assertively) and shown for a moment (`state`), then the control returns to its own name.
 */
import { useEffect, useRef, useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { useAnnounce } from '../Announcer/useAnnounce.ts';
import { useUiHost } from '../UiProvider/host.ts';

/** How long the copied/failed state shows before the control returns to its own name. */
export const COPY_FEEDBACK_MS = 2000;

export type CopyState = 'idle' | 'copied' | 'failed';

export interface CopyFeedbackMessages {
  /** Announced after a copy (default "Copied"). */
  readonly copied?: CopyText;
  /** Announced when the clipboard refused (default "Couldn’t copy. Select it and copy it yourself."). */
  readonly failed?: CopyText;
}

export function useCopyFeedback(messages: CopyFeedbackMessages = {}): {
  readonly state: CopyState;
  /** Call it from the click handler itself. */
  readonly copy: (value: string) => void;
} {
  const host = useUiHost();
  const announce = useAnnounce();
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const copy = (value: string): void => {
    void host.copyText(value).then((copied) => {
      setState(copied ? 'copied' : 'failed');
      if (copied) announce(messages.copied ?? t('ui.copy.copied'));
      else announce(messages.failed ?? t('ui.copy.failed'), 'assertive');
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setState('idle');
      }, COPY_FEEDBACK_MS);
    });
  };
  return { state, copy };
}
