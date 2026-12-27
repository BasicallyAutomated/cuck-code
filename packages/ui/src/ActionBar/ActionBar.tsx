/**
 * ActionBar — a wrapping row of a thing's actions (props and when to use it: ../types.ts): a Button per action, an
 * IconButton for `iconOnly` ones (named by `label`, which is also its tooltip), a Link for one that goes somewhere
 * (`to`), then a More menu (./MoreMenu.tsx: the menu loads only for a bar that has an overflow). A `role="group"`
 * named by `label`, so the buttons read as the actions of one thing; `fill` stacks full-width buttons (a card's call
 * to action).
 */
import { t } from '../adapters/strings.ts';
import type { ActionBarProps, ActionSpec } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { Link } from '../Link/Link.tsx';
import { cx } from '../lib/cx.ts';
import styles from './ActionBar.module.css';
import { MoreMenu } from './MoreMenu.tsx';

function Action({
  action,
  size,
  fill,
  touch,
}: {
  readonly action: ActionSpec;
  readonly size: 'sm' | 'md';
  readonly fill: boolean;
  readonly touch: boolean;
}) {
  if (action.to !== undefined) {
    return (
      <span className={cx(styles['link'], styles[size])}>
        <Link to={action.to}>{action.label}</Link>
      </span>
    );
  }
  const described = action.describedBy === undefined ? {} : { 'aria-describedby': action.describedBy };
  const ref = action.ref === undefined ? {} : { ref: action.ref };
  if (action.iconOnly === true && action.icon !== undefined && !fill) {
    return (
      <IconButton
        icon={action.icon}
        label={action.label}
        variant={action.variant ?? 'ghost'}
        size={size}
        {...(action.disabled === true || action.loading === true ? { disabled: true } : {})}
        {...described}
        onClick={action.onSelect}
      />
    );
  }
  return (
    <Button
      variant={action.variant ?? 'secondary'}
      size={size}
      fullWidth={fill}
      touch={touch}
      {...(action.icon === undefined ? {} : { icon: action.icon })}
      {...(action.disabled === undefined ? {} : { disabled: action.disabled })}
      {...(action.loading === undefined ? {} : { loading: action.loading })}
      {...described}
      {...ref}
      onClick={action.onSelect}
    >
      {action.label}
    </Button>
  );
}

export function ActionBar({
  label,
  actions,
  overflow,
  overflowLabel,
  align = 'start',
  fill = false,
  size = 'sm',
  touch = false,
}: ActionBarProps) {
  const more = !fill && overflow !== undefined && overflow.length > 0;
  if (actions.length === 0 && !more) return null;
  return (
    <div
      {...(label === undefined ? {} : { role: 'group', 'aria-label': label })}
      className={cx(styles['action-bar'], styles[align], fill && styles['fill'])}
      data-ui="action-bar"
    >
      {actions.map((action) => (
        <Action key={action.id} action={action} size={size} fill={fill} touch={touch} />
      ))}
      {more ? <MoreMenu label={overflowLabel ?? t('ui.actionBar.more')} items={overflow} /> : null}
    </div>
  );
}
