/**
 * ComposerMenu — the composer's ONE options menu (A2.40, UI-SPEC § 6.2): everything that shapes the next reply in
 * one place, instead of a row of controls on the composer. The trigger sits at the composer's inline end, before
 * Send: the options glyph and, on wide layouts, the model's short name; a small accent dot (and words for screen
 * readers) while any setting differs from the chat's default.
 *
 * Opens as an anchored popover above the trigger (wide layouts) and as a bottom sheet titled "Options for this
 * chat" on the compact layout (the library Popout's `phone: 'sheet'`): one implementation, both shapes.
 *
 * The body is data (`sections`, rows in a fixed order chosen by the host: what answers → what it may reach → how you
 * talk), so the app and a host such as AutoHUB's LLM Chat build the same menu from their own settings:
 *  - `choice`: a row with the current value that opens a sub-view of options (the model, a session's mode);
 *  - `segmented`: a few options in a row (effort);
 *  - `switch`: on/off at once, the menu stays open (web search, memory);
 *  - `group`: a row that opens a sub-view of switches (connectors, knowledge), with its loading and error states;
 *  - `action`: a row that does something and closes the menu (voice conversation).
 * Rows not offered to the person are simply not passed; a row offered but unusable now carries `disabledReason`
 * (shown under it, and the control is disabled).
 *
 * Keyboard: ↑/↓ (and Home/End) move between rows, Space toggles a switch, Enter or → opens a sub-view, ← or Escape
 * returns from one (Escape on the main view closes the menu, and focus returns to the trigger). The popup is a
 * dialog (it holds switches and a segmented control, which an ARIA menu cannot), with the arrow-key movement of a
 * menu on top.
 */
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import { formatCount, formatPercent } from '@cuckcode/ui/internal/Chat/format.ts';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import type { IconName } from '@cuckcode/ui/internal/Icon/names.ts';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { useLayoutClass } from '@cuckcode/ui/internal/lib/layout-class.ts';
import { useComposerOptionsControl } from '@cuckcode/ui/internal/Code/AgentComposer/options-control.ts';
import { Popout } from '@cuckcode/ui/internal/Popout/Popout.tsx';
import type { PopoutConfig } from '@cuckcode/ui/internal/types.ts';
import { KeyGroupBase } from '@cuckcode/ui/internal/primitives/KeyGroupBase.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { SegmentedControl } from '@cuckcode/ui/internal/SegmentedControl/SegmentedControl.tsx';
import { Spinner } from '@cuckcode/ui/internal/Spinner/Spinner.tsx';
import { Switch } from '@cuckcode/ui/internal/Switch/Switch.tsx';
import { UsageRing } from '@cuckcode/ui/internal/UsageRing/UsageRing.tsx';
import styles from './ComposerMenu.module.css';

/** Text a host passes: catalog copy, or data (a connector's or a model's name), shown as given. */
export type Text = CopyText | string;

/** Data or copy, as the library's strict text props take it (shown as given; never interpolated). */
const asText = (text: Text): CopyText => text as CopyText;

/** One option of a `choice` row (a model, a mode). */
export interface ComposerMenuOption {
  readonly value: string;
  readonly label: Text;
  readonly description?: Text;
  /** Offered but not pickable now: the reason, shown under it. */
  readonly disabledReason?: Text;
}

interface RowBase {
  readonly id: string;
  readonly label: Text;
  /** Offered but unusable now: the control is disabled and this line says why. */
  readonly disabledReason?: Text;
}

export interface ComposerMenuChoice extends RowBase {
  readonly kind: 'choice';
  readonly value: string;
  readonly options: readonly ComposerMenuOption[];
  readonly onChange: (value: string) => void;
}

export interface ComposerMenuSegmented extends RowBase {
  readonly kind: 'segmented';
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: Text }[];
  readonly onChange: (value: string) => void;
}

export interface ComposerMenuSwitch extends RowBase {
  readonly kind: 'switch';
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly description?: Text;
}

