/**
 * Voice mode's mock fragment and conversation simulation. The mock has no speech-to-text or text-to-speech:
 *  - while microphone chunks of a segment arrive (`voice.audio` actions), it "hears" the next line of VOICE_HEARD
 *    a word per chunk (`voice.transcript`, the user's turn growing);
 *  - on `voice.commit` the user's turn is final and saved in the conversation; after a pause (`thinking`) the
 *    reply of VOICE_REPLIES is spoken word by word: the transcript grows, and each word's generated hum goes down
 *    as `voice.audio` PCM16 (`speaking`), paced like speech at the session's speed;
 *  - `voice.interrupt` stops the reply where it is (saved as said so far) and listens again; `voice.config` changes
 *    the voice and speed from the next word on.
 * Every event flows only over an open realtime connection, like the server's.
 * A chat's voice turn (`transcribeSpeech`) "hears" the next line of VOICE_TURN_HEARD per recording.
 * A session started for a chat on sessions (New chat names the projectless chat it started, one chat 17b/17d) saves its
 * turns in that session and answers its id; one for a chat-store conversation in it; for neither, a new conversation.
 */
import { codeApi, type Id, type RealtimeAction, type voiceApi, type VoiceSession } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { MOCK_ASSISTANT, MOCK_ME } from '../../../mocks/people.mock.ts';
import {
  speakWord,
  VOICE_CONVERSATION_TITLE,
  VOICE_ERRORS,
  VOICE_HEARD,
  VOICE_LIST,
  VOICE_OUTPUT,
  VOICE_PITCH,
  VOICE_REPLIES,
  VOICE_TIMING,
  VOICE_TURN_HEARD,
} from '../../../mocks/voice.mock.ts';
import { bytesToBase64 } from '../../../lib/base64.ts';
import { linkSignals, sleep } from '../delay.ts';
import { appendMessage } from './append-message.ts';
import type { MockContext, MockFeature } from './context.ts';

interface RunningSession {
  readonly session: VoiceSession;
  voiceId: Id;
  speed: number;
  /** Turns heard so far (picks the next line). */
  turn: number;
  /** Turns saved in the conversation. */
  saved: number;
  /** The segment being heard, and how many of its chunks arrived. */
  segment: number | null;
  chunks: number;
  userTurnId: Id | null;
  /** The reply being spoken (aborted on interrupt or end). */
  reply: AbortController | null;
}

const words = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '');

class VoiceSimulation {
  readonly #mock: MockContext;
  readonly #sessions = new Map<Id, RunningSession>();

  constructor(mock: MockContext) {
    this.#mock = mock;
    mock.realtime.onAction((action) => {
      this.#act(action);
    });
  }

