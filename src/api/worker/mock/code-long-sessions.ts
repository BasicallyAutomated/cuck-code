/**
 * The mock's two big sessions (src/mocks/code/long-sessions.ts), made the first time one is asked for by id, and the
 * re-attach to the running one's reply: what a page that opens it mid-reply receives, the way the engine sends it
 * (server/features/sessions/service.ts › `replyEvents`).
 *
 *  - `snapshot` (the page asks for it, `SendCodeMessageRequest.snapshot`): the reply as it stands in one
 *    `message.created`, the stretch of words still open sent again whole (its words then stream on into its document),
 *    the latest activity, then the reply's later events as they come;
 *  - otherwise (an older page): every event since the reply began, as fast as the link carries them (`REPLAY_BYTES_PER_MS`,
 *    a quick Wi-Fi), then the later ones.
 *
 * Later events come one per `TAIL_MS` (a reply that keeps working); the reply completes when its script ends. Stop
 * stops it for good. The deltas go to the stretches' documents through `ReplyTextDocs`, as the HTTP backend does.
 */
import type {
  CodeSession,
  Message,
  SendCodeMessageRequest,
  StreamEvent,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../contract/index.ts';
import {
  foldReply,
  LONG_SESSION_TITLES,
  longSessionKind,
  runningMessages,
  runningReplyScript,
  RUNNING_BACKLOG,
  savedMessages,
  type LongSessionKind,
  type ReplyScript,
} from '../../../mocks/code/long-sessions.ts';
import type { DeltaSink } from '../backend.ts';
import { sleep } from '../delay.ts';
import { ReplyTextDocs } from '../reply-text-docs.ts';

/** How often the running reply sends its next event, once a page has caught up with it. */
export const TAIL_MS = 250;
/** How fast a replay reaches the page: 25 MB a second (a quick Wi-Fi; a phone over the internet is slower). */
export const REPLAY_BYTES_PER_MS = 25_000;
/** A replay yields to the page after about this many bytes (what one read of the response body carries). */
const REPLAY_CHUNK_BYTES = 64 * 1024;

export interface RunningFixture {
  readonly script: ReplyScript;
  /** Events it had sent when it was made (the backlog), plus one per `TAIL_MS` a page follows. */
  sent: number;
  /** Stopped or completed: the reply as it ended (listed with the session's turns from then on). */
  ended: Message | null;
}

export interface LongSession {
  readonly session: CodeSession;
  readonly messages: Message[];
  readonly running: RunningFixture | null;
}

/** The fixture `id` names, as a session of `projectId` (null: no fixture has that id). */
export function longSession(id: string, projectId: string, projectless: boolean, now: string): LongSession | null {
  const kind: LongSessionKind | null = longSessionKind(id);
  if (kind === null) return null;
  const running = kind === 'running' ? { script: runningReplyScript(id), sent: RUNNING_BACKLOG, ended: null } : null;
  const messages = savedMessages(id, kind);
  const session: CodeSession = {
    id,
    projectId,
    title: LONG_SESSION_TITLES[kind],
    permissionMode: 'ask',
    toolHost: 'server',
    toolsets: projectless ? [] : ['files', 'commands', 'git', 'tests'],
    status: running === null ? 'idle' : 'running',
    rules: { edits: false, commands: [], tools: [] },
    messageCount: messages.length + (running === null ? 0 : 2),
    createdAt: messages[0]?.createdAt ?? now,
    updatedAt: now,
    ...(running === null ? {} : { answeringReplyId: running.script.runKey }),
    ...(projectless ? { projectless: true } : {}),
  };
  return { session, messages, running };
}

/** The running fixture's messages after its saved ones: the reply so far, or as it ended. */
export function runningListed(sessionId: string, fixture: RunningFixture): readonly Message[] {
  const [user, reply] = runningMessages(sessionId, fixture.script, fixture.sent);
  return [user, fixture.ended ?? reply];
}

export interface RunningStreamContext {
  readonly signal: AbortSignal;
  readonly onEvent: (event: StreamLifecycleEvent) => void;
  readonly stopped: () => boolean;
  readonly latency: (ms: number) => number;
}

/** About how many bytes an event is on the wire (its texts, plus the envelope). */
function sizeOf(event: StreamEvent): number {
  if (event.type === 'message.delta') return event.delta.length + 90;
  if (event.type === 'message.part') {
    const part = event.part;
    return 120 + (part.type === 'thinking' || part.type === 'text' ? part.text.length : 200);
  }
  return 160;
}

/** A page re-attaching to the running fixture's reply: its events until it ends, stops or the page leaves. */
export async function streamRunning(
  sessionId: string,
  fixture: RunningFixture,
  request: Pick<SendCodeMessageRequest, 'snapshot'>,
  ctx: RunningStreamContext,
  deltaSink: DeltaSink,
  onEnded: (message: Message) => void,
): Promise<StreamOutcome> {
  const { script } = fixture;
  const docId = script.runKey;
  const texts = new ReplyTextDocs(docId, deltaSink);
  const [, standing] = runningMessages(sessionId, script, request.snapshot === true ? fixture.sent : 0);
  const relay = (event: StreamEvent): void => {
    switch (event.type) {
      case 'message.created':
        deltaSink({ type: 'stream.open', docId, initialText: event.message.content });
        ctx.onEvent(event);
        return;
      case 'message.delta':
        texts.append(event.seq, event.delta);
        return;
      case 'message.part':
        texts.part(event.index, event.part);
        ctx.onEvent(event);
        return;
      default:
        ctx.onEvent(event);
    }
  };
  const end = (status: 'complete' | 'stopped'): StreamOutcome => {
    const [, reply] = runningMessages(sessionId, script, fixture.sent);
    const message: Message = { ...reply, status };
    texts.end(status, message.parts);
    deltaSink({ type: 'stream.end', docId, status, content: '' });
    ctx.onEvent({ type: status === 'complete' ? 'message.completed' : 'message.stopped', message });
    fixture.ended = message;
    onEnded(message);
    return status === 'complete' ? { kind: 'completed', message } : { kind: 'stopped', message };
  };
  let from = 0;
  relay({ type: 'message.created', message: standing });
  if (request.snapshot === true) {
    // The reply as it stands: the open stretch's words go on into its own document, then what it is doing now.
    const folded = foldReply(script, fixture.sent);
    const open = folded.openText === null ? undefined : folded.parts[folded.openText];
    if (folded.openText !== null && open !== undefined)
      relay({ type: 'message.part', messageId: docId, index: folded.openText, part: open });
    if (folded.activity !== null) relay({ type: 'message.activity', messageId: docId, activity: folded.activity });
    from = fixture.sent;
  }
  try {
    // An older page: every event since the reply began, as fast as the link carries them.
    let chunk = 0;
    for (let at = from; at < fixture.sent; at++) {
      const event = script.event(at);
      relay(event);
      chunk += sizeOf(event);
      if (chunk >= REPLAY_CHUNK_BYTES) {
        await sleep(Math.max(1, ctx.latency(chunk / REPLAY_BYTES_PER_MS)), ctx.signal);
        chunk = 0;
      }
    }
    // Then the reply's later events, as it makes them.
    for (let at = fixture.sent; at < script.length; at++) {
      await sleep(ctx.latency(TAIL_MS), ctx.signal);
      if (at === fixture.sent) fixture.sent += 1;
      relay(script.event(at));
    }
    return end('complete');
  } catch (error) {
    if (ctx.stopped()) return end('stopped');
    throw error;
  }
}
