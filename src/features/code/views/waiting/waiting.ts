/**
 * What "waiting for you" is made of, without React: the first thing that waits, its one-line command, how long it has
 * waited, whether the reviewer is still deciding, and the "(!)" mark a tab title carries while something waits.
 */
import type { FileEditPart, PermissionRequestPart } from '../../../../api/contract/index.ts';
import { t } from '../../../../copy/index.ts';
import { pendingParts, agentParts, type AgentState } from '../../state/agent.ts';

/** The longest command line the status line shows. */
export const LINE_MAX = 140;

/** The mark a tab title carries while something waits for the person. */
export const WAITING_MARK = '(!) ';

export type WaitingItem = PermissionRequestPart | FileEditPart;

/** Everything that waits for the person, oldest first. */
export const waitingItems = (state: AgentState): WaitingItem[] => pendingParts(state);

/** One line of a command: whitespace collapsed, cut at LINE_MAX with an ellipsis. */
export function oneLine(text: string, max = LINE_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** What the status line names for an item: a command line, or the file an edit changes. */
export const itemTarget = (item: WaitingItem): string => oneLine(item.type === 'file_edit' ? item.path : item.target);

/** "42s", "3m 05s", "1h 02m": how long it has waited. */
export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return t('code.agent.waiting.durationS', { s: total });
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, '0');
  if (minutes < 60) return t('code.agent.waiting.durationMS', { m: minutes, s: seconds });
  return t('code.agent.waiting.durationHM', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') });
}

/**
 * Whether Auto mode's reviewer is deciding right now: the session runs in `auto`, a command waits for a verdict
 * (status `pending`) and no card has reached the person yet. The reviewer has up to 20 s; until then the screen
 * used to say nothing.
 */
export function reviewerChecking(state: AgentState): boolean {
  if (!state.running || state.session?.permissionMode !== 'auto') return false;
  if (waitingItems(state).length > 0) return false;
  const last = state.messages.at(-1);
  return last !== undefined && agentParts(last).some((part) => part.type === 'command' && part.status === 'pending');
}

/** The title with the waiting mark (once). */
export const markTitle = (title: string): string =>
  title.startsWith(WAITING_MARK) ? title : `${WAITING_MARK}${title}`;

/** The title without the waiting mark. */
export const unmarkTitle = (title: string): string =>
  title.startsWith(WAITING_MARK) ? title.slice(WAITING_MARK.length) : title;

/** Scrolls the waiting card into view (the desk's approval card, the phone's). */
export function revealWaitingCard(root: ParentNode = document): void {
  root
    .querySelector('[data-ui="approval-card"][data-status="pending"], [data-ui="phone-approval"]')
    ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
