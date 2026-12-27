/**
 * The signed-in user's picture, which opens the ACCOUNT MENU (A2.40, UI-SPEC § 2.2): a NavAction at the rail's foot
 * (medium/expanded) or an AvatarButton at the page header's end (compact, where the bottom tabs have no room for it).
 * The menu holds the secondary destinations the rail no longer lists (`nav.secondary`: Admin, Integrations,
 * Developers; on compact they are in the bottom bar's "More" sheet instead), Search and Help on compact (its header
 * keeps room for the title), and Settings, which opens the settings dialog. Inside AutoHUB (the hub build) it also
 * holds Full screen, a setting that hides the hub's header, sidebar and dock (../hub-fullscreen.ts): the one place the
 * person turns it on and off, on every layout. The local person's initials (or a person glyph before they load) are the
 * picture (L.11: no profile, no avatar).
 *
 * Accounts (phase 2e, capability `code.localMode`): when the person belongs to a shared organisation, the menu starts
 * with the organisations this device can act in, "Personal" first, the one the engine acts in now ticked
 * (./my-organizations.ts); choosing another stores it on the device and reloads the app in it (./account-choice.ts).
 * While the device acts in a shared organisation, the picture's name says which. Accounts phase 5: the organisations of
 * an AutoHUB's businesses sit under a heading per deployment, this app's own under "This {appName}" (`accountItems`).
 */
import { useNavigate } from 'react-router';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Avatar,
  AvatarButton,
  NavAction,
  Popout,
  TourAnchor,
  type AvatarButtonProps,
  type MenuItemSpec,
} from '@cuckcode/ui';
import type { NavEntry } from '../../features/derive.ts';
import { useWhatsNew } from '../../help/use-whats-new.ts';
import { useContextualHelp } from '../../help/use-contextual-help.ts';
import { openOverlay } from '../command-palette/palette-state.ts';
import { useHubFullscreenToggle } from '../hub-fullscreen.ts';
import { prefetchSettingsDialog, useSettingsDialog } from '../settings-dialog.ts';
import { initialsOf, useLocalPerson } from './local-person.ts';
import { chooseAccount, type Reload } from './account-choice.ts';
import { currentOrganizationOf, useMyOrganizations } from './my-organizations.ts';
import type { MyOrganization, MyOrganizationList } from '../../../api/contract/index.ts';

export interface AccountControlProps {
  readonly placement: 'rail' | 'header';
  /** The secondary destinations (rail only: on compact they are in the "More" sheet). */
  readonly secondary?: readonly NavEntry[];
  /** Reloads the app after another organisation was chosen (default: the page's reload; a test hands in its own). */
  readonly reload?: Reload;
}

/**
 * Compact: the "?" is inside this menu, so its What's-new unread dot moves to the picture (the header's "?" wears it
 * on wider layouts). The hook is only reached for the header placement, where help and What's new are on.
 */
function useAccountNews(placement: AccountControlProps['placement']): boolean {
  const { unread } = useWhatsNew();
  return placement === 'header' && CAPABILITIES.help.whatsNew && unread.length > 0;
}

/** The settings dialog's code starts loading when the menu that opens it opens, so Settings shows without a wait. */
const prefetchWhenOpened = (open: boolean): void => {
  if (open) prefetchSettingsDialog();
};

/**
 * The switcher's items: "Personal", then a heading per AutoHUB deployment (its link) with the person's organisations of
 * its businesses, then "This {appName}" with this app's own shared organisations (accounts phase 5, 2026-12-06:
 *), the one this device acts in ticked, then a separator. Each part
 * in the order the person joined; with no AutoHUB business there are no headings at all (as before). None while the
 * person belongs to no shared organisation (or the list is not in).
 */
