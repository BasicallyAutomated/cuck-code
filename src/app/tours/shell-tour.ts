/**
 * The shell's first-run tour: the tabs, search, notifications and the account picture (TourAnchors in
 * PrimaryNav, the essentials and the account picture). A step whose capability is off (search, the bell) or
 * whose anchor is not on this layout is left out by the Tour itself.
 */
import type { TourDefinition } from './types.ts';

export const SHELL_TOUR: TourDefinition = {
  id: 'shell.firstRun',
  flag: 'tours.shell',
  steps: [
    {
      id: 'nav',
      anchor: 'shell.nav',
      titleKey: 'platform.tours.shell.nav.title',
      bodyKey: 'platform.tours.shell.nav.body',
      side: 'inline-end',
    },
    {
      id: 'search',
      anchor: 'shell.search',
      titleKey: 'platform.tours.shell.search.title',
      bodyKey: 'platform.tours.shell.search.body',
      side: 'inline-end',
    },
    {
      id: 'notifications',
      anchor: 'shell.notifications',
      titleKey: 'platform.tours.shell.notifications.title',
      bodyKey: 'platform.tours.shell.notifications.body',
      side: 'inline-end',
    },
    {
      id: 'account',
      anchor: 'shell.account',
      titleKey: 'platform.tours.shell.account.title',
      bodyKey: 'platform.tours.shell.account.body',
      side: 'inline-end',
    },
  ],
};
