/**
 * The plugin-stage rules as one replaceable table (like ../seams.ts): the code calls `pluginStageSeams.<rule>` and
 * never inlines it, so verify-app-link-plugin-stage can weaken ONE rule (a mutant) and prove its check catches it.
 * Production never changes them; `resetPluginStageSeams()` puts the real ones back.
 */
export interface PluginStageSeams {
  /** Whether the request to the hub is signed with the link's device key (always; false is the mutant). */
  signRequests(): boolean;
  /** Whether the agent's tool asks the person before it sends (always; false sends without the ask). */
  askFirst(): boolean;
}

const real = (): PluginStageSeams => ({ signRequests: () => true, askFirst: () => true });

export const pluginStageSeams: PluginStageSeams = real();

export function resetPluginStageSeams(): void {
  Object.assign(pluginStageSeams, real());
}