export interface ComposerMenuGroup extends RowBase {
  readonly kind: 'group';
  /** The row's value text ("2 on"); omitted: nothing. */
  readonly summary?: Text;
  readonly items: readonly ComposerMenuSwitch[];
  /** Shown in the sub-view when there are no items. */
  readonly empty?: Text;
  /** The items are loading, or failed to (then `onRetry` offers Try again). */
  readonly status?: 'loading' | 'error';
  readonly onRetry?: () => void;
  /** The sub-view opened (fetch its items now). */
  readonly onOpen?: () => void;
}

export interface ComposerMenuAction extends RowBase {
  readonly kind: 'action';
  readonly icon?: IconName;
  readonly onSelect: () => void;
}

export type ComposerMenuItem =
  ComposerMenuChoice | ComposerMenuSegmented | ComposerMenuSwitch | ComposerMenuGroup | ComposerMenuAction;

export interface ComposerMenuProps {
  /** The rows, by section (a hairline between sections). Empty sections are skipped. */
  readonly sections: readonly (readonly ComposerMenuItem[])[];
  /** The model's short name: the trigger shows it beside the glyph on wide layouts. */
  readonly modelName?: string;
  /** A setting differs from the chat's default: the trigger shows a dot. */
  readonly changed?: boolean;
  /** The context window's use, for the header (read-only); omitted: no header. */
  readonly context?: { readonly usedTokens: number; readonly contextWindow: number } | null;
  /** The whole menu is unavailable (nothing can be sent). */
  readonly disabled?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Opens on this row's sub-view (a shortcut to the model list); reset to the main view on every close. */
  readonly view?: string | null;
  readonly onViewChange?: (view: string | null) => void;
  /** The trigger's ref (the composer's tab order and focus return). */
  readonly triggerRef?: RefObject<HTMLButtonElement | null>;
}

/** The popup: above the trigger at its end, no arrow or Close (Escape and outside clicks close it), a sheet on phones. */
const POPUP: Partial<PopoutConfig> = {
  placement: { side: 'top', align: 'end' },
  arrow: false,
  closeButton: false,
  phone: 'sheet',
  ui: 'composer-menu-popup',
};

/** Below this share the header says "<1%". */
const SMALLEST_SHARE = 0.01;

/** The rows of a list: the focus stop in each (the first enabled, tabbable control). */
const ROW = '[data-composer-menu-row]';
const STOP = 'button:not(:disabled):not([tabindex="-1"]), [tabindex="0"]';
/** The first focus stop inside `scope` (a selector): each part of STOP under it. */
const stopIn = (scope: string): string =>
  STOP.split(', ')
    .map((part) => `${scope} ${part}`)
    .join(', ');

function moveFocus(list: HTMLElement, from: Element, step: 1 | -1 | 'first' | 'last'): void {
  const rows = [...list.querySelectorAll<HTMLElement>(ROW)];
  const stops = rows
    .map((row) => row.querySelector<HTMLElement>(STOP))
    .filter((stop): stop is HTMLElement => stop !== null);
  if (stops.length === 0) return;
  const at = stops.findIndex((stop) => stop === from || stop.contains(from) || from.contains(stop));
  const next =
    step === 'first'
      ? 0
      : step === 'last'
        ? stops.length - 1
        : at === -1
          ? 0
          : (at + step + stops.length) % stops.length;
  stops[next]?.focus();
}

function Reason({ text, id }: { readonly text: string | undefined; readonly id: string }) {
  if (text === undefined) return null;
  return (
    <span id={id} className={styles['reason']}>
      {text}
    </span>
  );
}

function DrillRow({
  label,
  value,
  disabledReason,
  onOpen,
}: {
  readonly label: Text;
  readonly value?: string | undefined;
  readonly disabledReason?: string | undefined;
  readonly onOpen: () => void;
}) {
  const reasonId = useId();
  return (
    <div data-composer-menu-row className={styles['row']}>
      <Pressable
        appearance="item"
        inset
        data-ui="composer-menu-row"
        className={styles['drill']}
        disabled={disabledReason !== undefined}
        aria-haspopup="true"
        {...(disabledReason === undefined ? {} : { 'aria-describedby': reasonId })}
        onClick={onOpen}
      >
        <span className={styles['label']}>{label}</span>
        {value === undefined ? null : <span className={styles['value']}>{value}</span>}
        <span className={styles['chevron']} aria-hidden="true">
          <Icon name="chevronRight" size="sm" />
        </span>
      </Pressable>
      <Reason text={disabledReason} id={reasonId} />
    </div>
  );
}

