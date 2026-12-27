/**
 * "Contact support" (config/help.ts › SUPPORT_CONTACT): the feedback form preset to "Something else" (needs
 * `help.feedback`), a mailto: address or a support page (opened outside the app through the platform's allowlist), or
 * nothing. Null when there is no way to contact support in this build.
 */
import { useCallback } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { SUPPORT_CONTACT } from '../../../config/help.ts';
import { useServices } from '../services.ts';

export type SupportAction = (() => void) | null;

/** `openForm` opens the feedback form preset for support (the caller knows how: from the panel, or not). */
export function useSupportAction(openForm: (preset: string) => void): SupportAction {
  const { platform } = useServices();
  const external = useCallback(
    (url: string) => {
      void platform.openExternal(url);
    },
    [platform],
  );
  const contact = SUPPORT_CONTACT;
  if (contact.kind === 'form')
    return CAPABILITIES.help.feedback
      ? () => {
          openForm('other');
        }
      : null;
  if (contact.kind === 'email')
    return () => {
      external(`mailto:${contact.address}`);
    };
  if (contact.kind === 'url')
    return () => {
      external(contact.href);
    };
  return null;
}
