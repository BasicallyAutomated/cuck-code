/**
 * PluginFrame in jsdom (no frame runs here; ./PluginFrame.browser.test.tsx runs real ones): the plugin's document is
 * the sandbox document holding the plugin runtime then the bundle, a bundle cannot close its script early, and the
 * frame is headless without a view and plain with one.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginManifest } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import type { PluginBridgeHandlers } from '../../types.ts';
import { appFrameDocument } from '../../Apps/AppCodeFrame/document.ts';
import { pluginContent } from './document.ts';
import { PluginFrame } from './PluginFrame.tsx';

afterEach(cleanup);

const MANIFEST: PluginManifest = {
  manifestVersion: 1,
  id: 'test.plugin',
  version: '1.0.0',
  name: 'Test',
  publisher: 'Tests',
  description: 'A plugin under test.',
  permissions: [],
  contributes: { panels: [{ id: 'main', title: 'Main' }] },
};

const never = (): Promise<never> => Promise.reject(new Error('unused'));
const HANDLERS: PluginBridgeHandlers = {
  storageGet: never,
  storageSet: never,
  storageRemove: never,
  storageKeys: never,
  notify: () => undefined,
  openPanel: () => undefined,
  insertIntoComposer: () => Promise.resolve(false),
  conversation: () => null,
};
const title = t('gallery.plugins.pluginFrame.label');

describe('PluginFrame', () => {
  it('runs the plugin runtime then the bundle in the apps sandbox document', () => {
    render(
      <PluginFrame manifest={MANIFEST} source="plugin.onCommand('x', () => 1);" handlers={HANDLERS} title={title} />,
    );
    const frame = screen.getByTitle(title);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    const document = frame.getAttribute('srcdoc') ?? '';
    expect(document).toBe(appFrameDocument(pluginContent("plugin.onCommand('x', () => 1);")));
    expect(document.indexOf("Object.defineProperty(window, 'plugin'")).toBeLessThan(
      document.indexOf("plugin.onCommand('x'"),
    );
    // Headless: out of sight.
    expect(frame.closest('[data-ui="sandbox-frame"]')).toHaveAttribute('data-appearance', 'hidden');
  });

  it('draws a declared view in a plain frame', () => {
    render(
      <PluginFrame
        manifest={MANIFEST}
        source=""
        handlers={HANDLERS}
        title={title}
        view={{ kind: 'panel', id: 'main' }}
      />,
    );
    expect(screen.getByTitle(title).closest('[data-ui="sandbox-frame"]')).toHaveAttribute('data-appearance', 'plain');
  });

  it('a bundle cannot end its script element early', () => {
    const content = pluginContent('const s = "</script><img src=x>";');
    expect(content).not.toContain('</script><img');
    expect(content).toContain('<\\/script><img');
  });
});