function SwitchRow({ item }: { readonly item: ComposerMenuSwitch }) {
  return (
    <div data-composer-menu-row className={cx(styles['row'], styles['field'])}>
      <Switch
        label={asText(item.label)}
        checked={item.checked}
        onChange={item.onChange}
        disabled={item.disabledReason !== undefined}
        {...(item.disabledReason !== undefined
          ? { description: asText(item.disabledReason) }
          : item.description === undefined
            ? {}
            : { description: asText(item.description) })}
      />
    </div>
  );
}

function MainRow({
  item,
  onOpen,
  onClose,
}: {
  readonly item: ComposerMenuItem;
  readonly onOpen: (id: string) => void;
  /** Closes the menu (an action row closes it after it runs). */
  readonly onClose: () => void;
}) {
  switch (item.kind) {
    case 'choice': {
      const current = item.options.find((option) => option.value === item.value);
      return (
        <DrillRow
          label={item.label}
          value={current?.label}
          disabledReason={item.disabledReason}
          onOpen={() => {
            onOpen(item.id);
          }}
        />
      );
    }
    case 'group':
      return (
        <DrillRow
          label={item.label}
          value={item.summary}
          disabledReason={item.disabledReason}
          onOpen={() => {
            item.onOpen?.();
            onOpen(item.id);
          }}
        />
      );
    case 'segmented':
      return (
        <div data-composer-menu-row className={cx(styles['row'], styles['segmented'])}>
          <span className={styles['label']} aria-hidden="true">
            {item.label}
          </span>
          <SegmentedControl
            label={asText(item.label)}
            value={item.value}
            options={item.options.map((option) => ({ value: option.value, label: asText(option.label) }))}
            onChange={item.onChange}
          />
        </div>
      );
    case 'switch':
      return <SwitchRow item={item} />;
    case 'action':
      return <ActionRow item={item} onClose={onClose} />;
  }
}

function ActionRow({ item, onClose }: { readonly item: ComposerMenuAction; readonly onClose: () => void }) {
  const reasonId = useId();
  return (
    <div data-composer-menu-row className={styles['row']}>
      <Pressable
        appearance="item"
        inset
        data-ui="composer-menu-row"
        className={styles['drill']}
        disabled={item.disabledReason !== undefined}
        {...(item.disabledReason === undefined ? {} : { 'aria-describedby': reasonId })}
        onClick={() => {
          onClose();
          item.onSelect();
        }}
      >
        {item.icon === undefined ? null : (
          <span className={styles['icon']} aria-hidden="true">
            <Icon name={item.icon} size="sm" />
          </span>
        )}
        <span className={styles['label']}>{item.label}</span>
      </Pressable>
      <Reason text={item.disabledReason} id={reasonId} />
    </div>
  );
}

function ChoiceView({ item, onDone }: { readonly item: ComposerMenuChoice; readonly onDone: () => void }) {
  return (
    <div role="radiogroup" aria-label={item.label} className={styles['options']}>
      {item.options.map((option) => {
        const checked = option.value === item.value;
        return (
          <div key={option.value} data-composer-menu-row className={styles['row']}>
            <Pressable
              appearance="item"
              inset
              role="radio"
              aria-checked={checked}
              data-ui="composer-menu-option"
              className={styles['option']}
              disabled={option.disabledReason !== undefined}
              onClick={() => {
                if (!checked) item.onChange(option.value);
                onDone();
              }}
            >
              <span className={styles['option-text']}>
                <span className={styles['option-name']}>{option.label}</span>
                {option.description === undefined ? null : (
                  <span className={styles['option-description']}>{option.description}</span>
                )}
                {option.disabledReason === undefined ? null : (
                  <span className={styles['reason']}>{option.disabledReason}</span>
                )}
              </span>
              <span className={styles['check']} aria-hidden="true">
                {checked ? <Icon name="check" size="sm" /> : null}
              </span>
            </Pressable>
          </div>
        );
      })}
    </div>
  );
}

