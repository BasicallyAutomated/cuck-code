/**
 * Mounted once by the shell (ShellServices, capability group `help`): each of help's overlays — the help center, the
 * feedback form, What's new — is its own lazy chunk, mounted the first time its URL param appears and kept mounted
 * so closing plays its exit motion. What's new also opens by itself once after an update (config/help.ts ›
 * WHATS_NEW.autoOpen) and records the first start, so a new install has nothing "new"; in a build with people, once
 * per person, from their account (./whats-new-account.ts). It never opens by itself while the app's intro plays or a
 * tour shows or is due (../tours/tour-due.ts): it opens once they are over, so the tour's card never sits on it and
 * Escape closes it (and with it its `?whatsNew`, so a reload does not bring it back).
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useInRouterContext } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { WHATS_NEW } from '../../../config/help.ts';
import { useIntroActive } from '@cuckcode/ui';
import { tourDue, useTourDue } from '../tours/tour-due.ts';
import { useFeedbackDialog, useHelpPanel, useWhatsNewDialog } from './overlays.ts';
import { useWhatsNew } from './use-whats-new.ts';
import { shouldAutoOpen } from './whats-new-state.ts';

const HelpPanel = lazy(() => import('./HelpPanel.tsx').then((module) => ({ default: module.HelpPanel })));
const FeedbackDialog = lazy(() =>
  import('./FeedbackDialog.tsx').then((module) => ({ default: module.FeedbackDialog })),
);
const WhatsNewDialog = lazy(() =>
  import('./WhatsNewDialog.tsx').then((module) => ({ default: module.WhatsNewDialog })),
);

/** Mounted from the first opening on. */
function useMountedOnce(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted;
}

function HelpPanelHost() {
  const panel = useHelpPanel();
  const mounted = useMountedOnce(panel.view !== null);
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <HelpPanel view={panel.view} />
    </Suspense>
  );
}

function FeedbackHost() {
  const dialog = useFeedbackDialog();
  const mounted = useMountedOnce(dialog.open);
  // A fresh form for every opening (the last one stays mounted only to play its exit motion).
  const [opening, setOpening] = useState(0);
  const wasOpen = useRef(dialog.open);
  useEffect(() => {
    if (dialog.open && !wasOpen.current) setOpening((count) => count + 1);
    wasOpen.current = dialog.open;
  }, [dialog.open]);
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <FeedbackDialog key={opening} open={dialog.open} preset={dialog.preset} onClose={dialog.close} />
    </Suspense>
  );
}

function WhatsNewHost({ appVersion = __APP_VERSION__ }: { readonly appVersion?: string }) {
  const dialog = useWhatsNewDialog();
  const mounted = useMountedOnce(dialog.open);
  const { unread, state, known, settle, markAutoOpened } = useWhatsNew({ appVersion });
  const { show, open } = dialog;
  const introActive = useIntroActive();
  const tourWaiting = useTourDue();

  useEffect(() => {
    settle();
  }, [settle]);

  useEffect(() => {
    if (!WHATS_NEW.autoOpen || !known || open || !shouldAutoOpen(unread, state, appVersion)) return;
    // After the intro and the tours: read now too, a tour may have become due in this very commit.
    if (introActive || tourWaiting || tourDue()) return;
    markAutoOpened(appVersion);
    show();
  }, [unread, state, known, appVersion, open, show, markAutoOpened, introActive, tourWaiting]);

  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <WhatsNewDialog open={dialog.open} onClose={dialog.close} />
    </Suspense>
  );
}

export function HelpHost() {
  // Help's overlays live in the URL: nothing to mount where the shell renders outside a router (component tests).
  const routed = useInRouterContext();
  if (!routed) return null;
  return (
    <>
      {CAPABILITIES.help.center ? <HelpPanelHost /> : null}
      {CAPABILITIES.help.feedback ? <FeedbackHost /> : null}
      {CAPABILITIES.help.whatsNew ? <WhatsNewHost /> : null}
    </>
  );
}
