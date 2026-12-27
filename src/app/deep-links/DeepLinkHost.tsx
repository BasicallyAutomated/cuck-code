/**
 * Links handed to the running app (capability `reach.deepLinks`; mounted once by the shell's services): the desktop
 * app's custom scheme and own https links (`Platform.deepLinks`, tauri-plugin-deep-link). Each opens in place
 * through the one router (`useOpenLink`): its page, or the not-found page. Renders nothing.
 */
import { useEffect } from 'react';
import { useServices } from '../services.ts';
import { useOpenLink } from './use-link.ts';

export function DeepLinkHost() {
  const { platform } = useServices();
  const open = useOpenLink();

  useEffect(() => platform.deepLinks?.subscribe(open), [platform, open]);

  return null;
}
