/**
 * PanelTabs — a workspace's docked bottom panel: a compact tab row (APG tabs from Base UI: arrow keys move and
 * activate, Home/End) whose tabs carry an icon, the label and a neutral CountBadge (read as `countDescription`),
 * the panel's own icon-only actions at the row's end (an ActionBar), and the active view below, filling the panel.
 *
 * A view mounts when its tab is first shown. Once another tab is shown it is kept inside a hidden React Activity:
 * what the person typed, the folders they opened and the scroll position survive, while its effects stop, so a hidden
 * view neither polls nor follows a store, and anything it does re-render runs at idle priority. A tab that sets
 * `keepMounted` (a terminal, whose output keeps arriving into its scrollback) stays fully live while hidden.
 */
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import { Activity } from '../../lib/activity.tsx';
import type { PanelTabsProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { CountBadge } from '../../CountBadge/CountBadge.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { Menu } from '../../Menu/Menu.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import styles from './PanelTabs.module.css';

export function PanelTabs<V extends string>({
  label,
  value,
  tabs,
  onChange,
  actions,
  labels = 'shown',
  collapsed,
}: PanelTabsProps<V>) {
  // The tabs opened so far: they stay mounted from then on (hidden ones paused, kept ones live).
  const [opened, setOpened] = useState<ReadonlySet<V>>(() => new Set([value]));
  if (!opened.has(value)) setOpened(new Set([...opened, value]));
  return (
    <BaseTabs.Root
      value={value}
      onValueChange={(next) => {
        const tab = tabs.find((candidate) => candidate.value === next);
        if (tab !== undefined) onChange(tab.value);
      }}
      className={cx(styles['panel-tabs'], labels === 'hidden' && styles['icons-only'])}
      data-ui="panel-tabs"
    >
      <div className={styles['header']}>
        {collapsed === undefined ? (
          <BaseTabs.List aria-label={label} activateOnFocus className={styles['list']}>
            {tabs.map((tab) => (
              <BaseTabs.Tab
                key={tab.value}
                value={tab.value}
                render={<Pressable appearance="tab" inset data-ui="tab" className={styles['tab']} />}
              >
                {tab.icon === undefined ? null : (
                  <span className={styles['icon']}>
                    <Icon name={tab.icon} size="sm" />
                  </span>
                )}
                <span className={styles['label']}>{tab.label}</span>
                {tab.count === undefined ? null : (
                  <CountBadge
                    count={tab.count}
                    tone="neutral"
                    {...(tab.countDescription === undefined ? {} : { description: tab.countDescription })}
                  />
                )}
              </BaseTabs.Tab>
            ))}
          </BaseTabs.List>
        ) : (
          <div className={styles['menu']} data-ui="panel-tabs-menu">
            <Menu
              label={collapsed.label}
              variant="secondary"
              items={tabs.map((tab) => ({
                id: tab.value,
                label: tab.menuLabel ?? tab.label,
                ...(tab.icon === undefined ? {} : { icon: tab.icon }),
                onSelect: () => {
                  onChange(tab.value);
                },
              }))}
            />
          </div>
        )}
        {actions === undefined || actions.length === 0 ? null : (
          <div className={styles['actions']}>
            <ActionBar label={t('ui.code.chrome.panel.actions')} actions={actions} align="end" />
          </div>
        )}
      </div>
      {tabs.map((tab) => {
        const shown = tab.value === value;
        const mounted = shown || opened.has(tab.value);
        return (
          <BaseTabs.Panel
            key={tab.value}
            value={tab.value}
            keepMounted={mounted}
            className={styles['panel']}
            // No tab to be labelled by: a labelled region instead of a tabpanel.
            {...(collapsed === undefined
              ? {}
              : { role: 'region', 'aria-label': tab.label, 'aria-labelledby': undefined })}
          >
            {!mounted ? null : tab.keepMounted === true ? (
              tab.panel
            ) : (
              <Activity mode={shown ? 'visible' : 'hidden'}>{tab.panel}</Activity>
            )}
          </BaseTabs.Panel>
        );
      })}
    </BaseTabs.Root>
  );
}
