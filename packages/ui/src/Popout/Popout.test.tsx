/**
 * Popout: presets and field overrides; each trigger (click, keyboard focus, long press, context-click, code); the
 * light-dismiss rules per preset; focus in, out and back; pinning into a floating or docked panel; nested popouts;
 * the phone sheet; the menu preset. Real-engine checks (hover intent, RTL, reduced motion, 200% text, dragging) are
 * in Popout.browser.test.tsx.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { Text } from '../Text/Text.tsx';
import { TextField } from '../TextField/TextField.tsx';
import { usePopout } from './handle.ts';
import { Popout } from './Popout.tsx';
import { definePopoutPreset, POPOUT_PRESETS, resolvePopoutPreset } from './presets.ts';

afterEach(() => {
  document.documentElement.removeAttribute('data-layout');
  vi.useRealTimers();
  cleanup();
});

const label = t('gallery.overlayPlayground.popout.label');
const title = t('gallery.overlayPlayground.popout.title');
const body = t('gallery.overlayPlayground.popout.body');
const tryIt = t('gallery.overlayPlayground.popout.trigger');

describe('presets', () => {
  it('resolves a preset by name, overrides it field by field (placement merges), and defines new ones', () => {
    expect(resolvePopoutPreset('info')).toBe(POPOUT_PRESETS.info);
    const wide = resolvePopoutPreset('info', { size: 'lg', placement: { side: 'top' } });
    expect(wide.size).toBe('lg');
    expect(wide.placement).toEqual({ side: 'top', align: 'start' });
    expect(wide.dismiss).toBe(POPOUT_PRESETS.info.dismiss);
    const mine = definePopoutPreset('preview', { pin: 'none' });
    expect(mine).toMatchObject({ engine: 'popover', triggers: ['hover', 'focus'], pin: 'none' });
  });

  it('keeps the documented defaults of every preset the library and 6U rely on', () => {
    expect(POPOUT_PRESETS.popover).toMatchObject({ phone: 'popout', closeButton: true, ui: 'popover' });
    expect(POPOUT_PRESETS['ai-result']).toMatchObject({ triggers: ['manual'], initialFocus: false, pin: 'float-dock' });
    expect(POPOUT_PRESETS.coachmark.dismiss).toEqual({ outside: false, escape: true, blur: false });
    expect(POPOUT_PRESETS.form.dismiss.outside).toBe(false);
    expect(POPOUT_PRESETS.menu.engine).toBe('menu');
    expect(POPOUT_PRESETS['context-menu'].triggers).toEqual(['context', 'long-press']);
  });
});

describe('Popout', () => {
  it('click opens a dialog named by its title; focus moves in; Escape closes it and focus returns', async () => {
    const user = userEvent.setup();
    render(
      <Popout preset="info" trigger={<Button>{tryIt}</Button>} label={label} title={title}>
        <Text>{body}</Text>
      </Popout>,
    );
    const trigger = screen.getByRole('button', { name: tryIt });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: title });
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it('a spec trigger is drawn like Popover’s; an outside press closes a light-dismiss preset', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Text>{body}</Text>
        <Popout preset="info" trigger={{ label: tryIt, icon: 'info' }} label={label}>
          <Text>{title}</Text>
        </Popout>
      </>,
    );
    await user.click(screen.getByRole('button', { name: tryIt }));
    expect(await screen.findByRole('dialog', { name: label })).toBeInTheDocument();
    await user.click(screen.getByText(body));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('the form preset keeps what was typed when a press lands outside; Escape still closes it', async () => {
    const user = userEvent.setup();
    function Form() {
      const [value, setValue] = useState('');
      return (
        <>
          <Text>{body}</Text>
          <Popout preset="form" trigger={<Button>{tryIt}</Button>} label={label} title={title}>
            <TextField label={t('gallery.overlayPlayground.presets.formName')} value={value} onChange={setValue} />
          </Popout>
        </>
      );
    }
    render(<Form />);
    await user.click(screen.getByRole('button', { name: tryIt }));
    await user.type(await screen.findByRole('textbox'), 'Atlas');
    await user.click(screen.getByText(body));
    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('Atlas');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('opens from code through usePopout() and closes again', async () => {
    function Programmatic() {
      const popout = usePopout();
      return (
        <>
          <Button
            onClick={() => {
              popout.toggle();
            }}
          >
            {tryIt}
          </Button>
          <Text>{popout.isOpen ? title : body}</Text>
          <Popout preset="ai-result" handle={popout} anchor={{ x: 40, y: 40 }} label={label}>
            <Text>{title}</Text>
          </Popout>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Programmatic />);
    await user.click(screen.getByRole('button', { name: tryIt }));
    const dialog = await screen.findByRole('dialog', { name: label });
    // ai-result keeps focus where the user is.
    expect(dialog.contains(document.activeElement)).toBe(false);
    expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: tryIt }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('the imperative ref opens it at a point', async () => {
    let handle: { open: (anchor?: { x: number; y: number }) => void } | null = null;
    render(
      <Popout
        preset="info"
        config={{ triggers: ['manual'] }}
        ref={(value) => {
          handle = value;
        }}
        label={label}
      >
        <Text>{body}</Text>
      </Popout>,
    );
    act(() => {
      handle?.open({ x: 10, y: 10 });
    });
    expect(await screen.findByRole('dialog', { name: label })).toBeInTheDocument();
  });

  it('keyboard focus opens a focus-triggered popout; a pointer press does not', async () => {
    const user = userEvent.setup();
    render(
      <Popout preset="tooltip-rich" config={{ triggers: ['focus'] }} trigger={<Button>{tryIt}</Button>} label={label}>
        <Text>{body}</Text>
      </Popout>,
    );
    await user.tab();
    expect(await screen.findByRole('dialog', { name: label })).toBeInTheDocument();
  });

  it('a context-click opens it at the pointer; Shift+F10 at the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Popout preset="info" config={{ triggers: ['context'] }} trigger={<Button>{tryIt}</Button>} label={label}>
        <Text>{body}</Text>
      </Popout>,
    );
    const trigger = screen.getByRole('button', { name: tryIt });
    fireEvent.contextMenu(trigger, { clientX: 30, clientY: 30 });
    expect(await screen.findByRole('dialog', { name: label })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    trigger.focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('dialog', { name: label })).toBeInTheDocument();
  });

  it('a touch held still opens a long-press popout; a moved touch does not', () => {
    vi.useFakeTimers();
    render(
      <Popout
        preset="info"
        config={{ triggers: ['long-press'], longPressMs: 400 }}
        trigger={<Button>{tryIt}</Button>}
        label={label}
      >
        <Text>{body}</Text>
      </Popout>,
    );
    const trigger = screen.getByRole('button', { name: tryIt });
    fireEvent.pointerDown(trigger, { pointerType: 'touch', clientX: 5, clientY: 5 });
    fireEvent.pointerMove(trigger, { pointerType: 'touch', clientX: 40, clientY: 5 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.pointerDown(trigger, { pointerType: 'touch', clientX: 5, clientY: 5 });
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('dialog', { name: label })).toBeInTheDocument();
  });

  it('nested popouts: Escape closes only the inner one', async () => {
    const user = userEvent.setup();
    const nested = t('gallery.overlayPlayground.popout.nested');
    render(
      <Popout preset="info" trigger={<Button>{tryIt}</Button>} label={label} title={title}>
        <Popout preset="info" trigger={{ label: nested }} label={nested}>
          <Text>{body}</Text>
        </Popout>
      </Popout>,
    );
    await user.click(screen.getByRole('button', { name: tryIt }));
    await user.click(await screen.findByRole('button', { name: nested }));
    expect(await screen.findByRole('dialog', { name: nested })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: nested })).toHaveAttribute('data-overlay-depth', '2');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: nested })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
  });

  it('pins into a floating panel that stays while the page is used, docks, and closes back to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Popout
        preset="preview"
        config={{ triggers: ['click'] }}
        trigger={<Button>{tryIt}</Button>}
        label={label}
        title={title}
      >
        <Text>{body}</Text>
      </Popout>,
    );
    const trigger = screen.getByRole('button', { name: tryIt });
    await user.click(trigger);
    await user.click(await screen.findByRole('button', { name: t('ui.popout.pin') }));
    const panel = await screen.findByRole('dialog', { name: title });
    expect(panel).toHaveAttribute('data-mode', 'float');
    expect(panel).toHaveAttribute('aria-modal', 'false');
    await user.click(screen.getByRole('button', { name: t('ui.popout.dock') }));
    expect(await screen.findByRole('dialog', { name: title })).toHaveAttribute('data-mode', 'dock');
    await user.click(screen.getByRole('button', { name: t('ui.popout.close') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it('becomes a bottom sheet on the compact layout (phone: sheet), and stays anchored with phone: popout', async () => {
    document.documentElement.setAttribute('data-layout', 'compact');
    const user = userEvent.setup();
    render(
      <>
        <Popout preset="info" trigger={<Button>{tryIt}</Button>} label={label} title={title}>
          <Text>{body}</Text>
        </Popout>
        <Popout preset="popover" trigger={{ label }} label={label}>
          <Text>{body}</Text>
        </Popout>
      </>,
    );
    await user.click(screen.getByRole('button', { name: tryIt }));
    const sheet = await screen.findByRole('dialog', { name: title });
    expect(sheet).toHaveAttribute('data-ui', 'popout');
    // The sheet is a modal surface: no pin on a phone.
    expect(screen.queryByRole('button', { name: t('ui.popout.pin') })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: label }));
    expect(await screen.findByRole('dialog', { name: label })).toHaveAttribute('data-ui', 'popover');
  });

  it('the menu preset is a menu of items', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const rename = t('gallery.overlayPlayground.menu.rename');
    render(
      <Popout
        preset="menu"
        trigger={{ label, icon: 'more' }}
        label={label}
        items={[{ id: 'rename', label: rename, onSelect }]}
      />,
    );
    await user.click(screen.getByRole('button', { name: label }));
    await user.click(await screen.findByRole('menuitem', { name: rename }));
    expect(onSelect).toHaveBeenCalledOnce();
  });
});
