/**
 * AppCodeFrame's frame and document (jsdom: no frame runs here; ./AppCodeFrame.browser.test.tsx runs real ones): the
 * sandbox token, the referrer policy, the name, the document's CSP and runtime, the runtime-page mode, the notice in a
 * build where a `srcdoc` frame cannot run.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeAppDocument } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import type { AppBridgeHandlers } from '../../types.ts';
import { AppCodeFrame } from './AppCodeFrame.tsx';
import { appFrameDocument, appRuntimePage } from './document.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
});

const APP: CodeAppDocument = {
  schemaVersion: 1,
  kind: 'code',
  html: '<p id="hello">Hello</p>',
  permissions: { storage: true, ai: false, fetchOrigins: [] },
};

const never = (): Promise<never> => Promise.reject(new Error('unused'));
const HANDLERS: AppBridgeHandlers = {
  storageGet: never,
  storageSet: never,
  storageRemove: never,
  storageKeys: never,
  ask: never,
  fetchUrl: never,
};
const title = t('gallery.apps.appCodeFrame.label');

describe('AppCodeFrame', () => {
  it('frames the app in a scripts-only sandbox, named, with no referrer, while it starts', () => {
    render(<AppCodeFrame document={APP} title={title} handlers={HANDLERS} />);
    const frame = screen.getByTitle(title);
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.hasAttribute('allow')).toBe(false);
    expect(frame.getAttribute('srcdoc')).toBe(appFrameDocument(APP.html));
    expect(screen.getByRole('region', { name: t('ui.sandboxFrame.starting', { name: title }) })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('loads the runtime page of the user-content origin instead, when there is one', () => {
    render(
      <AppCodeFrame
        document={APP}
        title={title}
        handlers={HANDLERS}
        runtimeUrl="https://usercontent.example-apps.com/runtime.html"
      />,
    );
    const frame = screen.getByTitle(title);
    expect(frame.getAttribute('src')).toBe('https://usercontent.example-apps.com/runtime.html');
    expect(frame.hasAttribute('srcdoc')).toBe(false);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('says it cannot run where a srcdoc frame cannot (a CSP-enforcing build without a user-content origin)', async () => {
    vi.stubEnv('DEV', false);
    vi.resetModules();
    const { AppCodeFrame: Frame } = await import('./AppCodeFrame.tsx');
    // A fresh module graph has a fresh strings adapter slot: hand it the one the test setup built.
    const [{ installStringsAdapter }, { appStrings }] = await Promise.all([
      import('../../adapters/strings.ts'),
      import('../../../../../src/app/strings-adapter.ts'),
    ]);
    installStringsAdapter(appStrings);
    render(<Frame document={APP} title={title} handlers={HANDLERS} />);
    expect(screen.queryByTitle(title)).toBeNull();
    expect(screen.getByText(t('ui.sandboxFrame.unavailableTitle', { name: title }))).toBeInTheDocument();
  });
});

describe('the frame document', () => {
  it('puts a strict CSP and the runtime before the app', () => {
    const html = appFrameDocument(APP.html);
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
    for (const directive of [
      "default-src 'none'",
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      "frame-src 'none'",
      "object-src 'none'",
    ]) {
      expect(csp).toContain(directive);
    }
    expect(csp).not.toMatch(/https?:|'self'|\*/);
    expect(html.indexOf('app-bridge/1')).toBeLessThan(html.indexOf('<p id="hello">'));
    expect(html).not.toContain('%APP%');
    // The app's HTML goes in verbatim, `$` patterns included.
    expect(appFrameDocument('<p>$& $1 %APP%</p>')).toContain('<p>$& $1 %APP%</p>');
  });

  it('the runtime page is the same document, waiting for the app', () => {
    expect(appRuntimePage()).toBe(appFrameDocument(''));
  });
});
