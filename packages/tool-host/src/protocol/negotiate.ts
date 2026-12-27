/**
 * Negotiating what two peers may send each other (protocol 1.3; 1.5 adds the working-tree frames, ./worker-trees.ts). Two sides talk when their majors match
 * (./version.ts `isCompatible`); within a major, what one side may SEND is what both speak:
 *
 *  - the agreed version is the lower of the two minors (`agreedVersion`): a 1.3 hub and a 1.2 worker talk 1.2;
 *  - a frame or a report field added in a minor is sent only when the agreed minor has it (`FRAME_SINCE`), and a
 *    worker control frame only when the peer also ANNOUNCES it (`frames` in its hello or report), the way a tool is
 *    called only when the host announces it in `hello.tools`. A 1.3 peer that runs no screenshots announces none,
 *    and one without a runner announces no port frames (`port.open` / `port.data` / `port.end`, A2c.4): a hub never
 *    opens a forward on a worker that did not say it serves them, so an older 1.3 worker is refused cleanly. The
 *    terminal frames (`tty.*`, A3.6) are the same: a worker announces them only when it runs terminals for its
 *    sessions, and a hub opens one nowhere else.
 *
 * `checkPeerFrame` is the one check a sender runs before it writes a negotiated frame; it answers the refusal it would
 * give (`protocol_error` with `needs` and `peer` for a version too old, `unsupported` for an unannounced frame), never
 * throws. A receiver that is itself too old answers `protocol_error` (an unknown message type) as it always has.
 */
import { toolError, type ToolError } from './errors.ts';
import { formatVersion, parseVersion, TOOL_PROTOCOL_VERSION, type ProtocolVersion } from './version.ts';
import type { WorkerFrame13Type } from './worker-frames.ts';
import type { WorkerControlMessage } from './worker.ts';
import type { WorkerFrame15Type } from './worker-trees.ts';
import type { XferFrameType } from './worker-xfer.ts';

/** The control frames by the minor that added them (major 1). */
export const FRAME_SINCE = {
  'session.open': 2,
  'session.close': 2,
  ack: 2,
  resume: 2,
  transfer: 2,
  'transfer.result': 2,
  'screen.capture': 3,
  'screen.capture.result': 3,
  'lane.clone': 3,
  'lane.push': 3,
  'lane.result': 3,
  'port.open': 3,
  'port.data': 3,
  'port.end': 3,
  'tty.open': 3,
  'tty.input': 3,
  'tty.resize': 3,
  'tty.output': 3,
  'tty.exit': 3,
  // Transfer in frames (./worker-xfer.ts, L.20): announced together, or a relayed lease cannot sync.
  'xfer.chunk': 3,
  'xfer.ack': 3,
  'xfer.end': 3,
  'xfer.fail': 3,
  // Working trees on devices (./worker-trees.ts, protocol 1.5): each announced by a peer that serves it.
  'tree.inventory': 5,
  'tree.create': 5,
  'tree.sync': 5,
  'tree.push': 5,
  'tree.wipe': 5,
  'tree.result': 5,
} as const satisfies Readonly<
  Record<WorkerControlMessage['type'] | WorkerFrame13Type | XferFrameType | WorkerFrame15Type, number>
>;

export type NegotiatedFrame = keyof typeof FRAME_SINCE;

/** The 1.3 frames a peer announces it serves; a frame from a lower minor needs no announcement. */
export const FRAMES_ADDED_IN_1_3 = (Object.keys(FRAME_SINCE) as NegotiatedFrame[]).filter(
  (frame) => FRAME_SINCE[frame] === 3,
) as readonly (WorkerFrame13Type | XferFrameType)[];

/** The 1.5 frames (working trees, ./worker-trees.ts): each sent only to a peer that speaks 1.5 and announces it. */
export const FRAMES_ADDED_IN_1_5 = (Object.keys(FRAME_SINCE) as NegotiatedFrame[]).filter(
  (frame) => FRAME_SINCE[frame] === 5,
) as readonly WorkerFrame15Type[];

/** What a sender knows of its peer: the version it said, and the negotiated frames it announced (absent: none). */
export interface PeerProtocol {
  readonly protocol: string;
  readonly frames?: readonly string[];
}

/** The version two peers speak: same major, the lower minor; null when they cannot talk (or one is malformed). */
export function agreedVersion(peer: string, ours: ProtocolVersion = TOOL_PROTOCOL_VERSION): ProtocolVersion | null {
  const theirs = parseVersion(peer);
  if (theirs?.major !== ours.major) return null;
  return { major: ours.major, minor: Math.min(theirs.minor, ours.minor) };
}

/**
 * Whether `frame` may go to `peer`; null when it may, else the refusal. `since` is the table to read (tests pass a
 * mutated one to prove the check reads it).
 */
export function checkPeerFrame(
  frame: NegotiatedFrame,
  peer: PeerProtocol,
  ours: ProtocolVersion = TOOL_PROTOCOL_VERSION,
  since: Readonly<Record<NegotiatedFrame, number>> = FRAME_SINCE,
): ToolError | null {
  const agreed = agreedVersion(peer.protocol, ours);
  const needs = { major: ours.major, minor: since[frame] };
  if (agreed === null || agreed.minor < needs.minor) {
    return toolError(
      'protocol_error',
      `${frame} needs protocol ${formatVersion(needs)}; the peer speaks ${peer.protocol}`,
      {
        needs: formatVersion(needs),
        peer: peer.protocol,
      },
    );
  }
  if (needs.minor >= 3 && !(peer.frames ?? []).includes(frame)) {
    return toolError('unsupported', `the peer does not announce ${frame}`, { frame });
  }
  return null;
}

/** Whether an optional `hello` / `sys.stats` field added in `minor` may be sent to a peer speaking `peer`. */
export function peerHasMinor(peer: string, minor: number, ours: ProtocolVersion = TOOL_PROTOCOL_VERSION): boolean {
  const agreed = agreedVersion(peer, ours);
  return agreed !== null && agreed.minor >= minor;
}
