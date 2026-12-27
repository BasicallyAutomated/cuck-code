/**
 * Who refused a tool host's ask (./host.ts), so the agent is told the truth (../tools/shared/host-call.ts). The tool
 * host only hears "deny" and answers every one as `reason: user`; on 2026-11-26 a plan refusal of screenshot_page read
 * "The person declined this", and the agent stopped asking for screenshots the person never declined.
 *
 * Kept per session and tool-host tool, taken once by the call it belongs to. No imports: both sides read it.
 */
export type HostDenialBy = 'person' | 'plan' | 'rule' | 'invariant' | 'mode';

export interface HostDenial {
  readonly by: HostDenialBy;
  readonly why: string;
}

const denials = new Map<string, HostDenial>();
/** A refusal nobody took (its call ended another way) is dropped beyond this many. */
const MAX_KEPT = 500;

const keyOf = (sessionId: string, tool: string): string => `${sessionId}\u0000${tool}`;

export function noteHostDenial(sessionId: string, tool: string, denial: HostDenial): void {
  const key = keyOf(sessionId, tool);
  denials.delete(key);
  denials.set(key, denial);
  if (denials.size > MAX_KEPT) {
    const oldest = denials.keys().next();
    if (oldest.done !== true) denials.delete(oldest.value);
  }
}

export function takeHostDenial(sessionId: string, tool: string): HostDenial | null {
  const key = keyOf(sessionId, tool);
  const denial = denials.get(key) ?? null;
  denials.delete(key);
  return denial;
}