function GroupView({ item }: { readonly item: ComposerMenuGroup }) {
  const t = useCopy();
  if (item.status === 'loading') {
    return (
      <div className={styles['status']}>
        <Spinner label={t('states.loading')} />
      </div>
    );
  }
  if (item.status === 'error') {
    return (
      <div className={styles['status']}>
        <span className={styles['reason']}>{t('errors.title')}</span>
        {item.onRetry === undefined ? null : (
          <div data-composer-menu-row className={styles['row']}>
            <Pressable appearance="ghost" data-ui="pressable" className={styles['retry']} onClick={item.onRetry}>
              {t('errors.retry')}
            </Pressable>
          </div>
        )}
      </div>
    );
  }
  if (item.items.length === 0) {
    return <p className={styles['empty']}>{item.empty ?? t('states.empty')}</p>;
  }
  return (
    <div role="group" aria-label={item.label}>
      {item.items.map((entry) => (
        <SwitchRow key={entry.id} item={entry} />
      ))}
    </div>
  );
}

function ContextHeader({ usedTokens, contextWindow }: { readonly usedTokens: number; readonly contextWindow: number }) {
  const t = useCopy();
  const share = contextWindow > 0 ? Math.min(1, Math.max(0, usedTokens / contextWindow)) : 0;
  // A share that rounds to 0% but is not empty reads "<1%" (as the ContextMeter does).
  const percent =
    share > 0 && share < SMALLEST_SHARE
      ? t('ui.chat.contextMeter.underOne', { percent: formatPercent(SMALLEST_SHARE) })
      : formatPercent(share);
  return (
    <div className={styles['context']} data-ui="composer-menu-context">
      <span className={styles['label']}>{t('ui.composerMenu.context')}</span>
      <UsageRing value={usedTokens} max={contextWindow} label={t('ui.composerMenu.contextRing', { percent })} />
      <span className={styles['context-value']}>
        {t('ui.composerMenu.contextValue', { percent, window: formatCount(contextWindow) })}
      </span>
    </div>
  );
}

