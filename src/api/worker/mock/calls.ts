/**
 * Calls' mock fragment and the call simulation: the others answer a moment after the user calls (one after another
 * in a group), the active speaker changes now and then, the last one out ends the call; an incoming call
 * (`simulateCall`, dev hook `window.__app.simulateCall()`) rings until it is answered, declined or missed. Every call
 * writes its log line in the conversation (a `call` part, `ongoing` then how it ended). There is no media server:
 * `call.signal` actions are not answered (the app's loopback transport plays the others, see
 * src/features/chat/calls/transport.ts), and the ICE server list is empty.
 */
import type {
  ApiError,
  Call,
  CallLogOutcome,
  CallMedia,
  CallMediaPatch,
  CallParticipant,
  callsApi,
  Id,
  Message,
  MessagePart,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { CALL_ERRORS, CALL_TIMING, INCOMING_CALL_FROM, MOCK_ICE_SERVERS } from '../../../mocks/calls.mock.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import { resolvePlaceholders } from '../../../mocks/placeholders.ts';
import { linkSignals, sleep } from '../delay.ts';
import { appendMessage, replaceMessage } from './append-message.ts';
import type { MockContext, MockFeature } from './context.ts';

interface RunningCall {
  call: Call;
  /** The call's log line in the conversation. */
  log: Message | undefined;
  readonly stop: AbortController;
}

const fail = (error: ApiError): never => {
  throw new ApiFailure(error.error);
};

export class CallSimulation {
  readonly #mock: MockContext;
  readonly #calls = new Map<Id, RunningCall>();

  constructor(mock: MockContext) {
    this.#mock = mock;
  }

  get(callId: Id): Call {
    return this.#calls.get(callId)?.call ?? fail(CALL_ERRORS.callNotFound);
  }

  /** The user calls everyone else in the conversation. */
  start(conversationId: Id, media: CallMedia): Call {
    const others = this.#others(conversationId);
    if (others.length === 0) fail(CALL_ERRORS.nobodyToCall);
    const call = this.#open(conversationId, media, MOCK_ME.id, [
      this.#participant(MOCK_ME.id, 'joined', media),
      ...others.map((personId) => this.#participant(personId, 'ringing', media)),
    ]);
    const running = this.#calls.get(call.id);
    if (running) void this.#answerInTurn(running, others).catch(() => undefined);
    return call;
  }

  /** Someone calls the user (dev hook): it rings until answered, declined or missed. */
  incoming(conversationId: Id | null, media: CallMedia): Call {
    let id = conversationId;
    if (id === null) {
      this.#mock.chat.ensure(resolvePlaceholders(INCOMING_CALL_FROM.conversation, this.#mock.placeholders));
      id = INCOMING_CALL_FROM.conversation.id;
    }
    const caller = this.#others(id)[0] ?? INCOMING_CALL_FROM.person.id;
    const call = this.#open(id, media, caller, [
      this.#participant(caller, 'joined', media),
      this.#participant(MOCK_ME.id, 'ringing', media),
      ...this.#others(id)
        .filter((personId) => personId !== caller)
        .map((personId) => this.#participant(personId, 'joined', media)),
    ]);
    this.#mock.realtime.push({ type: 'call.ringing', call });
    const running = this.#calls.get(call.id);
    if (running) void this.#missLater(running).catch(() => undefined);
    return call;
  }

  answer(callId: Id, camera: boolean): Call {
    const running = this.#running(callId);
    const now = this.#mock.iso();
    this.#update(running, {
      state: 'active',
      answeredAt: running.call.answeredAt ?? now,
      participants: running.call.participants.map((person) =>
        person.personId === MOCK_ME.id ? { ...person, state: 'joined', camera } : person,
      ),
    });
    void this.#speakers(running).catch(() => undefined);
    return running.call;
  }

  decline(callId: Id): Call {
    const running = this.#running(callId);
    this.#update(running, {
      participants: running.call.participants.map((person) =>
        person.personId === MOCK_ME.id ? { ...person, state: 'declined' } : person,
      ),
    });
    return this.#end(running, 'declined');
  }

  leave(callId: Id): Call {
    const running = this.#running(callId);
    const ringing = running.call.answeredAt === null;
    this.#update(running, {
      participants: running.call.participants.map((person) =>
        person.personId === MOCK_ME.id ? { ...person, state: 'left' } : person,
      ),
    });
    // The others' simulated selves leave with the user: the mock has nobody to keep the call going.
    return this.#end(running, ringing ? 'cancelled' : 'completed');
  }

  media(callId: Id, patch: CallMediaPatch): Call {
    const running = this.#running(callId);
    this.#update(running, {
      participants: running.call.participants.map((person) =>
        person.personId === MOCK_ME.id ? { ...person, ...patch } : person,
      ),
    });
    return running.call;
  }

  #open(conversationId: Id, media: CallMedia, callerId: Id, participants: CallParticipant[]): Call {
    const call: Call = {
      id: this.#mock.newId(),
      conversationId,
      media,
      state: 'ringing',
      callerId,
      participants,
      startedAt: this.#mock.iso(),
      answeredAt: null,
      endedAt: null,
      iceServers: MOCK_ICE_SERVERS,
    };
    const running: RunningCall = { call, log: undefined, stop: new AbortController() };
    this.#calls.set(call.id, running);
    running.log = appendMessage(this.#mock, conversationId, {
      role: 'user',
      author: { kind: 'user', id: callerId },
      content: '',
      parts: [this.#part(call, 'ongoing')],
    });
    return call;
  }

  async #answerInTurn(running: RunningCall, others: readonly Id[]): Promise<void> {
    const { signal, unlink } = linkSignals(running.stop.signal, this.#mock.realtime.lifetime);
    try {
      await sleep(this.#mock.latency(CALL_TIMING.answerMs), signal);
      for (const [index, personId] of others.entries()) {
        if (index > 0) await sleep(this.#mock.latency(CALL_TIMING.staggerMs), signal);
        this.#update(running, {
          state: 'active',
          answeredAt: running.call.answeredAt ?? this.#mock.iso(),
          participants: running.call.participants.map((person) =>
            person.personId === personId ? { ...person, state: 'joined' } : person,
          ),
        });
      }
    } finally {
      unlink();
    }
    await this.#speakers(running);
  }

  /** The others take turns speaking while the call is active. */
  async #speakers(running: RunningCall): Promise<void> {
    // Unpaced (tests at latency 0): nobody's turn would ever end, so nobody takes one.
    if (this.#mock.latency(CALL_TIMING.speakingMs) === 0) return;
    const { signal, unlink } = linkSignals(running.stop.signal, this.#mock.realtime.lifetime);
    try {
      for (let turn = 0; running.call.state === 'active'; turn += 1) {
        await sleep(this.#mock.latency(CALL_TIMING.speakingMs), signal);
        const joined = running.call.participants.filter(
          (person) => person.personId !== MOCK_ME.id && person.state === 'joined' && !person.muted,
        );
        const speaker = joined[turn % (joined.length + 1)];
        this.#mock.realtime.push({
          type: 'call.speaking',
          callId: running.call.id,
          personIds: speaker === undefined ? [] : [speaker.personId],
        });
      }
    } finally {
      unlink();
    }
  }

  async #missLater(running: RunningCall): Promise<void> {
    // Unpaced (tests at latency 0): it rings until answered or declined.
    if (this.#mock.latency(CALL_TIMING.ringMs) === 0) return;
    const { signal, unlink } = linkSignals(running.stop.signal, this.#mock.realtime.lifetime);
    try {
      await sleep(this.#mock.latency(CALL_TIMING.ringMs), signal);
      if (running.call.state === 'ringing') {
        this.#update(running, {
          participants: running.call.participants.map((person) =>
            person.personId === MOCK_ME.id ? { ...person, state: 'missed' } : person,
          ),
        });
        this.#end(running, 'missed');
      }
    } finally {
      unlink();
    }
  }

  #end(running: RunningCall, outcome: Exclude<CallLogOutcome, 'ongoing'>): Call {
    running.stop.abort();
    const endedAt = this.#mock.iso();
    running.call = { ...running.call, state: 'ended', endedAt };
    this.#mock.realtime.push({ type: 'call.ended', call: running.call });
    if (running.log !== undefined) {
      const log: Message = { ...running.log, parts: [this.#part(running.call, outcome)] };
      running.log = log;
      replaceMessage(this.#mock, log);
    }
    return running.call;
  }

  #part(call: Call, outcome: CallLogOutcome): MessagePart {
    const durationMs =
      outcome === 'completed' && call.answeredAt !== null && call.endedAt !== null
        ? Math.max(0, Date.parse(call.endedAt) - Date.parse(call.answeredAt))
        : undefined;
    return {
      type: 'call',
      callId: call.id,
      media: call.media,
      outcome,
      callerId: call.callerId,
      ...(durationMs === undefined ? {} : { durationMs }),
    };
  }

  #update(running: RunningCall, change: Partial<Call>): void {
    running.call = { ...running.call, ...change };
    this.#mock.realtime.push({ type: 'call.updated', call: running.call });
  }

  #running(callId: Id): RunningCall {
    const running = this.#calls.get(callId);
    if (running === undefined || running.call.state === 'ended') return fail(CALL_ERRORS.callNotFound);
    return running;
  }

  #participant(personId: Id, state: CallParticipant['state'], media: CallMedia): CallParticipant {
    return { personId, state, muted: false, camera: media === 'video', screen: false };
  }

  /** The conversation's people other than the user (users only: the assistant never takes calls). */
  #others(conversationId: Id): Id[] {
    const record = this.#mock.chat.conversations.get(conversationId);
    return (record?.participants ?? [])
      .filter((person) => person.kind === 'user' && person.id !== MOCK_ME.id)
      .map((person) => person.id);
  }
}

export const createCallsMock: MockFeature<typeof callsApi> = (mock) => {
  const variants = mock.data.endpoints;
  const calls = mock.calls;
  return {
    startCall: ({ path, body }, ctx) =>
      mock.mutation('startCall', path, ctx, variants.startCall, () => calls.start(path.conversationId, body.media)),
    getCall: ({ path }, ctx) =>
      mock.query('getCall', path.callId, path, ctx, variants.getCall, (mode) =>
        mode === 'empty' ? { ...calls.get(path.callId), participants: [] } : calls.get(path.callId),
      ),
    answerCall: ({ path, body }, ctx) =>
      mock.mutation('answerCall', path, ctx, variants.answerCall, () => calls.answer(path.callId, body.camera)),
    declineCall: ({ path }, ctx) =>
      mock.mutation('declineCall', path, ctx, variants.declineCall, () => calls.decline(path.callId)),
    leaveCall: ({ path }, ctx) =>
      mock.mutation('leaveCall', path, ctx, variants.leaveCall, () => calls.leave(path.callId)),
    updateCallMedia: ({ path, body }, ctx) =>
      mock.mutation('updateCallMedia', path, ctx, variants.updateCallMedia, () => calls.media(path.callId, body)),
  };
};
