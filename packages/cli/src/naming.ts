/**
 * The naming style the CLI shows commands in (A1.14 (4)): the person's pick in the APP's display preferences, read
 * from the engine they already reach (`getDisplayPreferences`), so the app and the terminal agree. The CLI's own
 * `namingStyle` setting is only the offline fallback: it is read when the engine cannot answer, never otherwise.
 * `default` in the preferences means "follow the brand pack", which is `null` here (the resolver in ../../ui picks
 * the brand's style for it).
 */
import type { SdkClient } from '../../sdk/src/index.ts';

export type CliNamingStyle = 'cuck' | 'standard';

export async function appNamingStyle(
  client: Pick<SdkClient, 'api'>,
  offlineFallback: CliNamingStyle | null,
): Promise<CliNamingStyle | null> {
  try {
    const preferences = await client.api.getDisplayPreferences();
    return preferences.namingStyle === 'default' ? null : preferences.namingStyle;
  } catch {
    return offlineFallback;
  }
}
