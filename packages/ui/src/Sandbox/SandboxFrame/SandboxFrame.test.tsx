/**
 * SandboxFrame's frame and lifecycle in jsdom (no frame runs here: AppCodeFrame's and PluginFrame's browser tests run
 * real ones): the sandbox token, the referrer policy, the document, the appearances, the lifecycle parser, and that a
 * message from anything but its own frame never reaches the bridge.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { appFrameDocument } from '../../Apps/AppCodeFrame/document.ts';
import { parseSandboxLifecycle, SANDBOX_CHANNEL } from './lifecycle.ts';
import { SANDBOX_TOKENS } from './availability.ts';
import { SandboxFrame } from './SandboxFrame.tsx';

afterEach(cleanup);

const title = t('gallery.plugins.sandboxFrame.label');

describe('SandboxFrame', () => {
  it('a scripts-only sandbox with no referrer and the sandbox document, busy while it starts', () => {
    render(<SandboxFrame html="<p>hi</p>" title={title} onMessage={() => null} />);
    const frame = screen.getByTitle(title);
    expect(frame.getAttribute('sandbox')).toBe(SANDBOX_TOKENS);
    expect(SANDBOX_TOKENS).toBe('allow-scripts');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.getAttribute('srcdoc')).toBe(appFrameDocument('<p>hi</p>'));
    expect(screen.getByRole('region', { name: t('ui.sandboxFrame.starting', { name: title }) })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('hidden: out of sight and out of the tab order, no starting region', () => {
    render(<SandboxFrame html="" title={title} appearance="hidden" onMessage={() => null} />);
    const frame = screen.getByTitle(title);
    expect(frame).toHaveAttribute('tabindex', '-1');
    expect(frame.closest('[data-ui="sandbox-frame"]')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('ignores messages that do not come from its own frame', () => {
    const onMessage = vi.fn(() => null);
    render(<SandboxFrame html="" title={title} onMessage={onMessage} />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { channel: SANDBOX_CHANNEL, id: 1, method: 'storage.keys', params: {} },
          origin: 'null',
        }),
      );
    });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('reads only the three lifecycle messages, clamping the height', () => {
    expect(parseSandboxLifecycle({ channel: SANDBOX_CHANNEL, method: 'ready' })).toEqual({ kind: 'ready' });
    expect(parseSandboxLifecycle({ channel: SANDBOX_CHANNEL, method: 'leaving' })).toEqual({ kind: 'leaving' });
    expect(parseSandboxLifecycle({ channel: SANDBOX_CHANNEL, method: 'resize', height: 99_999 })).toEqual({
      kind: 'resize',
      height: 4_000,
    });
    expect(parseSandboxLifecycle({ channel: SANDBOX_CHANNEL, method: 'resize', height: 'tall' })).toEqual({
      kind: 'other',
    });
    expect(parseSandboxLifecycle({ channel: 'other', method: 'ready' })).toEqual({ kind: 'other' });
    expect(parseSandboxLifecycle({ channel: SANDBOX_CHANNEL, method: 'storage.get' })).toEqual({ kind: 'other' });
  });
});
