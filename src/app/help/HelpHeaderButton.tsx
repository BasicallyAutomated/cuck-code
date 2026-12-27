/**
 * The "?" in every page header (capability `help.center`): the library's HelpButton. With `help.contextual` it opens
 * the first article about the page on screen ("Help with Chat"), else the help center's home; it wears the unread
 * dot while What's new has notes the person has not read (`help.whatsNew`). The article index is only asked for
 * once help has been opened in this session (it is cached then), so pages never load help just to draw the button.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { useCopy } from '../../copy/index.ts';
import { HelpButton } from '@cuckcode/ui';
import { useInRouterContext } from 'react-router';
import { useHelpPanel } from './overlays.ts';
import { useContextualHelp } from './use-contextual-help.ts';
import { useWhatsNew } from './use-whats-new.ts';

export function HelpHeaderButton() {
  // The panel opens through the URL: no button where a page renders outside a router (component tests).
  const routed = useInRouterContext();
  if (!routed) return null;
  return CAPABILITIES.help.whatsNew ? <WithNews /> : <HeaderHelpButton hasNews={false} />;
}

function WithNews() {
  const { unread } = useWhatsNew();
  return <HeaderHelpButton hasNews={unread.length > 0} />;
}

function HeaderHelpButton({ hasNews }: { readonly hasNews: boolean }) {
  const t = useCopy();
  const panel = useHelpPanel();
  const help = useContextualHelp();
  return (
    <HelpButton
      label={help.label}
      aria-haspopup="dialog"
      aria-expanded={panel.view !== null}
      {...(hasNews ? { unread: t('help.headerButton.unread') } : {})}
      onClick={help.open}
    />
  );
}
