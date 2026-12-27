/**
 * Help's overlays live in the URL, over whatever page is showing (src/app/url-overlay.ts): a link or a reload
 * reopens them and Back closes them.
 *  - `?help` the help center's home, `?help=topic:<category>` one topic, `?help=<article>` one article;
 *  - `?feedback` the feedback form (`?feedback=<category>` preselects a kind: Contact support uses `other`);
 *  - `?whatsNew` the release notes.
 */
import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useUrlOverlay } from '../url-overlay.ts';

export const HELP_PARAM = 'help';
export const FEEDBACK_PARAM = 'feedback';
export const WHATS_NEW_PARAM = 'whatsNew';

const TOPIC_PREFIX = 'topic:';

/** What the help panel shows. */
export type HelpView =
  | { readonly kind: 'home' }
  | { readonly kind: 'topic'; readonly id: string }
  | { readonly kind: 'article'; readonly id: string };

export function parseHelpView(value: string): HelpView {
  if (value === '') return { kind: 'home' };
  if (value.startsWith(TOPIC_PREFIX)) return { kind: 'topic', id: value.slice(TOPIC_PREFIX.length) };
  return { kind: 'article', id: value };
}

export function helpViewValue(view: HelpView): string {
  return view.kind === 'home' ? '' : view.kind === 'topic' ? `${TOPIC_PREFIX}${view.id}` : view.id;
}

export interface HelpPanelControl {
  /** Null while the panel is closed. */
  readonly view: HelpView | null;
  /** Opens the panel on `view`, or steps to it when the panel is open. */
  readonly show: (view?: HelpView) => void;
  readonly close: () => void;
}

export function useHelpPanel(): HelpPanelControl {
  const overlay = useUrlOverlay(HELP_PARAM);
  const { value, open, close } = overlay;
  return useMemo(
    () => ({
      view: value === null ? null : parseHelpView(value),
      show: (view: HelpView = { kind: 'home' }) => {
        open(helpViewValue(view));
      },
      close,
    }),
    [value, open, close],
  );
}

export interface FeedbackDialogControl {
  readonly open: boolean;
  /** The preselected kind ('' for none). */
  readonly preset: string;
  readonly show: (preset?: string) => void;
  readonly close: () => void;
}

export function useFeedbackDialog(): FeedbackDialogControl {
  const { value, open, close } = useUrlOverlay(FEEDBACK_PARAM);
  return useMemo(
    () => ({
      open: value !== null,
      preset: value ?? '',
      show: (preset = '') => {
        open(preset);
      },
      close,
    }),
    [value, open, close],
  );
}

export interface WhatsNewDialogControl {
  readonly open: boolean;
  readonly show: () => void;
  readonly close: () => void;
}

export function useWhatsNewDialog(): WhatsNewDialogControl {
  const { value, open, close } = useUrlOverlay(WHATS_NEW_PARAM);
  return useMemo(
    () => ({
      open: value !== null,
      show: () => {
        open('');
      },
      close,
    }),
    [value, open, close],
  );
}

/**
 * Opens one of help's overlays INSTEAD of the overlay on screen (the help panel, the settings dialog), in one step:
 * one modal at a time, and Back returns to the page (the left overlay's history entry is replaced).
 */
export function useOpenInstead(): (param: string, value?: string, leave?: readonly string[]) => void {
  const location = useLocation();
  const navigate = useNavigate();
  return useCallback(
    (param, value = '', leave = [HELP_PARAM]) => {
      const params = new URLSearchParams(location.search);
      const replace = leave.some((name) => params.has(name));
      for (const name of leave) params.delete(name);
      params.set(param, value);
      void navigate({ pathname: location.pathname, search: `?${params.toString()}`, hash: location.hash }, { replace });
    },
    [location, navigate],
  );
}
