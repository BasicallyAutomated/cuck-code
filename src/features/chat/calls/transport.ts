/**
 * How a call's media travels (capability `media.calls`). One interface, two implementations:
 *  - `createSfuTransport`: WebRTC to the backend's media server (an SFU) over one peer connection with the call's ICE
 *    servers. The negotiation goes through the signaling contract (src/api/contract/calls.ts): the client sends its
 *    offer and candidates as `call.signal` actions; the server answers, sends its candidates, and offers again when
 *    someone's tracks change. Remote tracks arrive grouped in MediaStreams whose ids the call's participants name
 *    (`streamId`, `screenStreamId`).
 *  - `createLoopbackTransport`: the mock's stand-in (there is no media server in mock mode). Everyone else who has
 *    their camera on is played from a local loopback of the user's own camera, sent through a pair of local peer
 *    connections (real encoding and decoding: what fake capture devices exercise in tests), video only, so the
 *    user never hears themselves.
 */
import type { Call, CallSignal, Id } from '../../../api/contract/index.ts';
import type { PlatformMedia } from '../../../platform/index.ts';

/** What a participant shows: their camera (and microphone) stream and their shared screen. */
export interface RemoteMedia {
  readonly camera: MediaStream | null;
  readonly screen: MediaStream | null;
}

export interface CallTransportEvents {
  /** The remote media changed (by person id). */
  readonly onRemote: (media: ReadonlyMap<Id, RemoteMedia>) => void;
  /** The connection failed for good (the call cannot continue). */
  readonly onFailed: () => void;
}

export interface CallTransport {
  /** Starts sending the user's media (`self`: the user's person id). */
  connect(call: Call, local: MediaStream, self: Id): void;
  /** The call changed (who is in it, their streams): the transport updates what it shows. */
  update(call: Call): void;
  /** A negotiation message from the server. */
  signal(signal: CallSignal): void;
  /** Starts (a stream) or stops (null) sending a shared screen. */
  setScreen(stream: MediaStream | null): void;
  close(): void;
}

// ── SFU ────────────────────────────────────────────────────────────────────────────────────────────

export function createSfuTransport(
  media: PlatformMedia,
  send: (callId: Id, signal: CallSignal) => void,
  events: CallTransportEvents,
): CallTransport {
  let peer: RTCPeerConnection | null = null;
  let call: Call | null = null;
  const streams = new Map<string, MediaStream>();
  let screenSenders: RTCRtpSender[] = [];

  const publish = (): void => {
    const current = call;
    if (current === null) return;
    const out = new Map<Id, RemoteMedia>();
    for (const person of current.participants) {
      const camera = person.streamId === undefined ? null : (streams.get(person.streamId) ?? null);
      const screen = person.screenStreamId === undefined ? null : (streams.get(person.screenStreamId) ?? null);
      if (camera !== null || screen !== null) out.set(person.personId, { camera, screen });
    }
    events.onRemote(out);
  };

  return {
    connect(next, local) {
      call = next;
      const connection = media.createPeerConnection({
        iceServers: next.iceServers.map((server) => ({
          urls: [...server.urls],
          ...(server.username === undefined ? {} : { username: server.username }),
          ...(server.credential === undefined ? {} : { credential: server.credential }),
        })),
      });
      peer = connection;
      for (const track of local.getTracks()) connection.addTrack(track, local);
      connection.addEventListener('negotiationneeded', () => {
        void (async () => {
          await connection.setLocalDescription();
          const sdp = connection.localDescription?.sdp;
          if (sdp !== undefined) send(next.id, { kind: 'offer', sdp });
        })().catch(() => {
          events.onFailed();
        });
      });
      connection.addEventListener('icecandidate', (event) => {
        if (event.candidate === null) return;
        send(next.id, {
          kind: 'ice',
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        });
      });
      connection.addEventListener('track', (event) => {
        for (const stream of event.streams) streams.set(stream.id, stream);
        publish();
      });
      connection.addEventListener('connectionstatechange', () => {
        if (connection.connectionState === 'failed') events.onFailed();
      });
    },
    update(next) {
      call = next;
      publish();
    },
    signal(signal) {
      const connection = peer;
      if (connection === null || call === null) return;
      const callId = call.id;
      void (async () => {
        if (signal.kind === 'ice') {
          await connection.addIceCandidate({
            candidate: signal.candidate,
            sdpMid: signal.sdpMid,
            sdpMLineIndex: signal.sdpMLineIndex,
          });
          return;
        }
        await connection.setRemoteDescription({ type: signal.kind, sdp: signal.sdp });
        if (signal.kind === 'offer') {
          await connection.setLocalDescription();
          const sdp = connection.localDescription?.sdp;
          if (sdp !== undefined) send(callId, { kind: 'answer', sdp });
        }
      })().catch(() => {
        events.onFailed();
      });
    },
    setScreen(stream) {
      const connection = peer;
      if (connection === null) return;
      for (const sender of screenSenders) connection.removeTrack(sender);
      screenSenders = stream === null ? [] : stream.getTracks().map((track) => connection.addTrack(track, stream));
    },
    close() {
      peer?.close();
      peer = null;
      call = null;
      streams.clear();
    },
  };
}

// ── loopback (mock) ─────────────────────────────────────────────────────────────────────────────────

export function createLoopbackTransport(media: PlatformMedia, events: CallTransportEvents): CallTransport {
  let call: Call | null = null;
  let me: Id | null = null;
  let echo: MediaStream | null = null;
  let pair: readonly [RTCPeerConnection, RTCPeerConnection] | null = null;

  const publish = (): void => {
    const out = new Map<Id, RemoteMedia>();
    for (const person of call?.participants ?? []) {
      if (person.personId === me || person.state !== 'joined' || !person.camera) continue;
      out.set(person.personId, { camera: echo, screen: null });
    }
    events.onRemote(out);
  };

  /** Sends the camera through two local peer connections; the far end's stream is the loopback. */
  const loop = async (local: MediaStream): Promise<void> => {
    const video = local.getVideoTracks();
    if (video.length === 0) return;
    try {
      const sender = media.createPeerConnection({ iceServers: [] });
      const receiver = media.createPeerConnection({ iceServers: [] });
      pair = [sender, receiver];
      sender.addEventListener('icecandidate', (event) => {
        if (event.candidate !== null) void receiver.addIceCandidate(event.candidate).catch(() => undefined);
      });
      receiver.addEventListener('icecandidate', (event) => {
        if (event.candidate !== null) void sender.addIceCandidate(event.candidate).catch(() => undefined);
      });
      receiver.addEventListener('track', (event) => {
        echo = event.streams[0] ?? new MediaStream([event.track]);
        publish();
      });
      for (const track of video) sender.addTrack(track, local);
      await sender.setLocalDescription();
      await receiver.setRemoteDescription(sender.localDescription ?? { type: 'offer' });
      await receiver.setLocalDescription();
      await sender.setRemoteDescription(receiver.localDescription ?? { type: 'answer' });
    } catch {
      // No peer connections (or they failed): show the camera itself, where the engine can make a stream of it.
      echo = typeof MediaStream === 'function' ? new MediaStream(video) : local;
      publish();
    }
  };

  return {
    connect(next, local, self) {
      call = next;
      me = self;
      void loop(local);
      publish();
    },
    update(next) {
      call = next;
      publish();
    },
    signal() {
      // The mock has no media server to negotiate with.
    },
    setScreen() {
      // Nobody else receives it in the mock: the user's own screen tile shows it.
    },
    close() {
      for (const connection of pair ?? []) connection.close();
      pair = null;
      echo = null;
      call = null;
    },
  };
}
