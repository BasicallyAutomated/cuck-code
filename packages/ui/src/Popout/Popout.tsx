/**
 * Popout — the non-intrusive overlay (props and when to use it: ../types.ts). It resolves its preset (a config
 * object from ./presets.ts, with `config` overrides) and hands it to the preset's engine:
 *  - `popover` (most presets): ./PopoutPopover.tsx: triggers, slots, light dismiss, pin and tear-off, the phone
 *    sheet;
 *  - `menu`: Menu's engine for a button trigger (MenuButton), ContextMenu's for `context`/`long-press` triggers.
 * The `tooltip`, `preview` and `suggest` engines have their own components (Tooltip, HoverCard, SuggestionPopup),
 * which read the same registry; through Popout they fall back to the popover engine with the preset's settings.
 *
 * A trigger given as a spec is drawn like Popover's: an IconButton with `icon`, else a Button.
 */
import { isValidElement, type ReactElement } from 'react';
import type { PopoutProps, PopoutTriggerSpec } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { ContextMenu } from '../ContextMenu/ContextMenu.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { MenuButton } from '../Menu/Menu.tsx';
import { resolvePopoutPreset } from './presets.ts';
import { PopoutPopover } from './PopoutPopover.tsx';

function triggerFrom(trigger: PopoutTriggerSpec): ReactElement {
  const badge = trigger.badge === undefined ? {} : { badge: trigger.badge };
  return trigger.icon !== undefined ? (
    <IconButton icon={trigger.icon} label={trigger.label} variant={trigger.variant ?? 'ghost'} {...badge} />
  ) : (
    <Button variant={trigger.variant ?? 'secondary'}>{trigger.label}</Button>
  );
}

export function Popout({
  preset,
  config: overrides,
  trigger,
  anchor,
  label,
  title,
  header,
  children,
  footer,
  actions,
  items,
  open,
  defaultOpen,
  onOpenChange,
  handle,
  ref,
  initialFocus,
}: PopoutProps) {
  const config = resolvePopoutPreset(preset, overrides);
  const element = trigger === undefined ? undefined : isValidElement(trigger) ? trigger : triggerFrom(trigger);

  if (config.engine === 'menu' && items !== undefined && element !== undefined) {
    if (config.triggers.includes('context')) {
      return (
        <ContextMenu label={label} items={items}>
          {element}
        </ContextMenu>
      );
    }
    return (
      <MenuButton
        config={config}
        trigger={element}
        items={items}
        defaultOpen={defaultOpen}
        open={open}
        onOpenChange={onOpenChange}
      />
    );
  }

  return (
    <PopoutPopover
      config={config.engine === 'popover' ? config : { ...config, engine: 'popover' }}
      trigger={element}
      anchor={anchor}
      title={title}
      label={label}
      header={header}
      footer={footer}
      actions={actions}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      handle={handle}
      ref={ref}
      initialFocus={initialFocus}
    >
      {children}
    </PopoutPopover>
  );
}
