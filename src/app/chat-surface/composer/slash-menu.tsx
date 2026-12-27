/**
 * "/" in a chat composer opens ONE list (one-chat step 7, owner decision D3): the commands this chat offers (the one
 * command table's, ./commands.ts: `/model`, `/mode`, `/prompt`…, in the person's naming style, each with what it
 * does) and, under them, the saved prompts (config/capabilities.ts › chat.promptInsert). What follows the "/" filters
 * both: a command by its alias in either style, a prompt by its title. Picking a command puts `/alias ` in the field
 * (the person adds its text and sends), and Enter on a command typed out whole runs it; picking a prompt puts its text in place of the "/query". `/prompt <title>`
 * sent from the field does the same with the first saved prompt whose title has those words (`promptFor`).
 *
 * The prompts are fetched the first time a "/" is typed (`listPrompts`, then cached) and filtered on the device; a
 * chat that offers no commands and has no prompts leaves "/" as plain text. Focus never leaves the field (the list
 * is its `aria-activedescendant`). The composer spreads `fieldProps`, routes `onChange` / `onKeyDown` through it and
 * renders `popup`.
 */
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { ApiClient } from '../../../api/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useNamingStyle } from '../../personalize/naming-style.ts';
import { useServices } from '../../services.ts';
import { useCaretAnchor, type PromptCandidate } from '@cuckcode/ui';
import { commands as registry, type CommandId } from '@cuckcode/ui/commands';
import { applyPrompt, findSlashQuery, PromptSuggest, usePromptSuggest } from '@cuckcode/chat-ui';
import { chatCommandOf, type ChatCommandName } from './commands.ts';

type SlashQuery = NonNullable<ReturnType<typeof findSlashQuery>>;

/** Most rows listed at once. */
const MAX_ROWS = 10;
/** Characters of a prompt's text shown under its title. */
const PREVIEW_CHARS = 90;
/** A command row's id (prompt ids are the library's). */
const COMMAND_ROW = 'command:';

/** The saved prompts: fetched the first time "/" is typed, filtered on the device (the Chat tab's cache key). */
export function promptsQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: ['chat', 'agent', 'prompts'] as const,
    queryFn: ({ signal }) => api.listPrompts({}, { signal }),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export interface SlashMenuOptions {
  /** "/" opens the list here (not in a messenger conversation). */
  readonly active: boolean;
  /** The commands this chat offers (./commands.ts › offeredCommands). */
  readonly offered: ReadonlySet<ChatCommandName>;
  readonly draft: string;
  readonly setDraft: (text: string) => void;
  readonly textAreaRef: RefObject<HTMLTextAreaElement | null>;
}

export interface SlashMenu {
  /** Call after the draft changed (the caret is read from the field). */
  readonly onChange: (value: string) => void;
  /** Call first in the field's onKeyDown: true when it handled the key. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Spread on the field while the list is open (undefined otherwise). */
  readonly fieldProps: ReturnType<typeof usePromptSuggest>['fieldProps'] | undefined;
  readonly popup: ReactNode;
  /** `/prompt <words>`: the text of the first saved prompt whose title has them, or null (none, or not loaded yet). */
  readonly promptFor: (words: string) => string | null;
}

const preview = (body: string): string => {
  const line = body.replace(/\s+/gu, ' ').trim();
  return line.length > PREVIEW_CHARS ? `${line.slice(0, PREVIEW_CHARS - 1)}…` : line;
};

/** The registry's commands a chat offers on the composer, in registry order. */
const offeredDefinitions = (offered: ReadonlySet<ChatCommandName>) =>
  registry.forSurface('composer').filter((definition) => {
    const name = chatCommandOf(definition.id);
    return name !== undefined && offered.has(name) && (name !== 'prompt' || CAPABILITIES.chat.promptInsert);
  });

