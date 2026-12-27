import { useCallback, useMemo, useRef } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { Outlet, useNavigation } from 'react-router';
import { COMPACT_NAV_MAX_TABS } from '../../../config/features.ts';
import { useRenderProbe } from '../../dev/probes.ts';
import { Dialog, IntroSequence, TourAnchor } from '@cuckcode/ui';
import { shownTo, type AppOverlay, type NavEntry } from '../features/derive.ts';
import { useAppIntro } from '../intro/use-app-intro.ts';
import { APP_FEATURES } from '../features/registry.ts';
import { NotFound, NotShown } from '../NotFound.tsx';
import { StatusBanner, StatusGate } from '../lifecycle/status/StatusGate.tsx';
import { useServices } from '../services.ts';
import { useAccountAccess, useAccountAccessState } from './account/account-access.ts';
import { focusPageHeading } from './focus.ts';
import { ShellServices } from './essentials.tsx';
import { FeatureOverlays } from './FeatureOverlays.tsx';
import { useKeyboardFrame } from './keyboard-frame.ts';
import { useLayoutClass } from './layout.ts';
import { NativeTextMenu } from './NativeTextMenu.tsx';
import { OnboardingGate } from './onboarding/OnboardingGate.tsx';
import { SignInGates } from './onboarding/SignInGates.tsx';
import { PageFallback } from './PageFallback.tsx';
import { PrimaryNav } from './PrimaryNav.tsx';
import { useBottomTabsHidden } from './focus-mode.ts';
import { SettingsHost } from './SettingsHost.tsx';
import { useDocumentTitle, useNativeContextMenuPolicy, useRouteFocus } from './route-effects.ts';
import { useCurrentPage, type PageId, type PageTitleKey } from './route-handle.ts';
import { ShellSlotsContext, ShellStateContext } from './shell-context.ts';
import { useShellController } from './shell-state.ts';
import styles from './shell.module.css';
import { SkipLink } from './SkipLink.tsx';
import { useTimeZoneSync } from '../time-zone-sync.ts';

/**
 * The root layout route: skip control, primary navigation (rail or bottom tabs), the optional sidebar
 * (column or drawer, filled by a page's ShellSidebar) and the main landmark the pages render into.
 *
 * Landmarks: one `nav` (Primary), one `main`, and an `aside` named after the page's sidebar when the
 * expanded column shows. The drawer is a modal dialog that overlays main, so main's width never changes
 * when it opens. Behind main, in the same grid cell, a decorative layer paints main's panel (the wash,
 * corners and elevation), so the ground stays put whatever scrolls inside main.
 *
 * The app's intro (capability `mascot.intro`, src/app/intro): on a start that plays it, the shell sits in an
 * IntroSequence (the mark's splash over it until the first page is ready, then a short fade); the shell itself is
 * the same tree with or without it.
 *
 * Some places are some people's only (a feature's `nav.shown`: the Machines tab is this app's admins' and the
 * people's with machines assigned to them, 2026-12-04 and 2026-12-06): anyone else has no nav entry for it and
 * gets the not-found page at its address (PageGate), or, offered it before, what its feature says instead (its
 * `nav.notShown` once someone's last machine is unassigned); while who is asking is
 * unknown, neither shows.
 */
export interface AppShellProps {
  /**
   * Test seam: the nav entries, listed as given (default: the enabled features' ones the signed-in person is offered,
   * APP_FEATURES.nav by each entry's `shown`).
   */
  readonly navEntries?: readonly NavEntry[];
  /** Test seam: the compact bottom-tab limit (default: COMPACT_NAV_MAX_TABS). */
  readonly maxTabs?: number;
  /** Test seam: the features' app-wide layers (default: APP_FEATURES.overlays). */
  readonly overlays?: readonly AppOverlay[];
}