export function ComposerMenu({
  sections,
  modelName,
  changed = false,
  context = null,
  disabled = false,
  open: ownOpenProp,
  onOpenChange: ownOnOpenChange,
  view: ownViewProp,
  onViewChange: ownOnViewChange,
  triggerRef,
}: ComposerMenuProps) {
  const t = useCopy();
  // Not given its own: it follows the composer it sits in (AgentComposer: Ctrl/⌘ + . opens it, Ctrl/⌘ + Shift + M on
  // the models).
  const control = useComposerOptionsControl();
  const outer = ownOpenProp === undefined ? control : null;
  const openProp = ownOpenProp ?? outer?.open;
  const onOpenChange = ownOnOpenChange ?? outer?.onOpenChange;
  const viewProp = ownViewProp !== undefined || outer === null ? ownViewProp : outer.view;
  const onViewChange = ownOnViewChange ?? outer?.onViewChange;
  const compact = useLayoutClass() === 'compact';
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownView, setOwnView] = useState<string | null>(null);
  const open = openProp ?? ownOpen;
  const view = viewProp === undefined ? ownView : viewProp;
  const listRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // Where focus goes after a view swap: the sub-view's first option (or Back), or the row it was opened from. Moved
  // in a layout effect, in the commit that removed the focused row, so focus never rests on the popup itself.
  const refocus = useRef<{ readonly to: 'sub' } | { readonly to: 'main'; readonly from: string | null } | null>(null);
  const setView = (next: string | null): void => {
    refocus.current = next === null ? { to: 'main', from: view } : { to: 'sub' };
    if (viewProp === undefined) setOwnView(next);
    onViewChange?.(next);
  };
  useLayoutEffect(() => {
    const wanted = refocus.current;
    const list = listRef.current;
    if (wanted === null || list === null) return;
    refocus.current = null;
    if (wanted.to === 'sub') {
      (list.querySelector<HTMLElement>(stopIn(ROW)) ?? backRef.current)?.focus();
      return;
    }
    const from =
      wanted.from === null
        ? null
        : list.querySelector<HTMLElement>(stopIn(`[data-row-id="${CSS.escape(wanted.from)}"]`));
    (from ?? list.querySelector<HTMLElement>(stopIn(ROW)))?.focus();
  });
  const setOpen = (next: boolean): void => {
    if (openProp === undefined) setOwnOpen(next);
    onOpenChange?.(next);
    if (!next) {
      if (viewProp === undefined) setOwnView(null);
      else onViewChange?.(null);
    }
  };

  const rows = sections.filter((section) => section.length > 0);
  const current = view === null ? undefined : rows.flat().find((item) => item.id === view);
  const sub = current !== undefined && (current.kind === 'choice' || current.kind === 'group') ? current : undefined;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const list = listRef.current;
    if (list === null || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as Element;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        moveFocus(list, target, 1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        moveFocus(list, target, -1);
        return;
      case 'Home':
        event.preventDefault();
        moveFocus(list, target, 'first');
        return;
      case 'End':
        event.preventDefault();
        moveFocus(list, target, 'last');
        return;
      case 'ArrowRight': {
        // A drill row opens its sub-view (the segmented control keeps its own ←/→).
        if (sub !== undefined || target.closest('[aria-haspopup="true"]') === null) return;
        event.preventDefault();
        (target as HTMLElement).click();
        return;
      }
      case 'ArrowLeft':
      case 'Escape':
        if (sub === undefined) return;
        // Back to the main view; Escape there closes the menu.
        event.preventDefault();
        event.stopPropagation();
        setView(null);
        return;
      default:
    }
  };

  const triggerName =
    modelName === undefined || modelName === ''
      ? t('ui.composerMenu.trigger')
      : t('ui.composerMenu.triggerWithModel', { model: modelName });
  const trigger = (
    <Pressable
      ref={triggerRef}
      appearance="ghost"
      data-ui="composer-menu-trigger"
      className={cx(styles['trigger'], compact && styles['compact'])}
      disabled={disabled}
      aria-label={changed ? `${triggerName}, ${t('ui.composerMenu.changed')}` : triggerName}
    >
      <span className={styles['glyph']} aria-hidden="true">
        <Icon name="options" size="sm" />
        {changed ? <span className={styles['dot']} data-ui="composer-menu-changed" /> : null}
      </span>
      {compact || modelName === undefined ? null : (
        <span className={styles['model']} aria-hidden="true">
          {modelName}
        </span>
      )}
    </Pressable>
  );

  let body: ReactNode;
  if (sub !== undefined) {
    body = (
      <>
        <div className={styles['subhead']}>
          <Pressable
            ref={backRef}
            appearance="ghost"
            inset
            data-ui="composer-menu-back"
            className={styles['back']}
            aria-label={t('ui.composerMenu.back')}
            onClick={() => {
              setView(null);
            }}
          >
            <Icon name="chevronLeft" size="sm" />
          </Pressable>
          <span id={titleId} className={styles['subtitle']}>
            {sub.label}
          </span>
        </div>
        {sub.kind === 'choice' ? (
          <ChoiceView
            item={sub}
            onDone={() => {
              setView(null);
            }}
          />
        ) : (
          <GroupView item={sub} />
        )}
      </>
    );
  } else {
    body = (
      <>
        {context === null ? null : (
          <ContextHeader usedTokens={context.usedTokens} contextWindow={context.contextWindow} />
        )}
        {rows.map((section, index) => (
          <div key={section[0]?.id ?? index} className={styles['section']}>
            {section.map((item) => (
              <div key={item.id} data-row-id={item.id} className={styles['slot']}>
                <MainRow
                  item={item}
                  onOpen={(id) => {
                    setView(id);
                  }}
                  onClose={() => {
                    setOpen(false);
                  }}
                />
              </div>
            ))}
          </div>
        ))}
      </>
    );
  }

  return (
    <Popout
      preset="popover"
      config={POPUP}
      trigger={trigger}
      label={t('ui.composerMenu.title')}
      {...(compact ? { title: t('ui.composerMenu.title') } : {})}
      open={open}
      onOpenChange={setOpen}
    >
      <KeyGroupBase
        ref={listRef}
        label={sub === undefined ? t('ui.composerMenu.title') : asText(sub.label)}
        className={cx(styles['menu'], compact && styles['sheet'])}
        data-ui="composer-menu"
        data-view={sub === undefined ? 'main' : sub.id}
        onKeyDown={onKeyDown}
      >
        {body}
      </KeyGroupBase>
    </Popout>
  );
}
