/**
 * What the server learns from (A1b.4's wiring), and what it never does. Two kinds of conversation are this server's
 * own: a coding session (its turns) and an assistant chat (its messages). Everything else is excluded here, before
 * anything is read:
 *
 *  - a temporary chat ("never used for memory", src/api/contract/conversations.ts) and every messenger conversation
 *    (direct, group, channel: other people's words; the design's "private Drill Down messages");
 *  - the agent session behind an assistant chat (../../chat/agent.ts): the chat is the source, under its own rules;
 *  - a source that is not in the job's organisation, or has no person;
 *  - any other source kind (files, pages, tool results reach memory only as what a person said about them).
 *
 * The loader reads AS the source's person (./read-as.ts: their row-level-security transaction) and names the
 * organisation in every query: a job for someone who cannot see the conversation reads nothing (`SourceUnreadable`).
 * It returns only what came after the last pass (`since`), as plain text the extractor gets between delimiters:
 * the person's words, the agent's words, the tools it used and, for the calls that FAILED, the error and the retry
 * that worked (./tool-lines.ts; never a tool's output). The machines those calls named come with it (id and name),
 * so a note about one computer anchors to that machine. A chat that ran as an agent (../../chat/agent.ts) adds its
 * agent session's tool lines to the chat's own messages.
 */
import {
  areaFromEvidence,
  type Anchor,
  type ExclusionPort,
  type LearningSource,
  type SourceContent,
  type SourceMachine,
} from '@cuckcode/memory';
import type { Turn } from '@cuckcode/agent-runtime';
import { sql, type Kysely } from 'kysely';
import { SecretNames } from '../../../core/secrets/text-scan.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import type { AppServices } from '../../../core/module.ts';
import { moduleRuns } from '../../../core/running-modules.ts';
import { chatDb } from '../../chat/repo.ts';
import { personalizationFor } from '../../settings/module.ts';
import { sessionsDb } from '../../sessions/store.ts';
import { confirmedAreasOf, scopingAreaFor } from '../../code/areas/repo.ts';
import { ownArea, turnPaths } from '../areas.ts';
import { readAs } from './read-as.ts';
import { turnTools } from './tool-lines.ts';

/** The most text one pass sends (the newest part wins: what was said last is what a pass is for). */
export const MAX_SOURCE_CHARS = 24_000;

/** The source cannot be read as its person, or has nothing new: the job ends without learning, and says why. */
export class SourceUnreadable extends Error {
  readonly reason: 'not-visible' | 'nothing-new';
  constructor(reason: SourceUnreadable['reason'], message: string) {
    super(message);
    this.name = 'SourceUnreadable';
    this.reason = reason;
  }
}

/** The organisation's exclusions over the system handle (flags only: no content is read here). */
export function serverExclusions(
  db: Kysely<CoreTables>,
  orgId: string,
  /** The app, to ask whether the settings module (the account's memory switch) runs; without it the switch is not read. */
  services?: AppServices,
): ExclusionPort {
  return {
    async excluded(source) {
      if (source.personId === null) return 'a source without a person is never learned from';
      switch (source.kind) {
        case 'session': {
          const row = await sessionsDb(db)
            .selectFrom('agent_sessions')
            .select(['id', 'temporary', 'use_memory'])
            .where('id', '=', source.id)
            .where('org_id', '=', orgId)
            .executeTakeFirst();
          if (row === undefined) return 'no such session in this organisation';
          // A Chat-tab chat's settings ride on its session (../../sessions/turn-context.ts): the chat's own rule.
          if (row.temporary) return 'temporary chats are never learned from';
          if (!row.use_memory) return 'this chat does not use memory';
          // An assistant chat's agent (../../chat/agent.ts) is learned from through its chat, under the chat's own
          // rules (a temporary chat never, a chat with memory off never): never as a session of its own.
          if (services === undefined || moduleRuns(services, 'chat')) {
            const chat = await chatDb(db)
              .selectFrom('chat_conversations')
              .select('id')
              .where('agent_session_id', '=', source.id)
              .executeTakeFirst();
            if (chat !== undefined) return "a chat's agent is learned from through its chat";
          }
          return null;
        }
        case 'conversation': {
          const row = await chatDb(db)
            .selectFrom('chat_conversations')
            .select(['kind', 'temporary', 'use_memory'])
            .where('id', '=', source.id)
            .where('org_id', '=', orgId)
            .executeTakeFirst();
          if (row === undefined) return 'no such conversation in this organisation';
          if (row.temporary) return 'temporary chats are never learned from';
          if (!row.use_memory) return 'this chat does not use memory';
          if (
            services !== undefined &&
            moduleRuns(services, 'settings') &&
            !(await personalizationFor(db, source.personId)).useMemory
          ) {
            return 'memory is off for this account';
          }
          if (row.kind !== 'assistant') return `${row.kind} conversations are never learned from`;
          return null;
        }
        default:
          return `${source.kind} sources are learned from only through a session or a chat`;
      }
    },
  };
}

