import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { commands, NAMING_STYLES, type CommandInvocation } from '../../commands/index.ts';
import { AgentComposer } from './AgentComposer.tsx';
import { composerCommand } from './command.ts';
import { MODEL_VIEW, useComposerOptionsControl } from './options-control.ts';

/** Stands in for the host's options menu: shows whether the composer opened it, and on which view. */
function OptionsProbe() {
  const control = useComposerOptionsControl();
  return (
    <p role="status" aria-label="options">
      {control?.open === true ? `open:${control.view ?? 'main'}` : 'closed'}
    </p>
  );
}

afterEach(cleanup);

const label = t('gallery.codingWorkspace.agentComposer.label');

function setup(props: Partial<Parameters<typeof AgentComposer>[0]> = {}) {
  const handlers = { onChange: vi.fn(), onSend: vi.fn(), onStop: vi.fn(), onModeChange: vi.fn() };
  render(<AgentComposer label={label} value="fix it" {...handlers} {...props} />);
  return handlers;
}

describe('AgentComposer keyboard (one keyboard for every chat, owner decision D5)', () => {
  it('with enterSends off (touch, or Send on Enter off) Enter is a newline and the button sends', () => {
    const { onSend } = setup({ enterSends: false });
    const field = screen.getByRole('textbox', { name: label });
    expect(field).toHaveAttribute('enterkeyhint', 'enter');
    const enter = fireEvent.keyDown(field, { key: 'Enter' });
    // Not prevented: the textarea breaks the line itself.
    expect(enter).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('by default Enter sends and the field says so', () => {
    setup();
    expect(screen.getByRole('textbox', { name: label })).toHaveAttribute('enterkeyhint', 'send');
  });

  it('Ctrl/⌘ + . opens the options, Ctrl/⌘ + Shift + M opens them on the models', () => {
    const { onSend } = setup({ options: <OptionsProbe /> });
    const field = screen.getByRole('textbox', { name: label });
    const options = screen.getByRole('status', { name: 'options' });
    expect(options).toHaveTextContent('closed');
    expect(fireEvent.keyDown(field, { key: '.', code: 'Period', ctrlKey: true })).toBe(false);
    expect(options).toHaveTextContent('open:main');
    fireEvent.keyDown(field, { key: 'M', code: 'KeyM', metaKey: true, shiftKey: true });
    expect(options).toHaveTextContent(`open:${MODEL_VIEW}`);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('without options the chords are left alone', () => {
    setup();
    const field = screen.getByRole('textbox', { name: label });
    expect(fireEvent.keyDown(field, { key: '.', code: 'Period', ctrlKey: true })).toBe(true);
  });
});

describe('AgentComposer', () => {
  it('Enter sends, Shift+Enter does not, and an input method’s Enter never does', () => {
    const { onSend } = setup();
    const field = screen.getByRole('textbox', { name: label });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('the button sends; with nothing typed it cannot', () => {
    const { onSend } = setup({ value: '  ' });
    expect(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(screen.getByRole('textbox', { name: label }), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('while running the same button stops, Escape stops, and Enter waits', () => {
    const { onSend, onStop } = setup({ running: true });
    const field = screen.getByRole('textbox', { name: label });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.stop') }));
    expect(onStop).toHaveBeenCalledTimes(2);
    // No Send beside Stop without `steer`.
    expect(screen.queryByRole('button', { name: t('ui.chat.sendSlot.send') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('ui.chat.sendSlot.midTurnSend') })).toBeNull();
  });

  it('with steer, a message is sent while it runs (Enter or the Send beside Stop), and Stop still stops', () => {
    const { onSend, onStop } = setup({ running: true, steer: true });
    const field = screen.getByRole('textbox', { name: label });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.midTurnSend') }));
    expect(onSend).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.stop') }));
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onStop).toHaveBeenCalledTimes(2);
  });

  it('with steer and nothing typed, Send still shows beside Stop while it runs, not yet pressable', () => {
    const { onSend } = setup({ running: true, steer: true, value: ' ' });
    const send = screen.getByRole('button', { name: t('ui.chat.sendSlot.midTurnSend') });
    // Disabled but still focusable (the send slot's Send now: aria-disabled, so focus never falls to <body>).
    expect(send).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: t('ui.chat.sendSlot.stop') })).toBeInTheDocument();
  });

  it('shows the mode picker with onModeChange, and reports a new mode', () => {
    const { onModeChange } = setup({ mode: 'ask' });
    const select = screen.getByRole('combobox', { name: t('ui.codeWorkspace.composer.mode') });
    fireEvent.change(select, { target: { value: 'plan' } });
    expect(onModeChange).toHaveBeenCalledWith('plan');
  });

  it('has no mode picker without a mode', () => {
    setup();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

/**
 * A1.15's alias test, for the composer: every command the registry offers on the composer runs from it by BOTH of
 * its aliases (cuck and standard), through the one registry the CLI reads, and nothing else is taken for a command.
 */
describe('AgentComposer commands (@cuckcode/ui/commands)', () => {
  const offered = commands.forSurface('composer');

  function enter(value: string, props: Partial<Parameters<typeof AgentComposer>[0]> = {}) {
    const onCommand = vi.fn((_: CommandInvocation) => true);
    const handlers = setup({ value, onCommand, ...props });
    fireEvent.keyDown(screen.getByRole('textbox', { name: label }), { key: 'Enter' });
    cleanup();
    return { ...handlers, onCommand };
  }

  it('offers commands on the composer', () => {
    expect(offered.length).toBeGreaterThan(5);
  });

  for (const definition of offered) {
    for (const style of NAMING_STYLES) {
      const alias = definition.aliases[style];
      it(`${definition.id} runs as /${alias} (${style})`, () => {
        const text = definition.args.kind === 'text' ? ' with words' : '';
        const { onCommand, onSend, onChange } = enter(`/${alias.toUpperCase()}${text}`);
        expect(onCommand).toHaveBeenCalledTimes(1);
        expect(onCommand.mock.calls[0]?.[0]).toEqual({
          id: definition.id,
          alias,
          text: text.trim(),
          surface: 'composer',
        });
        expect(onSend).not.toHaveBeenCalled();
        expect(onChange).toHaveBeenCalledWith('');
      });
    }
  }

  it('sends as a message what is no composer command', () => {
    const cliOnly = commands.definitions.find((definition) => !definition.surfaces.includes('composer'));
    expect(cliOnly).toBeDefined();
    const messages = [
      `/${cliOnly?.aliases.standard ?? ''}`,
      '/no-such-command',
      'please /stop',
      `/${commands.aliasFor('help.show', 'standard') ?? ''} me with this`,
      '/tmp/build is full',
    ];
    for (const value of messages) {
      const { onCommand, onSend } = enter(value);
      expect(onCommand, value).not.toHaveBeenCalled();
      expect(onSend, value).toHaveBeenCalledTimes(1);
    }
  });

  it('a command the host does not handle is sent as a message', () => {
    const onCommand = vi.fn(() => false);
    const { onSend } = setup({ value: '/stop', onCommand });
    fireEvent.keyDown(screen.getByRole('textbox', { name: label }), { key: 'Enter' });
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('runs a command while the agent works (a message still waits)', () => {
    expect(enter('/safeword', { running: true }).onCommand).toHaveBeenCalledTimes(1);
    expect(enter('keep going', { running: true }).onSend).not.toHaveBeenCalled();
  });

  it('without onCommand every message is sent', () => {
    const { onSend } = setup({ value: '/stop' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: label }), { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('resolves through the registry, by either alias', () => {
    expect(composerCommand('/bulls opus')?.id).toBe('model.select');
    expect(composerCommand('/model opus', commands)?.id).toBe('model.select');
  });
});
