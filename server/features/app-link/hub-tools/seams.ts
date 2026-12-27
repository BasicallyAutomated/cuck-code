/**
 * The hub cards' rules as one replaceable table (like ../seams.ts): the code calls `hubCardSeams.<rule>` and never
 * inlines it, so verify-app-link-hub-tools can weaken ONE rule (a mutant) and prove its check catches it. Production
 * never changes them; `resetHubCardSeams()` puts the real ones back.
 */
export interface HubCardSeams {
  /** A press that comes from the hub (`api.call` through the link) is refused (always). */
  refuseHubCalls(): boolean;
  /** A press must be the person at this machine, never another credential's principal (always). */
  personOnly(): boolean;
  /** A press must carry the person's press key, never the launch token alone (always). */
  pressBound(): boolean;
  /** An approval press must echo the preview hash the card showed (always). */
  bindHash(): boolean;
  /** A publish press must echo the staged zip's hash the card showed (always). */
  bindZip(): boolean;
  /** A stage the hub opened as a LIVE request (no `stage: true` back) is never built or sent (always). */
  refuseLiveRequest(): boolean;
  /** `autohub_call_tool` refuses a write in Plan before anything is sent (always). */
  planRefusesWrites(): boolean;
  /** `autohub_stage_front_page` goes through the session's gate (always; false makes it a read: the mutant). */
  stageAsksFirst(): boolean;
}

const real = (): HubCardSeams => ({
  refuseHubCalls: () => true,
  personOnly: () => true,
  pressBound: () => true,
  bindHash: () => true,
  bindZip: () => true,
  refuseLiveRequest: () => true,
  planRefusesWrites: () => true,
  stageAsksFirst: () => true,
});

export const hubCardSeams: HubCardSeams = real();

export function resetHubCardSeams(): void {
  Object.assign(hubCardSeams, real());
}