function accountItems(list: MyOrganizationList | undefined, t: ReturnType<typeof useCopy>, reload?: Reload) {
  if (!list?.organizations.some((organization) => !organization.personal)) return [];
  const item = (organization: MyOrganization): MenuItemSpec => ({
    id: `account-${organization.id}`,
    label: organization.personal
      ? t('shell.account.personal')
      : t('shell.account.organization', { name: organization.name }),
    icon: organization.personal ? 'user' : 'org',
    checked: organization.id === list.currentId,
    onSelect: () => {
      chooseAccount(organization, list.currentId, reload);
    },
  });
  const shared = list.organizations.filter((organization) => !organization.personal);
  // One deployment per link (two hubs may share a name), in the order its first business was joined.
  const hubs = new Map<string, { readonly hubName: string; readonly organizations: MyOrganization[] }>();
  for (const organization of shared) {
    if (organization.hub == null) continue;
    const { linkId, hubName } = organization.hub;
    const known = hubs.get(linkId) ?? { hubName, organizations: [] };
    known.organizations.push(organization);
    hubs.set(linkId, known);
  }
  const own = shared.filter((organization) => organization.hub == null);
  const items: MenuItemSpec[] = [
    ...list.organizations.filter((organization) => organization.personal).map(item),
    ...[...hubs].flatMap(([linkId, hub]): MenuItemSpec[] => [
      { id: `accounts-hub-${linkId}`, separator: true, heading: t('shell.account.hub', { name: hub.hubName }) },
      ...hub.organizations.map(item),
    ]),
    ...(hubs.size > 0 && own.length > 0
      ? [{ id: 'accounts-own', separator: true as const, heading: t('shell.account.thisApp') }]
      : []),
    ...own.map(item),
  ];
  return [...items, { id: 'accounts-sep', separator: true as const }];
}

export function AccountControl({ placement, secondary = [], reload }: AccountControlProps) {
  const t = useCopy();
  const navigate = useNavigate();
  const dialog = useSettingsDialog();
  // Compact: Help opens on the page on screen, as the header's "?" does on wider layouts.
  const help = useContextualHelp();
  const news = useAccountNews(placement);
  const person = useLocalPerson();
  const fullscreen = useHubFullscreenToggle();
  const organizations = useMyOrganizations();
  const current = currentOrganizationOf(organizations.data);
  const name = person.data?.displayName;
  const label =
    name === undefined
      ? t('shell.account.open')
      : current === null || current.personal
        ? t('shell.account.openNamed', { name })
        : t('shell.account.openNamedIn', { name, account: current.name });
  const avatar: AvatarButtonProps['avatar'] = {
    ...(name === undefined ? { icon: 'user' as const } : { initials: initialsOf(name) }),
  };

  const places: MenuItemSpec[] = secondary.map((entry) => ({
    id: entry.id,
    label: t(entry.titleKey),
    icon: entry.icon,
    onSelect: () => {
      void navigate(entry.to);
    },
  }));
  const search: MenuItemSpec[] =
    placement === 'header' && CAPABILITIES.commandPalette.enabled
      ? [
          {
            id: 'search',
            label: t('shell.palette.navLabel'),
            icon: 'search',
            onSelect: () => {
              openOverlay('palette');
            },
          },
        ]
      : [];
  // Compact: the page header has no room for "?", so Help is here.
  const helpItem: MenuItemSpec[] =
    placement === 'header' && CAPABILITIES.help.center
      ? [
          {
            id: 'help',
            label: t('help.headerButton.label'),
            icon: 'help',
            onSelect: help.open,
          },
        ]
      : [];
  // Inside AutoHUB: the hub's fullscreen, on or off (the hub refuses an enter outside this click).
  const fullscreenItem: MenuItemSpec[] =
    fullscreen === null
      ? []
      : [
          {
            id: 'fullscreen',
            label: t('shell.account.fullscreen'),
            icon: 'maximize',
            checked: fullscreen.on,
            onSelect: () => {
              fullscreen.set(!fullscreen.on);
            },
          },
        ];
  const items: MenuItemSpec[] = [
    ...accountItems(organizations.data, t, reload),
    ...places,
    ...search,
    ...helpItem,
    ...(places.length + search.length + helpItem.length > 0 ? [{ id: 'sep', separator: true as const }] : []),
    ...fullscreenItem,
    {
      id: 'settings',
      label: t('shell.account.settings'),
      icon: 'settings',
      onSelect: () => {
        dialog.show();
      },
    },
  ];

  const trigger =
    placement === 'header' ? (
      <AvatarButton label={label} avatar={avatar} {...(news ? { unread: t('help.headerButton.unread') } : {})} />
    ) : (
      <NavAction
        placement="rail"
        label={t('shell.account.navLabel')}
        accessibleLabel={label}
        media={<Avatar {...avatar} label={label} size="sm" />}
      />
    );
  return (
    <TourAnchor id="shell.account">
      <Popout
        preset="menu"
        config={placement === 'rail' ? { placement: { side: 'end', align: 'end' } } : { placement: { align: 'end' } }}
        trigger={trigger}
        label={label}
        items={items}
        onOpenChange={prefetchWhenOpened}
      />
    </TourAnchor>
  );
}
