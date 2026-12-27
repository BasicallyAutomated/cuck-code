/**
 * Chat UI store (Zustand, vanilla): composer drafts per conversation. Also, for this session only: the message being
 * edited per conversation (its text is a draft under `editDraftKey`, never persisted) and the chosen model.
 *
 * Drafts live in the ONE draft store every composer uses (src/app/chat-surface/composer/drafts.ts: bounded, aged,
 * written debounced and when the page hides), under `chat:<conversation>`. `drafts` and `setDraft` here are a
 * read-through slice of it, kept for one release so the Chat tab's callers and its stored drafts carry over: drafts
 * stored under the old STORAGE_KEYS.drafts are taken in once (where the one store has none) and that key is removed.
 * Drafts are user content: never logged.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import {
  adoptDrafts,
  draftsUnder,
  flushDrafts,
  setDraft as setStoredDraft,
  subscribeDrafts,
} from '../../../app/chat-surface/composer/drafts.ts';
import { readVersioned, type SafeStorage } from '../../../lib/storage.ts';

/** Draft key of the not-yet-created conversation (/chat). Conversation ids never start with '#'. */
export const NEW_CHAT_DRAFT = '#new';

const EDIT_DRAFT_PREFIX = '#edit:';

/** Draft key of the message being edited in a conversation (session only: never persisted). */
export const editDraftKey = (conversationId: string): string => `${EDIT_DRAFT_PREFIX}${conversationId}`;

const CHAT_DRAFT_PREFIX = 'chat:';

/** Where a conversation's draft lives in the one draft store. */
export const chatDraftKey = (key: string): string => `${CHAT_DRAFT_PREFIX}${key}`;

/** The drafts stored by this store's earlier releases (STORAGE_KEYS.drafts). */
const LEGACY_DRAFTS_VERSION = 1;

export interface ChatUiState {
  readonly drafts: Readonly<Record<string, string>>;
  /** Per conversation: the slot of the user message being edited (`CAPABILITIES.chat.editing`). */
  readonly editing: Readonly<Record<string, string>>;
  /** The model the user chose (`CAPABILITIES.chat.modelPicker`); null = the server's default. */
  readonly modelId: string | null;
  readonly setDraft: (key: string, text: string) => void;
  /** Starts editing `slot` with `text`, or (null) stops editing; the edit draft follows. */
  readonly setEditing: (conversationId: string, edit: { readonly slot: string; readonly text: string } | null) => void;
  /** null: back to the server's default (New chat's Auto). */
  readonly setModel: (modelId: string | null) => void;
}

export type ChatUiStore = StoreApi<ChatUiState>;

/**
 * Puts text into a draft without losing what the user typed there (a shared text, ../share.ts): the draft is
 * `restored` when nothing else is there, otherwise both, the restored text first, separated by a blank line.
 */
export function mergeDraft(current: string, restored: string): string {
  if (current.trim() === '') return restored;
  if (restored.trim() === '' || current === restored) return current;
  return `${restored}\n\n${current}`;
}

function isDraftMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((text) => typeof text === 'string')
  );
}

export interface ChatUiStoreHandle {
  readonly store: ChatUiStore;
  /** Writes pending drafts now (page hide, tests). */
  flush(): void;
  dispose(): void;
}

export function createChatUiStore(storage: SafeStorage): ChatUiStoreHandle {
  const legacy = readVersioned(STORAGE_KEYS.drafts, {
    version: LEGACY_DRAFTS_VERSION,
    validate: isDraftMap,
    fallback: {},
    storage,
  });
  adoptDrafts(Object.entries(legacy).map(([key, text]) => [chatDraftKey(key), text] as const));
  storage.remove(STORAGE_KEYS.drafts);
  const isEditKey = (key: string): boolean => key.startsWith(EDIT_DRAFT_PREFIX);
  /** The stored drafts, with this session's edit drafts (never stored) over them. */
  const withEdits = (drafts: Readonly<Record<string, string>>): Readonly<Record<string, string>> => {
    const next: Record<string, string> = { ...draftsUnder(CHAT_DRAFT_PREFIX) };
    for (const [key, text] of Object.entries(drafts)) if (isEditKey(key)) next[key] = text;
    return next;
  };
  const store = createStore<ChatUiState>()((set, get) => ({
    drafts: withEdits({}),
    editing: {},
    modelId: null,
    setDraft(key, text) {
      const drafts = get().drafts;
      if ((drafts[key] ?? '') === text) return;
      // The one store tells this slice (subscribeDrafts below); an edit draft is this session's only.
      if (!isEditKey(key)) {
        setStoredDraft(chatDraftKey(key), text);
        return;
      }
      const next: Record<string, string> = { ...drafts };
      if (text === '') Reflect.deleteProperty(next, key);
      else next[key] = text;
      set({ drafts: next });
    },
    setEditing(conversationId, edit) {
      const { editing, drafts } = get();
      const nextEditing: Record<string, string> = { ...editing };
      const nextDrafts: Record<string, string> = { ...drafts };
      const key = editDraftKey(conversationId);
      if (edit === null) {
        if (editing[conversationId] === undefined && drafts[key] === undefined) return;
        Reflect.deleteProperty(nextEditing, conversationId);
        Reflect.deleteProperty(nextDrafts, key);
      } else {
        nextEditing[conversationId] = edit.slot;
        nextDrafts[key] = edit.text;
      }
      set({ editing: nextEditing, drafts: nextDrafts });
    },
    setModel(modelId) {
      if (get().modelId !== modelId) set({ modelId });
    },
  }));

  const unsubscribe = subscribeDrafts(() => {
    const { drafts } = store.getState();
    const next = withEdits(drafts);
    const keys = Object.keys(next);
    const same = keys.length === Object.keys(drafts).length && keys.every((key) => drafts[key] === next[key]);
    if (!same) store.setState({ drafts: next });
  });

  return {
    store,
    flush: flushDrafts,
    dispose() {
      flushDrafts();
      unsubscribe();
    },
  };
}
