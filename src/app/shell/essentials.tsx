/**
 * The shell's optional essentials, each behind its capability switch (config/capabilities.ts) — plain constants, so
 * a switched-off one is dead code the bundler drops and none of its requests are ever made:
 *  - `ShellServices` (mounted once by AppShell): the palette's shortcuts and overlays
 *    (commandPalette), the notifications' live updates and system notifications (notifications.center), the
 *    offline shell's update toast (offline.shellCache), the desktop app's update prompt (lifecycle.autoUpdate), the
 *    plugin host (plugins.runtime: plugins' sandboxes and side panels);
 *  - analytics' page views and default sink (analytics.events), the flags' first request (flags.remote), the plans
 *    dialog and the checkout return (billing.enabled), the tours (tours.enabled);
 *  - `ShellTools` (the rail's foot, the compact header): the search control and the bell (each a TourAnchor for
 *    the shell's first-run tour);
 *  - help's overlays (help.*), the display choices' sync (personalize.sync), and the page header's "?" (HelpTool).
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { onIdle } from '../../lib/schedule.ts';
import { TourAnchor } from '@cuckcode/ui';
import { AnalyticsHost } from '../analytics/AnalyticsHost.tsx';
import { PlansHost } from '../billing/PlansHost.tsx';
import { useFlagsWarmup } from '../flags/use-flag.ts';
import { ErrorReportingRoute } from '../lifecycle/errors/start.ts';
import { UpdatePrompt } from '../lifecycle/updates/UpdatePrompt.tsx';
import { ShellUpdatePrompt } from '../offline/ShellUpdatePrompt.tsx';
import { HelpHeaderButton } from '../help/HelpHeaderButton.tsx';
import { HelpHost } from '../help/HelpHost.tsx';
import { PersonalizeSync } from '../personalize/sync.ts';
import { DeepLinkHost } from '../deep-links/DeepLinkHost.tsx';
import { TourHost } from '../tours/TourHost.tsx';
import { CommandPaletteHost } from './command-palette/CommandPaletteHost.tsx';
import { SearchControl } from './command-palette/SearchControl.tsx';
import { NotificationBell } from './notifications/NotificationBell.tsx';
import { useSystemNotifier } from './notifications/system-notifications.ts';
import { useNotificationsLive } from './notifications/use-notifications.ts';
import { SHELL_TOOLS } from './shell-tools.ts';

/** The plugin host (plugins.runtime): its own lazy chunk, absent with the switch off. */
const PluginHost = CAPABILITIES.plugins.runtime
  ? lazy(() => import('../plugins/PluginHost.tsx').then((module) => ({ default: module.PluginHost })))
  : null;

/** How long the plugin host waits for an idle moment at most. */
const PLUGIN_HOST_IDLE_MS = 4_000;

/**
 * The plugin host, mounted once the page is idle: its chunk (the sandbox frame, the installed plugins' query) never
 * competes with the first page's paint. What asks a plugin to run before then waits in the plugin store, which the
 * host reads when it mounts.
 */
function IdlePluginHost() {
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      onIdle(
        () => {
          setReady(true);
        },
        { timeoutMs: PLUGIN_HOST_IDLE_MS },
      ),
    [],
  );
  if (PluginHost === null || !ready) return null;
  return (
    <Suspense fallback={null}>
      <PluginHost />
    </Suspense>
  );
}

function FlagsWarmup() {
  useFlagsWarmup();
  return null;
}

function NotificationsLive() {
  useNotificationsLive(useSystemNotifier());
  return null;
}

export function ShellServices() {
  return (
    <>
      {CAPABILITIES.commandPalette.enabled ? <CommandPaletteHost /> : null}
      {CAPABILITIES.notifications.center ? <NotificationsLive /> : null}
      {/* The offline shell's update toast (dev/e2e builds: `?shellCache` can turn the shell on). */}
      {CAPABILITIES.offline.shellCache || CAPABILITIES.reach.shareTarget || __DEV_SURFACES__ ? (
        <ShellUpdatePrompt />
      ) : null}
      {CAPABILITIES.analytics.events ? <AnalyticsHost /> : null}
      {CAPABILITIES.flags.remote ? <FlagsWarmup /> : null}
      {CAPABILITIES.billing.enabled ? <PlansHost /> : null}
      {CAPABILITIES.tours.enabled ? <TourHost /> : null}
      {/* The page on screen, for error reports' context and breadcrumbs (lifecycle.errorReporting). */}
      {CAPABILITIES.lifecycle.errorReporting ? <ErrorReportingRoute /> : null}
      {CAPABILITIES.lifecycle.autoUpdate ? <UpdatePrompt /> : null}
      {/* The help center, feedback and What's new overlays (help.*), and the display choices' account sync. */}
      {CAPABILITIES.help.center || CAPABILITIES.help.feedback || CAPABILITIES.help.whatsNew ? <HelpHost /> : null}
      {CAPABILITIES.personalize.sync ? <PersonalizeSync /> : null}
      {/* Links the OS or a push notification hands the open app (reach.deepLinks). */}
      {CAPABILITIES.reach.deepLinks ? <DeepLinkHost /> : null}
      {PluginHost === null ? null : <IdlePluginHost />}
    </>
  );
}

export function SearchTool({ placement }: { readonly placement: 'rail' | 'header' }) {
  return CAPABILITIES.commandPalette.enabled ? (
    <TourAnchor id="shell.search">
      <SearchControl placement={placement} />
    </TourAnchor>
  ) : null;
}

export function NotificationsTool({ placement }: { readonly placement: 'rail' | 'header' }) {
  return CAPABILITIES.notifications.center ? (
    <TourAnchor id="shell.notifications">
      <NotificationBell placement={placement} />
    </TourAnchor>
  ) : null;
}

/**
 * The enabled features' buttons beside the bell in the compact page header (SHELL_TOOLS, ./shell-tools.ts: the
 * approvals inbox with `approvals.inbox`), in config order. The rail lists them itself, one item each (PrimaryNav).
 */
export function FeatureShellTools({ placement }: { readonly placement: 'header' }) {
  return SHELL_TOOLS.map(({ featureId, Tool }) => <Tool key={featureId} placement={placement} />);
}

/** The "?" of every page header (help.center): the page's help, and the unread dot of What's new. */
export function HelpTool() {
  return CAPABILITIES.help.center ? <HelpHeaderButton /> : null;
}
