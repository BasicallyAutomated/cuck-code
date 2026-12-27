/**
 * The app link's version rule (hub API 2.0), used by both sides at pairing, at every handshake and on the stream's
 * `hello`. 2.0 is a new wire (the app pairs by device key, not a server by bearer), so ANY 1.x is refused: a 1.x hub
 * runs the archived server-mode plugin (pairing a server, OIDC, delegations), which this app does not speak.
 *
 *  - `<major>.<minor>`; another major is incompatible either way;
 *  - the other side speaking a NEWER minor than ours is refused by us only when we are the one that must serve its
 *    additions; here both directions are symmetric and minors only add, so a newer minor is accepted and each side
 *    uses only the capabilities both offer (the handshake's intersection).
 */
import type { AppLinkApiVersionString, AppLinkCapability } from './wire.ts';

/**
 * The app-link API this package speaks.
 *
 *   2.0  pairing by one-time code + device key, signed requests, the stream down, sequenced batches up, transfers
 *   2.1  the link as a full remote (P.3, P.4): `api.call`, `events.subscribe`, the typed session, machine, test-run,
 *        task and job ops; the L.20 lease contract; capabilities `api`, `events`, `hubMachines`, `leases`
 *   2.2  parity with the app's own Code tab: a turn's model (or `auto`), effort and context over the link
 *        (`turnOptions`), the crew's live card (`crewEvents`), typing into and sizing a terminal the hub opened
 *        (`terminalInput`), and main-turn Auto routing over the routing ladder (`routing`)
 *   2.3  AutoHUB's AI tools and SQL views for a session (`hubTools`), proposals the person approves, and staged Front
 *        Pages publishes the person confirms (`stagedPublish`)
 *   2.4  off-LAN workers through the hub (`hubWorkerTunnel`, ./worker-tunnel.ts)
 *   2.5  parent by request on the crew's card (`crewWorkers`): a node's `worker` (named model, rounds, escalation,
 *        tokens) and the list's `workerSpend`
 *   2.6  the owner's AutoHUB credentials for the app's agents, by name (`hubCredentials`, ./hub-credentials.ts)
 *   2.7  hub-offered machines carry their hostname, OS and LAN addresses (`hubMachines`, optional fields)
 *   2.8  the app's own web UI inside AutoHUB (`hostedUi`, ./hosted-ui.ts): hub-opened page tunnels into the page door
 *   2.9  a running shell command's output as it arrives (`sshOutputStream`, `lease.sshOutput`, ./leases.ts)
 *   2.10 previews inside AutoHUB (`hostedPreviews`, ./hosted-ui.ts): a preview's capability path over a page tunnel
 *   2.11 who a page is for (accounts phase 4a): a page tunnel's open carries the hub's `viewer` (./worker-tunnel.ts ›
 *        AppLinkPageViewer, ./hosted-ui.ts › HOSTED_VIEWER_LINK_VERSION); the app answers as that person
 *   2.12 the hub's directory (accounts phase 5c, `hubDirectory`, ./hub-directory.ts): its businesses and the people of
 *        each, down as `directory`; the app keeps an organisation per business and an account per person from it
 */
export const APP_LINK_API_VERSION: AppLinkApiVersionString = '2.12';

export type AppLinkIncompatibility = 'malformed' | 'major';

export type AppLinkCompatibility =
  { readonly ok: true } | { readonly ok: false; readonly reason: AppLinkIncompatibility; readonly theirs: string };

const API = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

function parts(value: string): readonly [number, number] | null {
  const match = API.exec(value);
  return match === null ? null : [Number(match[1]), Number(match[2])];
}

/** Whether the other side's API version can talk to ours (a 1.x is `major`). */
export function appLinkCompatibility(theirs: unknown, ours: string = APP_LINK_API_VERSION): AppLinkCompatibility {
  const text = typeof theirs === 'string' ? theirs : '';
  const their = parts(text);
  const own = parts(ours);
  if (their === null || own === null) return { ok: false, reason: 'malformed', theirs: text };
  if (their[0] !== own[0]) return { ok: false, reason: 'major', theirs: text };
  return { ok: true };
}

/**
 * Whether a peer speaking `version` has what arrived in `since` (same major, its minor or a newer one). A malformed
 * version, or another major, never has it: a feature a version brings is used only when the peer said it speaks it.
 */
export function appLinkSpeaks(version: unknown, since: string): boolean {
  const their = parts(typeof version === 'string' ? version : '');
  const needed = parts(since);
  return their !== null && needed !== null && their[0] === needed[0] && their[1] >= needed[1];
}

/** What the link uses: the capabilities both sides offer, in the canonical order. */
export function agreedCapabilities(
  ours: readonly AppLinkCapability[],
  theirs: readonly string[],
): readonly AppLinkCapability[] {
  return ours.filter((capability, index) => theirs.includes(capability) && ours.indexOf(capability) === index);
}