export function AppShell({
  navEntries: givenEntries,
  maxTabs = COMPACT_NAV_MAX_TABS,
  overlays = APP_FEATURES.overlays,
}: AppShellProps) {
  useRenderProbe('shell');
  // The person's time zone, saved from the browser once while never set (../time-zone-sync.ts).
  useTimeZoneSync();
  const viewer = useAccountAccess();
  const offered = useMemo(() => shownTo(APP_FEATURES.nav, viewer), [viewer]);
  const navEntries = givenEntries ?? offered;
  const { platform } = useServices();
  const layout = useLayoutClass();
  const page = useCurrentPage();
  const navigation = useNavigation();
  const mainRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  // The on-screen keyboard: the frame is what the screen shows above it (./keyboard-frame.ts).
  useKeyboardFrame(frameRef);

  const focusMain = useCallback(() => {
    if (mainRef.current) focusPageHeading(mainRef.current);
  }, []);
  const { state, slots, drawerOpen, onDrawerOpenChange, attachColumn, attachDrawer } = useShellController({
    layout,
    storage: platform.storage,
    onFocusLost: focusMain,
  });
  const pageId = page?.pageId ?? null;
  // Inside a conversation or a code session the bottom tabs step aside (A2.40 focus mode, ./focus-mode.ts).
  const tabsHidden = useBottomTabsHidden();
  const intro = useAppIntro();

  useRouteFocus(pageId, mainRef);
  useDocumentTitle(page?.titleKey ?? null, platform.kind);
  useNativeContextMenuPolicy(platform.kind, platform.os);

  const columnLabel = layout === 'expanded' && state.sidebarOpen ? state.sidebarLabel : null;
  const drawerLabel = layout === 'expanded' ? null : state.sidebarLabel;
  const frameClass = [styles['shell'], columnLabel === null ? null : styles['with-sidebar']].filter(Boolean).join(' ');

  const shell = (
    <ShellSlotsContext value={slots}>
      <ShellStateContext value={state}>
        <div ref={frameRef} className={frameClass} data-app-frame="">
          <SkipLink onSkip={focusMain} />
          {layout === 'compact' ? null : (
            <div className={styles['nav']}>
              <TourAnchor id="shell.nav">
                <PrimaryNav placement="rail" currentPageId={pageId} entries={navEntries} maxTabs={maxTabs} />
              </TourAnchor>
            </div>
          )}
          {columnLabel === null ? null : (
            <aside aria-label={columnLabel} ref={attachColumn} className={styles['sidebar']} />
          )}
          <div className={styles['ground']} aria-hidden="true" />
          <main ref={mainRef} tabIndex={-1} className={styles['main']} aria-busy={navigation.state === 'loading'}>
            {/* Maintenance / degraded service (capability `lifecycle.statusChecks`). */}
            {CAPABILITIES.lifecycle.statusChecks ? <StatusBanner /> : null}
            <PageGate pageId={pageId} titleKey={page?.titleKey ?? null} />
          </main>
          {layout === 'compact' && !tabsHidden ? (
            <div className={styles['nav']}>
              <TourAnchor id="shell.nav">
                <PrimaryNav placement="tabs" currentPageId={pageId} entries={navEntries} maxTabs={maxTabs} />
              </TourAnchor>
            </div>
          ) : null}
          <SettingsHost />
          <ShellServices />
          <FeatureOverlays overlays={overlays} />
          {drawerLabel === null ? null : (
            <Dialog
              open={drawerOpen}
              onOpenChange={onDrawerOpenChange}
              title={drawerLabel}
              presentation="drawer"
              size="sm"
            >
              <div ref={attachDrawer} className={styles['drawer-body']} />
            </Dialog>
          )}
        </div>
      </ShellStateContext>
    </ShellSlotsContext>
  );
  // A fresh install's first-run onboarding stands instead of the shell until its admin account exists (capability
  // `code.localMode`: the engine answers it; ./onboarding/OnboardingGate.tsx).
  const onboarded =
    CAPABILITIES.code.enabled && CAPABILITIES.code.localMode ? <OnboardingGate>{shell}</OnboardingGate> : shell;
  // The "Update required" screen stands instead of the shell (capability `lifecycle.statusChecks`).
  const checked = CAPABILITIES.lifecycle.statusChecks ? <StatusGate>{onboarded}</StatusGate> : onboarded;
  // "Signed out of <server>" stands instead of the shell when the server the app works on refuses it (capability
  // `code.localMode`: a desktop window linked to a server, a browser on the LAN page, the hub page), and the welcome
  // inside AutoHUB instead of both while an AutoHUB person has no account here yet (./onboarding/SignInGates.tsx).
  const access =
    CAPABILITIES.code.enabled && CAPABILITIES.code.localMode ? <SignInGates>{checked}</SignInGates> : checked;
  // The Linux desktop app's Cut / Copy / Paste / Select all, over everything the app draws (./NativeTextMenu.tsx).
  const gated = <NativeTextMenu>{access}</NativeTextMenu>;
  // The intro (capability `mascot.intro`): the splash holds until the first page has loaded (the router's idle, then
  // PageFallback's and the page's own holds, useIntroHold), then fades.
  if (CAPABILITIES.mascot.intro === 'off' || !intro.play) return gated;
  return (
    <IntroSequence ready={navigation.state === 'idle'} onFinish={intro.onFinish}>
      {gated}
    </IntroSequence>
  );
}

/**
 * The page in main, or the not-found page for someone it is not offered to (its feature's `nav.shown`,
 * APP_FEATURES.pageGates: the Machines page for anyone but this app's admins and the people with machines assigned to
 * them). Someone offered it before, for whom its feature's `nav.notShown` holds (APP_FEATURES.pageNotShown: their last
 * machine was unassigned), gets what that says instead, under the page's title. While who is asking is unknown, the
 * page's loading fallback: an admin never sees "not found" flash by, and nobody else ever sees the page.
 */
function PageGate({ pageId, titleKey }: { readonly pageId: PageId | null; readonly titleKey: PageTitleKey | null }) {
  const { access, known } = useAccountAccessState();
  const gate = pageId === null ? undefined : APP_FEATURES.pageGates.get(pageId);
  if (gate === undefined) return <Outlet />;
  if (!known) return <PageFallback />;
  if (gate(access)) return <Outlet />;
  const notShown = pageId === null ? undefined : APP_FEATURES.pageNotShown.get(pageId);
  return notShown !== undefined && titleKey !== null && notShown.when(access) ? (
    <NotShown titleKey={titleKey} notShown={notShown} />
  ) : (
    <NotFound />
  );
}
