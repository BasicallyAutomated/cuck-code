/**
 * The chat's harnesses as the Harness menu and Convert harness read them (src/api/contract/chat-harnesses.ts;
 * 2026-11-29): ONE list, from the server, so a harness added later shows up in both
 * without touching either. Pure rules, tested on their own:
 *
 *  - `chatHarnessOf`: which harness the chat runs on now (the runs-on answer's `harness`, else read from its engine for
 *    an older server), and the one a pick made while a reply runs will put it on.
 *  - `convertTargets`: each harness with whether it can be picked: the current one is shown as such; one that cannot
 *    answer here says why in the server's own words (no account, not installed, not built); a chat that runs on
 *    another computer or with its tools on an SSH machine is moved from the Session tab instead.
 */
import { queryOptions } from '@tanstack/react-query';
import {
  CHAT_HARNESS_IDS,
  type ChatHarness,
  type ChatHarnessCarry,
  type ChatHarnessId,
  type CodeSessionEngine,
  type CodeSessionRunsOn,
  type SetCodeSessionRunsOnRequest,
} from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import type { ComposerAccent } from '@cuckcode/ui';

export const CHAT_HARNESSES_KEY = ['chat-harnesses'] as const;

/** The list, read again after half a minute (an install or a sign-in elsewhere shows soon). */
export const chatHarnessesQuery = (api: Pick<ApiClient, 'listChatHarnesses'>) =>
  queryOptions({
    queryKey: CHAT_HARNESSES_KEY,
    queryFn: ({ signal }) => api.listChatHarnesses({ signal }),
    staleTime: 30_000,
    retry: false,
  });

/**
 * The chat's harness now, by the runs-on answer's engine (what answers its turns): Claude Code, another harness, or a
 * refusal of one; this app's agent answering because the chat's Claude account is out (`ranOut`) is still a Claude
 * Code chat. The answer's `harness` field only names a refusal an older server left unnamed.
 */
export function chatHarnessOf(runsOn: Pick<CodeSessionRunsOn, 'engine' | 'harness'>): ChatHarnessId {
  if (runsOn.engine.kind === 'claude-code') return 'claude-code';
  if (runsOn.engine.kind === 'harness') return runsOn.engine.harness;
  if (runsOn.engine.kind === 'refused') return runsOn.engine.harness ?? runsOn.harness ?? 'claude-code';
  return runsOn.engine.ranOut === undefined ? 'cuck-code' : 'claude-code';
}

/** Each harness's composer outline (2026-12-20); this app's own agent keeps the plain one. */
const ACCENTS: Readonly<Record<ChatHarnessId, ComposerAccent | undefined>> = {
  'cuck-code': undefined,
  'claude-code': 'ember',
  codex: 'moss',
  opencode: 'sky',
};

/**
 * The composer's outline for what answers the chat (2026-12-20): by `chatHarnessOf`, so a Claude Code chat its out-of-usage account hands to this app's agent
 * stays orange, and a refused pick shows the harness picked. No answer yet (the page loading): no colour, not a guess.
 */
export function harnessAccent(engine: CodeSessionEngine | undefined): ComposerAccent | undefined {
  return engine === undefined ? undefined : ACCENTS[chatHarnessOf({ engine })];
}

/** The harness a pick made while a reply runs will put the chat on (null: nothing waits). */
export function pendingHarnessOf(runsOn: Pick<CodeSessionRunsOn, 'pending'>): ChatHarnessId | null {
  const pending = runsOn.pending;
  if (pending === undefined) return null;
  if (pending.harness !== undefined) return pending.harness;
  if (pending.claudeCode !== undefined) return pending.claudeCode ? 'claude-code' : 'cuck-code';
  return null;
}

/** Why a harness cannot be picked now. */
export type ConvertRefusal =
  /** The chat runs on another computer or its tools on an SSH machine: it moves from the Session tab. */
  | { readonly kind: 'elsewhere' }
  /** The harness cannot answer here: the server's own words. */
  | { readonly kind: 'unavailable'; readonly detail: string };

export interface ConvertTarget {
  readonly harness: ChatHarness;
  readonly state: 'current' | 'available' | 'refused';
  readonly refusal: ConvertRefusal | null;
}

/** A placeholder entry for a harness the list did not name (an older server): offered only as the current one. */
export function placeholderHarness(id: ChatHarnessId, name: string): ChatHarness {
  return {
    id,
    name,
    description: '',
    signIn: [],
    install: null,
    accounts: [],
    availability: { state: 'available' },
    models: [],
    carries: [],
  };
}

/**
 * Each harness of `list` in CHAT_HARNESS_IDS order, with whether it can be picked. `here`: the chat's turns run on this
 * computer with its tools here (a peer's engine or an SSH machine moves from the Session tab instead).
 */
export function convertTargets(
  list: readonly ChatHarness[],
  current: ChatHarnessId,
  here: boolean,
): readonly ConvertTarget[] {
  const byId = new Map(list.map((harness) => [harness.id, harness]));
  return CHAT_HARNESS_IDS.flatMap((id): ConvertTarget[] => {
    const harness = byId.get(id);
    if (harness === undefined) return [];
    if (id === current) return [{ harness, state: 'current', refusal: null }];
    if (!here) return [{ harness, state: 'refused', refusal: { kind: 'elsewhere' } }];
    if (harness.availability.state === 'unavailable')
      return [{ harness, state: 'refused', refusal: { kind: 'unavailable', detail: harness.availability.detail } }];
    return [{ harness, state: 'available', refusal: null }];
  });
}

/** The first harness the chat can be converted to (the dialog's preselection), or null. */
export const firstAvailable = (targets: readonly ConvertTarget[]): ChatHarnessId | null =>
  targets.find((target) => target.state === 'available')?.harness.id ?? null;

/** What a conversion into `harness` takes along, in a fixed order. */
const CARRY_ORDER: readonly ChatHarnessCarry[] = ['conversation', 'memory', 'files', 'tools', 'resume'];
export const carriesOf = (harness: ChatHarness): readonly ChatHarnessCarry[] =>
  CARRY_ORDER.filter((carry) => harness.carries.includes(carry));

/**
 * Whether the conversation itself is carried (the per-session "Carry the conversation" switch): only into a harness
 * that takes it, and only with the switch on. This app's agent reads the whole transcript anyway.
 */
export const carriesConversation = (harness: ChatHarness, carryOn: boolean): boolean =>
  harness.id === 'cuck-code' || (carryOn && harness.carries.includes('conversation'));

/**
 * The runs-on request that puts the chat on `harness`: the built-in two by the Claude Code switch (which every server
 * takes), a registered one by its id.
 */
export function runsOnRequestFor(harness: ChatHarnessId): SetCodeSessionRunsOnRequest {
  if (harness === 'cuck-code') return { peer: null, claudeCode: false };
  if (harness === 'claude-code') return { peer: null, claudeCode: true };
  return { peer: null, harness };
}

/**
 * A chat whose agent session does not exist yet (the Chat tab's assistant chat before its first reply, or before it is
 * created): the harness it will start on, and what a pick does there (start its session and put it on the harness, or
 * hold the pick until the chat exists). The Harness menu and Convert harness offer the same list for it.
 */
export interface UnstartedHarness {
  readonly harness: ChatHarnessId;
  readonly onPick: (harness: ChatHarnessId) => Promise<void>;
}