  start(session: VoiceSession): void {
    this.#sessions.set(session.id, {
      session,
      voiceId: session.voiceId,
      speed: session.speed,
      turn: 0,
      saved: 0,
      segment: null,
      chunks: 0,
      userTurnId: null,
      reply: null,
    });
    this.#push({ type: 'voice.state', sessionId: session.id, state: 'listening' });
  }

  end(sessionId: Id): RunningSession | undefined {
    const running = this.#sessions.get(sessionId);
    running?.reply?.abort();
    this.#sessions.delete(sessionId);
    return running;
  }

  #act(action: RealtimeAction): void {
    switch (action.type) {
      case 'voice.audio': {
        const running = this.#sessions.get(action.sessionId);
        if (running) this.#hear(running, action.segment);
        return;
      }
      case 'voice.commit': {
        const running = this.#sessions.get(action.sessionId);
        if (running) this.#commit(running);
        return;
      }
      case 'voice.interrupt':
        this.#sessions.get(action.sessionId)?.reply?.abort();
        return;
      case 'voice.config': {
        const running = this.#sessions.get(action.sessionId);
        if (!running) return;
        running.voiceId = action.voiceId;
        running.speed = action.speed;
        return;
      }
      default:
        // Typing and calls are not voice mode's.
        return;
    }
  }

  /** One more chunk of the user's speech: one more word of the line it stands for. */
  #hear(running: RunningSession, segment: number): void {
    if (running.segment !== segment) {
      running.segment = segment;
      running.chunks = 0;
      running.userTurnId = this.#id();
    }
    running.chunks += 1;
    const line = words(VOICE_HEARD[running.turn % VOICE_HEARD.length] ?? '');
    this.#push({
      type: 'voice.transcript',
      sessionId: running.session.id,
      turnId: running.userTurnId ?? this.#id(),
      speaker: 'user',
      text: line.slice(0, Math.min(line.length, running.chunks)).join(' '),
      final: false,
    });
  }

  #commit(running: RunningSession): void {
    const turnId = running.userTurnId;
    running.segment = null;
    running.userTurnId = null;
    if (turnId === null || running.chunks === 0) return;
    running.chunks = 0;
    const heard = VOICE_HEARD[running.turn % VOICE_HEARD.length] ?? '';
    const reply = VOICE_REPLIES[running.turn % VOICE_REPLIES.length] ?? '';
    running.turn += 1;
    const sessionId = running.session.id;
    this.#push({ type: 'voice.transcript', sessionId, turnId, speaker: 'user', text: heard, final: true });
    this.#save(running, 'user', heard);
    running.reply?.abort();
    const controller = new AbortController();
    running.reply = controller;
    void this.#speak(running, reply, controller.signal).catch(() => undefined);
  }

  async #speak(running: RunningSession, reply: string, abort: AbortSignal): Promise<void> {
    const sessionId = running.session.id;
    const { signal, unlink } = linkSignals(abort, this.#mock.realtime.lifetime);
    const turnId = this.#id();
    const spoken: string[] = [];
    let seq = 0;
    try {
      this.#push({ type: 'voice.state', sessionId, state: 'thinking' });
      await sleep(this.#mock.latency(VOICE_TIMING.thinkMs), signal);
      this.#push({ type: 'voice.state', sessionId, state: 'speaking' });
      for (const word of words(reply)) {
        spoken.push(word);
        this.#push({
          type: 'voice.transcript',
          sessionId,
          turnId,
          speaker: 'assistant',
          text: spoken.join(' '),
          final: false,
        });
        const pcm = speakWord(
          word,
          VOICE_PITCH[running.voiceId] ?? VOICE_PITCH[VOICE_LIST.defaultVoiceId] ?? 0,
          running.speed,
        );
        this.#push({ type: 'voice.audio', sessionId, turnId, seq, data: bytesToBase64(pcm) });
        seq += 1;
        await sleep(this.#mock.latency((pcm.length / 2 / VOICE_OUTPUT.sampleRate) * 1000), signal);
      }
    } catch {
      // Interrupted (or the backend went away): what was said so far stands.
    } finally {
      unlink();
      if (spoken.length > 0 && this.#sessions.has(sessionId)) {
        this.#push({
          type: 'voice.transcript',
          sessionId,
          turnId,
          speaker: 'assistant',
          text: spoken.join(' '),
          final: true,
        });
        this.#save(running, 'assistant', spoken.join(' '));
      }
      if (running.reply?.signal === abort) running.reply = null;
      if (this.#sessions.has(sessionId)) this.#push({ type: 'voice.state', sessionId, state: 'listening' });
    }
  }

  #save(running: RunningSession, speaker: 'user' | 'assistant', text: string): void {
    const { conversationId } = running.session;
    // A chat on sessions: the turn is the session's (the code fragment was loaded when the session started).
    if (this.#mock.chat.conversations.get(conversationId) === undefined) {
      if (this.#mock.code?.appendChatTurn(conversationId, speaker, text) === true) running.saved += 1;
      return;
    }
    const saved = appendMessage(this.#mock, conversationId, {
      role: speaker,
      author: { kind: speaker, id: speaker === 'user' ? MOCK_ME.id : MOCK_ASSISTANT.id },
      content: text,
    });
    if (saved !== undefined) running.saved += 1;
  }

  #push(event: Parameters<MockContext['realtime']['push']>[0]): void {
    this.#mock.realtime.push(event);
  }

  #id(): Id {
    return this.#mock.newId();
  }
}

export const createVoiceMock: MockFeature<typeof voiceApi> = (mock) => {
  const simulation = new VoiceSimulation(mock);
  const variants = mock.data.endpoints;
  let heard = 0;

  return {
    listVoices: (_params, ctx) =>
      mock.query('listVoices', undefined, null, ctx, variants.listVoices, (mode) =>
        mode === 'empty' ? variants.listVoices.empty : VOICE_LIST,
      ),
    startVoiceSession: async ({ body }, ctx) => {
      const named = body.conversationId;
      // An id the chat store does not know may be a chat on sessions: the code fragment lends its workspace.
      const inStore = named !== undefined && mock.chat.conversations.get(named) !== undefined;
      if (named !== undefined && !inStore) await mock.need(codeApi);
      const onSessions = named !== undefined && !inStore && mock.code?.isChat(named) === true;
      return mock.mutation('startVoiceSession', null, ctx, variants.startVoiceSession, () => {
        let conversationId = body.conversationId;
        if (
          conversationId === undefined ||
          (!onSessions && mock.chat.conversations.get(conversationId) === undefined)
        ) {
          const at = mock.iso();
          const template = mock.data.endpoints.createConversation.success;
          conversationId = mock.newId();
          mock.chat.ensure({
            ...template,
            id: conversationId,
            title: VOICE_CONVERSATION_TITLE,
            createdAt: at,
            updatedAt: at,
          });
        }
        const session: VoiceSession = {
          ...variants.startVoiceSession.success,
          id: mock.newId(),
          conversationId,
          voiceId: body.voiceId ?? VOICE_LIST.defaultVoiceId,
          speed: body.speed,
          startedAt: mock.iso(),
        };
        simulation.start(session);
        return session;
      });
    },
    endVoiceSession: ({ path }, ctx) =>
      mock.mutation('endVoiceSession', path, ctx, variants.endVoiceSession, () => {
        const running = simulation.end(path.sessionId);
        if (running === undefined) throw new ApiFailure(VOICE_ERRORS.sessionNotFound.error);
        return { id: running.session.id, conversationId: running.session.conversationId, turns: running.saved };
      }),
    transcribeSpeech: (_params, ctx) =>
      mock.mutation('transcribeSpeech', null, ctx, variants.transcribeSpeech, () => {
        const text = VOICE_TURN_HEARD[heard % VOICE_TURN_HEARD.length] ?? '';
        heard += 1;
        return { kind: 'text', text };
      }),
  };
};
