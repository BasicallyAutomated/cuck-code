/**
 * Tabs — switch between panels of one view (APG tabs: roving arrow keys, automatic activation, Home/End),
 * from Base UI Tabs with each tab rendered through Pressable. Not for navigation between routes — that is
 * NavItem inside a <nav>. A tab may carry an icon and a count (`badge`).
 */
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import type { TabsProps } from '../types.ts';
import { CountBadge } from '../CountBadge/CountBadge.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Tabs.module.css';

export function Tabs<V extends string>({ label, value, tabs, onChange, fill = false }: TabsProps<V>) {
  return (
    <BaseTabs.Root
      value={value}
      onValueChange={(next) => {
        const tab = tabs.find((candidate) => candidate.value === next);
        if (tab !== undefined) onChange(tab.value);
      }}
      className={cx(styles['root'], fill && styles['fill'])}
    >
      <BaseTabs.List aria-label={label} activateOnFocus className={styles['list']}>
        {tabs.map((tab) => (
          <BaseTabs.Tab
            key={tab.value}
            value={tab.value}
            render={<Pressable appearance="tab" data-ui="tab" className={styles['tab']} />}
          >
            {tab.icon === undefined ? null : <Icon name={tab.icon} size="sm" />}
            {tab.label}
            {/* A space between the name and the count's words, for the tab's accessible name (flex drops it visually). */}
            {tab.badge === undefined || tab.badge <= 0 ? null : ' '}
            {tab.badge === undefined ? null : (
              <CountBadge
                count={tab.badge}
                tone="neutral"
                {...(tab.badgeLabel === undefined ? {} : { description: tab.badgeLabel })}
              />
            )}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {tabs.map((tab) => (
        <BaseTabs.Panel key={tab.value} value={tab.value} className={styles['panel']}>
          {tab.panel}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}
