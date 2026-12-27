/**
 * One command table for every chat composer (one-chat step 7, owner decision D3). A message that names a command of
 * the registry (`@cuckcode/ui/commands`: `/stop`, `/safeword`, `/mode plan`; AgentComposer reads it) goes to the
 * chat's handler for it instead of being sent. A chat offers a command by giving its handler, and only then: the
 * table is the registry filtered by what this chat can do, so a command it does not offer is sent as a message, as
 * the person typed it, never run half-way. Every composer offers `/stop` (its Stop button's own handler).
 *
 * Before, each surface had its own switch (the desk's nine commands, a projectless chat's four, the phone's two), so
 * `/stop` on the phone went out as text.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { CommandInvocation } from '@cuckcode/ui/commands';

/**
 * What a chat does for each command it offers; true when it ran (the field clears), false: it goes as a message, and
 * text (`/prompt`): it ran and the field holds that text now.
 */
export interface ChatCommandHandlers {
  /** `/stop`: stops the running reply (always offered: the composer's Stop). */
  readonly stop?: () => void;
  /** `/compact [focus]`. */
  readonly compact?: (text: string) => boolean;
  /** `/clear`: a fresh conversation in the same chat, the earlier messages kept behind a divider. */
  readonly clear?: () => boolean;
  /** `/model [name]`. */
  readonly model?: (text: string) => boolean;
  /** `/effort [level]`. */
  readonly effort?: (text: string) => boolean;
  /** `/mode <mode>`. */
  readonly mode?: (text: string) => boolean;
  /** `/plan [goal]` and `/plan-done`. */
  readonly plan?: (invocation: CommandInvocation) => boolean;
  /** `/init`. */
  readonly init?: (invocation: CommandInvocation) => boolean;
  /** `/loop …`. */
  readonly loop?: (text: string) => boolean;
  /** `/checkpoint rewind`. */
  readonly checkpoint?: (text: string) => boolean;
  /** `/prompt [title]`: a saved prompt's text for the field (./slash-menu.tsx › promptFor). */
  readonly prompt?: (text: string) => string | boolean;
}

export type ChatCommandName = keyof ChatCommandHandlers;

/** The registry's ids each chat command answers to. */
const BY_ID: Readonly<Record<string, ChatCommandName>> = {
  'run.stop': 'stop',
  'session.compact': 'compact',
  'session.clear': 'clear',
  'model.select': 'model',
  'model.effort': 'effort',
  'mode.select': 'mode',
  'plan.start': 'plan',
  'plan.close': 'plan',
  'project.init': 'init',
  'loop.run': 'loop',
  'checkpoint.manage': 'checkpoint',
  'prompt.insert': 'prompt',
};

/** The chat command `id` (a registry id) is, if any. */
export const chatCommandOf = (id: string): ChatCommandName | undefined => BY_ID[id];

/** The commands a chat offers: the ones it has a handler for. */
export const offeredCommands = (handlers: ChatCommandHandlers): ReadonlySet<ChatCommandName> =>
  new Set((Object.keys(handlers) as ChatCommandName[]).filter((name) => typeof handlers[name] === 'function'));

/**
 * Runs `invocation` on the chat's handler; false when the chat does not offer it, or the handler declined; text: the
 * field's new words.
 */
export function runChatCommand(invocation: CommandInvocation, handlers: ChatCommandHandlers): boolean | string {
  const text = invocation.text;
  switch (chatCommandOf(invocation.id)) {
    case 'stop':
      if (handlers.stop === undefined) return false;
      handlers.stop();
      return true;
    case 'compact':
      return handlers.compact?.(text.trim()) ?? false;
    case 'clear':
      return handlers.clear?.() ?? false;
    case 'model':
      return handlers.model?.(text) ?? false;
    case 'effort':
      return handlers.effort?.(text) ?? false;
    case 'mode':
      return handlers.mode?.(text) ?? false;
    case 'plan':
      return handlers.plan?.(invocation) ?? false;
    case 'init':
      return handlers.init?.(invocation) ?? false;
    case 'loop':
      return handlers.loop?.(text) ?? false;
    case 'checkpoint':
      return handlers.checkpoint?.(text) ?? false;
    case 'prompt':
      return handlers.prompt?.(text) ?? false;
    case undefined:
      return false;
  }
}

/**
 * The composer's `onCommand` over the table: a stable function that reads the latest handlers at the keypress (they
 * may change every render). `fallback` takes what the table does not run (a host's own, not yet in the table).
 */
export function useChatCommands(
  handlers: ChatCommandHandlers,
  fallback?: (invocation: CommandInvocation) => boolean,
): (invocation: CommandInvocation) => boolean | string {
  const latest = useRef({ handlers, fallback });
  useEffect(() => {
    latest.current = { handlers, fallback };
  });
  return useCallback((invocation: CommandInvocation) => {
    const ran = runChatCommand(invocation, latest.current.handlers);
    return ran === false ? (latest.current.fallback?.(invocation) ?? false) : ran;
  }, []);
}
