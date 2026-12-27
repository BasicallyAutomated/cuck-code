/**
 * Settings › Governance › Web search: the draft the form edits and the request it saves (pure, so the rules are
 * tested without a render). The UI's default provider is SearXNG, and SearXNG is off until an address is entered, so
 * a fresh install saving with no address saves `none`.
 */
import type {
  UpdateWebSearchSettingRequest,
  WebSearchProviderKind,
  WebSearchSettingView,
} from '../../api/contract/index.ts';

export const WEB_SEARCH_CHOICES = [
  'none',
  'searxng',
  'brave',
  'autohub',
] as const satisfies readonly WebSearchProviderKind[];

export interface WebSearchDraft {
  readonly provider: WebSearchProviderKind;
  readonly url: string;
  /** A new Brave key typed; empty keeps the saved one. */
  readonly key: string;
  readonly clearKey: boolean;
}

export function webSearchDraftOf(view: WebSearchSettingView): WebSearchDraft {
  return {
    // A fresh install shows SearXNG chosen (its address empty = off), not "None".
    provider: view.source === 'default' ? 'searxng' : view.provider,
    url: view.searxngUrl ?? '',
    key: '',
    clearKey: false,
  };
}

export const isHttpUrl = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { protocol } = new URL(value);
  return protocol === 'http:' || protocol === 'https:';
};

/** What is wrong with the draft, as a copy key suffix, or null. */
export function webSearchProblem(draft: WebSearchDraft): 'searxng.invalid' | null {
  if (draft.provider !== 'searxng') return null;
  const url = draft.url.trim();
  return url === '' || isHttpUrl(url) ? null : 'searxng.invalid';
}

export function webSearchRequest(draft: WebSearchDraft): UpdateWebSearchSettingRequest {
  const url = draft.url.trim();
  // SearXNG with no address is off, never a saved half-choice.
  const provider = draft.provider === 'searxng' && url === '' ? 'none' : draft.provider;
  return {
    provider,
    searxngUrl: url === '' ? null : url,
    ...(draft.clearKey ? { braveKey: null } : draft.key.trim() === '' ? {} : { braveKey: draft.key.trim() }),
  };
}

export function webSearchChanged(draft: WebSearchDraft, view: WebSearchSettingView): boolean {
  const base = webSearchDraftOf(view);
  return draft.provider !== base.provider || draft.url.trim() !== base.url || draft.key.trim() !== '' || draft.clearKey;
}