export interface LoadedSource {
  readonly content: SourceContent;
  /** The newest moment the content covers (the next pass starts after it). */
  readonly through: Date;
  /** The project a session works in (its blocks apply to the extractor; its anchor is available). */
  readonly projectId: string | null;
}

const tail = (text: string): string =>
  text.length <= MAX_SOURCE_CHARS ? text : `…${text.slice(text.length - MAX_SOURCE_CHARS)}`;

const latestOf = (dates: readonly Date[]): Date => new Date(Math.max(...dates.map((date) => date.getTime())));

const personAnchor = (personId: string): Anchor => ({ kind: 'person', id: personId });

/** What a turn said: the person's message, the agent's words, the tools it used, and its failed calls and fixes. */
function turnText(
  turn: Turn,
  names: SecretNames,
): { readonly text: string; readonly tools: readonly string[]; readonly machineIds: readonly string[] } {
  const words: string[] = [];
  for (const step of turn.steps) {
    if (step.kind === 'model' && step.text.trim() !== '') words.push(step.text.trim());
  }
  const calls = turnTools(turn, names);
  const used = calls.tools.length === 0 ? '' : `\n(used tools: ${calls.tools.join(', ')})`;
  const lines = calls.lines.length === 0 ? '' : `\n${calls.lines.join('\n')}`;
  return {
    text: `Person: ${turn.input.trim()}\nAgent: ${words.join('\n')}${used}${lines}`,
    tools: calls.tools,
    machineIds: calls.machineIds,
  };
}

/** The machines among `ids` that exist here, with their names (an id a model made up names no machine). */
async function machinesNamed(db: Kysely<CoreTables>, ids: readonly string[]): Promise<readonly SourceMachine[]> {
  const unique = [...new Set(ids)].filter((id) => id.length >= 3 && id.length <= 60);
  if (unique.length === 0) return [];
  try {
    const rows = await sql<{ id: string; name: string }>`select id, name from machines
      where id in (${sql.join(unique)}) and revoked_at is null order by id`.execute(db);
    return rows.rows.map((row) => ({ id: row.id, name: row.name }));
  } catch {
    // A build without the machines module has no table: nothing anchors to a machine.
    return [];
  }
}

async function loadSession(
  db: Kysely<CoreTables>,
  orgId: string,
  source: LearningSource & { readonly personId: string },
  since: Date | null,
): Promise<LoadedSource> {
  const sessions = sessionsDb(db);
  const session = await sessions
    .selectFrom('agent_sessions')
    .select(['id', 'project_id', 'title', 'focus_path', 'area_id', 'focus_source'])
    .where('id', '=', source.id)
    .where('org_id', '=', orgId)
    // Checked again where the content is read: a session made temporary or memory-off since stays unread.
    .where('temporary', '=', false)
    .where('use_memory', '=', true)
    .executeTakeFirst();
  if (session === undefined) throw new SourceUnreadable('not-visible', 'the session is not visible to its person');
  let turns = sessions
    .selectFrom('agent_turns')
    .select(['turn', 'updated_at'])
    .where('session_id', '=', session.id)
    .where('rewound_at', 'is', null)
    .where('status', '=', 'done');
  if (since !== null) turns = turns.where('updated_at', '>', since);
  const rows = await turns.orderBy('started_at').orderBy('id').execute();
  if (rows.length === 0) throw new SourceUnreadable('nothing-new', 'no finished turn since the last pass');
  const names = new SecretNames();
  const parts = rows.map((row) => turnText(row.turn as Turn, names));
  const machines = await machinesNamed(
    db,
    parts.flatMap((part) => part.machineIds),
  );
  // Project notes take the area the turns' tool calls touched, else the session's focus area (../areas.ts), unless
  // the server only suggested that focus: then the evidence alone decides (cross-cutting notes stay area-null).
  const areas = (await confirmedAreasOf(db, session.project_id)).filter((area) => !area.promoted);
  const focusArea =
    session.focus_source === 'suggested'
      ? null
      : (ownArea(areas, { focusPath: session.focus_path, areaId: session.area_id })?.path ?? null);
  const area = areaFromEvidence(
    rows.flatMap((row) => turnPaths(row.turn as Turn)),
    focusArea,
    (path) => scopingAreaFor(areas, path)?.path ?? null,
  );
  return {
    content: {
      text: tail(parts.map((part) => part.text).join('\n\n')),
      anchors: {
        person: personAnchor(source.personId),
        project: { kind: 'project', id: session.project_id },
        // A session is its person's alone: nothing it says becomes visible to the whole organisation.
        organization: null,
      },
      toolNames: [...new Set(parts.flatMap((part) => part.tools))],
      label: `the coding session "${session.title}"`,
      machines,
      area,
    },
    through: latestOf(rows.map((row) => row.updated_at)),
    projectId: session.project_id,
  };
}

