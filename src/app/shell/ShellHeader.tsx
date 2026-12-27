import { use, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { Heading, IconButton } from '@cuckcode/ui';
import styles from './header.module.css';
import { AccountControl } from './account/AccountControl.tsx';
import { FeatureShellTools, HelpTool, NotificationsTool } from './essentials.tsx';
import { useLayoutClass } from './layout.ts';
import { ShellStateContext } from './shell-context.ts';

export interface ShellHeaderBack {
  /** In-app path from `paths.*`. */
  readonly to: string;
  /** Accessible name (and tooltip) of the icon-only control. */
  readonly label: CopyText;
}

export interface ShellHeaderProps {
  readonly title: CopyText;
  /** Page-level actions, rendered at the inline end. */
  readonly actions?: ReactNode;
  /** Compact list→detail: a back control, shown only on the compact layout (wider layouts show both panes). */
  readonly back?: ShellHeaderBack;
  /** Id for the page's h1, so a region on the page can reference it (`aria-labelledby`). */
  readonly titleId?: string;
}

/**
 * Page header. Holds the page's `<h1 tabIndex=-1>` — RouteFocus moves focus there when the route changes —
 * so every page should render it outside any loading/error state. Also hosts the sidebar toggle whenever the
 * page registered a ShellSidebar: a column toggle on expanded, the drawer trigger on medium/compact.
 */
export function ShellHeader({ title, actions, back, titleId }: ShellHeaderProps) {
  const t = useCopy();
  const shell = use(ShellStateContext);
  const registerDrawerTrigger = shell?.registerDrawerTrigger ?? null;
  const layout = useLayoutClass();

  return (
    <header className={styles['header']}>
      {back !== undefined && layout === 'compact' ? <BackButton {...back} /> : null}
      {shell?.sidebarLabel != null ? (
        layout === 'expanded' ? (
          <IconButton
            icon="menu"
            variant="ghost"
            label={t('shell.sidebar.toggle')}
            aria-expanded={shell.sidebarOpen}
            onClick={shell.toggleSidebar}
          />
        ) : (
          <IconButton
            ref={registerDrawerTrigger}
            icon="menu"
            variant="ghost"
            label={t('shell.sidebar.open')}
            aria-haspopup="dialog"
            aria-expanded={shell.sidebarOpen}
            onClick={shell.openSidebar}
          />
        )
      ) : null}
      <div className={styles['title']}>
        {/* One line on compact (a phone's title bar): a long title ends in an ellipsis instead of crowding the page. */}
        <Heading
          level={1}
          tabIndex={-1}
          truncate={layout === 'compact'}
          {...(titleId === undefined ? {} : { id: titleId })}
        >
          {title}
        </Heading>
      </div>
      {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
      {/* Help for the page on screen (capability help.center); on compact it is in the account menu (A2.40). */}
      {CAPABILITIES.help.center && layout !== 'compact' ? (
        <div className={styles['actions']}>
          <HelpTool />
        </div>
      ) : null}
      {/*
        The bell on every layout (a notification is not a place, so not on the rail: A2.40). Compact has no rail: the
        user's picture (the account menu, with Search in it) sits beside the bell. One row: the title keeps its line.
      */}
      <div className={styles['actions']}>
        {layout === 'compact' ? <FeatureShellTools placement="header" /> : null}
        <NotificationsTool placement="header" />
        {layout === 'compact' ? <AccountControl placement="header" /> : null}
      </div>
    </header>
  );
}

/**
 * At the header's leading edge, before any sidebar toggle. An IconButton rather than an inline Link: compact
 * is the touch layout and needs the library's touch-target geometry (an inline link around an icon is
 * ~20 px), and a back control that navigates on press is the usual pattern. Its own component so only a
 * header that shows it needs a router.
 */
function BackButton({ to, label }: ShellHeaderBack) {
  const navigate = useNavigate();
  return (
    <IconButton
      icon="chevronLeft"
      variant="ghost"
      label={label}
      onClick={() => {
        void navigate(to);
      }}
    />
  );
}