export function useSlashMenu({ active, offered, draft, setDraft, textAreaRef }: SlashMenuOptions): SlashMenu {
  const t = useCopy() as unknown as (key: string) => string;
  const { api } = useServices();
  const style = useNamingStyle();
  const [slash, setSlash] = useState<SlashQuery | null>(null);
  const [requested, setRequested] = useState(false);
  const withPrompts = CAPABILITIES.chat.promptInsert;
  const query = useQuery({ ...promptsQueryOptions(api), enabled: withPrompts && requested });
  const caret = useCaretAnchor(textAreaRef);
  const prompts = query.data?.prompts;
  const definitions = useMemo(() => offeredDefinitions(offered), [offered]);

  const candidates = useMemo((): PromptCandidate[] => {
    if (slash === null) return [];
    const words = slash.query.toLocaleLowerCase();
    const commandRows = definitions
      .filter((definition) => Object.values(definition.aliases).some((alias) => alias.startsWith(words)))
      .map((definition) => ({
        id: `${COMMAND_ROW}${definition.id}`,
        title: `/${definition.aliases[style]}`,
        preview: t(`commands.${definition.descriptionKey}.${style}`),
      }));
    const promptRows = (prompts ?? [])
      .filter((prompt) => prompt.title.toLocaleLowerCase().includes(words))
      .map((prompt) => ({ id: prompt.id, title: prompt.title, preview: preview(prompt.body) }));
    return [...commandRows, ...promptRows].slice(0, MAX_ROWS);
  }, [slash, prompts, definitions, style, t]);

  // Open while there are rows, or while the prompts load; nothing to offer leaves "/" as plain text.
  const loading = withPrompts && requested && query.isPending;
  const open = active && slash !== null && (candidates.length > 0 || loading);

  const put = (text: string, caretAt?: number): void => {
    setDraft(text);
    setSlash(null);
    requestAnimationFrame(() => {
      const at = caretAt ?? text.length;
      textAreaRef.current?.setSelectionRange(at, at);
    });
  };
  const pick = (candidate: PromptCandidate): void => {
    if (slash === null) return;
    if (candidate.id.startsWith(COMMAND_ROW)) {
      const id = candidate.id.slice(COMMAND_ROW.length) as CommandId;
      const alias = registry.aliasFor(id, style) ?? '';
      const next = applyPrompt(draft, slash, `/${alias} `);
      put(next.text, next.caret);
      return;
    }
    const body = prompts?.find((prompt) => prompt.id === candidate.id)?.body;
    if (body === undefined) return;
    const next = applyPrompt(draft, slash, body);
    put(next.text, next.caret);
  };
  const controller = usePromptSuggest({
    open,
    candidates,
    onSelect: pick,
    onClose: () => {
      setSlash(null);
    },
  });

  return {
    onChange: (value) => {
      if (!active) return;
      const found = findSlashQuery(value, textAreaRef.current?.selectionEnd ?? value.length);
      setSlash(found);
      if (found !== null && !requested) setRequested(true);
    },
    onKeyDown: (event) => {
      if (!open) return false;
      // Enter on a command typed out whole (`/stop`) runs it: the list steps aside rather than putting it in again.
      const whole =
        event.key === 'Enter' &&
        definitions.some((definition) => Object.values(definition.aliases).includes(slash.query.toLocaleLowerCase()));
      if (whole) {
        setSlash(null);
        return false;
      }
      return controller.onKeyDown(event);
    },
    fieldProps: open ? controller.fieldProps : undefined,
    popup:
      active && slash !== null ? (
        <PromptSuggest
          open={open}
          candidates={candidates}
          activeIndex={controller.activeIndex}
          listId={controller.listId}
          onSelect={pick}
          onClose={() => {
            setSlash(null);
          }}
          anchor={caret}
          loading={loading}
        />
      ) : null,
    promptFor: (words) => {
      const wanted = words.trim().toLocaleLowerCase();
      if (wanted === '') return null;
      return prompts?.find((prompt) => prompt.title.toLocaleLowerCase().includes(wanted))?.body ?? null;
    },
  };
}