async function loadConversation(
  db: Kysely<CoreTables>,
  orgId: string,
  source: LearningSource & { readonly personId: string },
  since: Date | null,
): Promise<LoadedSource> {
  const chat = chatDb(db);
  const conversation = await chat
    .selectFrom('chat_conversations')
    .select(['id', 'title', 'updated_at', 'agent_session_id'])
    .where('id', '=', source.id)
    .where('org_id', '=', orgId)
    // Checked again where the content is read: a chat made temporary between the check and the read stays unread.
    .where('kind', '=', 'assistant')
    .where('temporary', '=', false)
    .where('use_memory', '=', true)
    .executeTakeFirst();
  if (conversation === undefined)
    throw new SourceUnreadable('not-visible', 'the conversation is not visible to its person');
  let messages = chat
    .selectFrom('chat_messages')
    .select(['role', 'content', 'created_at'])
    .where('conversation_id', '=', conversation.id)
    .where('on_path', '=', true)
    .where('status', '=', 'complete')
    .where('deleted_at', 'is', null);
  if (since !== null) messages = messages.where('created_at', '>', since);
  const rows = await messages.orderBy('position').execute();
  if (rows.length === 0) throw new SourceUnreadable('nothing-new', 'no message since the last pass');
  // A chat that runs as an agent: its replies' tool calls are its agent session's turns (their failures and fixes).
  const calls = await agentToolLines(db, conversation.agent_session_id, since);
  const machines = await machinesNamed(db, calls.machineIds);
  return {
    content: {
      text: tail(
        [
          ...rows.map((row) => `${row.role === 'user' ? 'Person' : 'Assistant'}: ${row.content.trim()}`),
          ...(calls.lines.length === 0 ? [] : [`(the assistant's tool calls)\n${calls.lines.join('\n')}`]),
        ].join('\n\n'),
      ),
      // A chat with the assistant is its person's: what it teaches is about them (and about their machines).
      anchors: { person: personAnchor(source.personId), project: null, organization: null },
      toolNames: calls.tools,
      label: `the chat "${conversation.title}"`,
      machines,
    },
    // The conversation's own time too: a pass covers it, so the sweep does not pick an unchanged chat again.
    through: latestOf([conversation.updated_at, ...rows.map((row) => row.created_at)]),
    projectId: null,
  };
}

/** The tool lines of a chat's agent session since the last pass (none when the chat never ran as an agent). */
async function agentToolLines(
  db: Kysely<CoreTables>,
  sessionId: string | null,
  since: Date | null,
): Promise<{
  readonly lines: readonly string[];
  readonly tools: readonly string[];
  readonly machineIds: readonly string[];
}> {
  if (sessionId === null) return { lines: [], tools: [], machineIds: [] };
  let turns = sessionsDb(db)
    .selectFrom('agent_turns')
    .select(['turn'])
    .where('session_id', '=', sessionId)
    .where('rewound_at', 'is', null)
    .where('status', '=', 'done');
  if (since !== null) turns = turns.where('updated_at', '>', since);
  const names = new SecretNames();
  const parts = (await turns.orderBy('started_at').orderBy('id').execute()).map((row) =>
    turnTools(row.turn as Turn, names),
  );
  return {
    lines: parts.flatMap((part) => part.lines),
    tools: [...new Set(parts.flatMap((part) => part.tools))],
    machineIds: parts.flatMap((part) => part.machineIds),
  };
}

/** Reads `source` as its person (null person: refused before this, by the exclusions). */
export function loadSource(
  services: AppServices,
  orgId: string,
  source: LearningSource,
  since: Date | null,
): Promise<LoadedSource> {
  const personId = source.personId;
  if (personId === null) throw new SourceUnreadable('not-visible', 'a source without a person');
  const owned = { ...source, personId };
  return readAs(services, { userId: personId, orgId }, (db) =>
    source.kind === 'session'
      ? loadSession(db, orgId, owned, since)
      : source.kind === 'conversation'
        ? loadConversation(db, orgId, owned, since)
        : Promise.reject(new SourceUnreadable('not-visible', `no loader for ${source.kind} sources`)),
  );
}
