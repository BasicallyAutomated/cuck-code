/**
 * WorkbenchNav — a workbench page's grouped navigation (WorkbenchNavProps): per group a heading over a list of
 * links, the current one `aria-current="page"`; `sidebar` rows or a phone's `list` of sections with descriptions.
 * Groups without items are left out.
 */
import { useId, type MouseEvent } from 'react';
import { useInRouter } from '../adapters/router.ts';
import type { WorkbenchNavGroup, WorkbenchNavItem, WorkbenchNavProps } from '../types.ts';
import { Heading } from '../Heading/Heading.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { useRouterLink, type LinkIntentProps } from '../Link/useRouterLink.ts';
import { LinkBase } from '../primitives/LinkBase.tsx';
import styles from './WorkbenchNav.module.css';

type Layout = NonNullable<WorkbenchNavProps['layout']>;

interface ItemProps {
  readonly item: WorkbenchNavItem;
  readonly current: boolean;
  readonly layout: Layout;
}

function ItemContent({ item, layout }: Omit<ItemProps, 'current'>) {
  return (
    <>
      <Icon name={item.icon} size="md" />
      <span className={styles['text']}>
        <span className={styles['name']}>{item.label}</span>
        {layout === 'list' && item.description !== undefined ? (
          <span className={styles['description']}>{item.description}</span>
        ) : null}
      </span>
      {layout === 'list' ? (
        <span className={styles['chevron']}>
          <Icon name="chevronRight" size="sm" />
        </span>
      ) : null}
    </>
  );
}

interface ItemLinkProps extends ItemProps {
  readonly href: string;
  readonly onClick?: ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined;
  readonly intent?: Partial<LinkIntentProps>;
}

function ItemLink({ item, current, layout, href, onClick, intent }: ItemLinkProps) {
  return (
    <LinkBase
      {...intent}
      href={href}
      onClick={onClick}
      variant="item"
      inset
      aria-current={current ? 'page' : undefined}
      className={cx(styles['link'], styles[layout])}
    >
      <ItemContent item={item} layout={layout} />
    </LinkBase>
  );
}

function RouterItem(props: ItemProps) {
  const { href, onClick, intent } = useRouterLink(props.item.to);
  return <ItemLink {...props} href={href} onClick={onClick} intent={intent} />;
}

/** Outside a router (isolated tests, the boot error path) a plain document link. */
function Item(props: ItemProps) {
  return useInRouter() ? <RouterItem {...props} /> : <ItemLink {...props} href={props.item.to} />;
}

interface GroupProps {
  readonly group: WorkbenchNavGroup;
  readonly currentId: string | null | undefined;
  readonly layout: Layout;
  readonly headingLevel: 2 | 3;
}

function Group({ group, currentId, layout, headingLevel }: GroupProps) {
  const headingId = useId();
  return (
    <section className={styles['group']} aria-labelledby={headingId}>
      <Heading level={headingLevel} size="xs" id={headingId}>
        <span className={styles['heading']}>{group.title}</span>
      </Heading>
      <ul className={styles['items']}>
        {group.items.map((item) => (
          <li key={item.id} className={styles['item']}>
            <Item item={item} current={item.id === currentId} layout={layout} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WorkbenchNav({ label, groups, currentId, layout = 'sidebar', headingLevel = 2 }: WorkbenchNavProps) {
  return (
    <nav aria-label={label} className={cx(styles['workbench-nav'], styles[`nav-${layout}`])} data-ui="workbench-nav">
      {groups
        .filter((group) => group.items.length > 0)
        .map((group) => (
          <Group key={group.id} group={group} currentId={currentId} layout={layout} headingLevel={headingLevel} />
        ))}
    </nav>
  );
}
