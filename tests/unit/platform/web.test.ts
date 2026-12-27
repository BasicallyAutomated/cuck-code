/** Web platform adapter: external-URL policy, clipboard paths, theme media, storage, logging. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toAllowedExternalUrl } from '../../../src/lib/external-url.ts';
import { createWebPlatform, formatLogLine } from '../../../src/platform/web.ts';
import type { DetectedPlatform } from '../../../src/lib/platform-detect.ts';

const MAC: DetectedPlatform = { os: 'macos', formFactor: 'desktop', finePointer: true, modKey: 'meta' };

/** A minimal MediaQueryList whose `matches` the test flips. */
function fakeMedia(initial: boolean) {
  const listeners = new Set<() => void>();
  const removed = vi.fn();
  const media = {
    matches: initial,
    addEventListener: (_type: 'change', listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: 'change', listener: () => void) => {
      removed();
      listeners.delete(listener);
    },
    set(matches: boolean) {
      media.matches = matches;
      for (const listener of [...listeners]) listener();
    },
  };
  return { media, removed };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * The external-URL policy must match Rust's `is_external_allowed` exactly: these are the cases of
 * src-tauri/src/navigation.rs's tests (same names), so a change on either side shows up here.
 */
describe('toAllowedExternalUrl (mirrors navigation.rs)', () => {
  it('web_links_pass_unchanged', () => {
    expect(toAllowedExternalUrl('https://example.com/a/b?c=d#e')).toBe('https://example.com/a/b?c=d#e');
    expect(toAllowedExternalUrl('http://example.com')).toBe('http://example.com/');
  });

  it('uppercase_schemes_are_the_same_scheme', () => {
    expect(toAllowedExternalUrl('HTTPS://EXAMPLE.COM/x')).toBe('https://example.com/x');
    expect(toAllowedExternalUrl('HtTp://example.com')).toBe('http://example.com/');
    expect(toAllowedExternalUrl('FILE:///etc/passwd')).toBeNull();
    expect(toAllowedExternalUrl('JAVASCRIPT:alert(1)')).toBeNull();
    expect(toAllowedExternalUrl('MAILTO:a@example.com')).toBe('mailto:a@example.com');
  });

  it.each([
    'file:///C:/Windows/System32/calc.exe',
    'file://server/share/x.lnk',
    'smb://server/share',
    'javascript:alert(document.cookie)',
    'data:text/html,<script>alert(1)</script>',
    'search-ms:query=invoice&crumb=location:\\\\evil.example\\share',
    'ms-settings:privacy',
    'vbscript:msgbox(1)',
    'tel:+15550100',
    'ftp://example.com/',
    'ws://example.com/',
    'tauri://localhost/',
    'about:blank',
  ])('dangerous_and_unknown_schemes_are_refused: %s', (input) => {
    expect(toAllowedExternalUrl(input)).toBeNull();
  });

  it.each(['https://user:secret@example.com/', 'https://example.com@evil.example/', 'http://:pw@example.com/'])(
    'credentials_in_web_links_are_refused: %s',
    (input) => {
      expect(toAllowedExternalUrl(input)).toBeNull();
    },
  );

  it('mailto_keeps_only_address_subject_and_body', () => {
    expect(
      toAllowedExternalUrl(
        'mailto:a@example.com?subject=Hi&cc=x@example.com&bcc=y@example.com&attach=/etc/passwd&body=Yo',
      ),
    ).toBe('mailto:a@example.com?subject=Hi&body=Yo');
    expect(toAllowedExternalUrl('mailto:a@example.com?cc=x@example.com')).toBe('mailto:a@example.com');
  });

  it('mailto_parameter_names_are_case_insensitive', () => {
    expect(toAllowedExternalUrl('mailto:A@Example.com?SUBJECT=x&Body=y')).toBe('mailto:A@Example.com?subject=x&body=y');
  });

  it('mailto_values_are_re_encoded_like_encode_uri_component', () => {
    // `+` is a literal plus in mailto (RFC 6068), a newline stays encoded, spaces become %20.
    expect(toAllowedExternalUrl('mailto:a@example.com?subject=a+b&body=line%0Anext%20line')).toBe(
      'mailto:a@example.com?subject=a%2Bb&body=line%0Anext%20line',
    );
    expect(toAllowedExternalUrl('mailto:a@example.com?subject=caf%C3%A9')).toBe(
      'mailto:a@example.com?subject=caf%C3%A9',
    );
  });

  it('mailto_drops_parameters_that_are_not_utf8', () => {
    expect(toAllowedExternalUrl('mailto:a@example.com?subject=%FF&body=ok')).toBe('mailto:a@example.com?body=ok');
  });

  it('mailto_without_an_address_keeps_its_allowed_parameters', () => {
    expect(toAllowedExternalUrl('mailto:?subject=x&to=a@example.com')).toBe('mailto:?subject=x');
  });

  it('mailto_with_control_characters_in_the_address_is_refused', () => {
    expect(toAllowedExternalUrl('mailto:a@example.com%0D%0ABcc:evil@example.com')).toBeNull();
    expect(toAllowedExternalUrl('mailto:a@example.com%00')).toBeNull();
    // The reviewer's header-injection probes.
    expect(toAllowedExternalUrl('mailto:a@b.com%0D%0ABcc:evil@x.com')).toBeNull();
    expect(toAllowedExternalUrl('mailto:a@b.com%0Abcc=evil@x.com?subject=hi')).toBeNull();
    // C1 controls count too (char::is_control is Unicode Cc): U+0085 NEXT LINE.
    expect(toAllowedExternalUrl('mailto:a@b.com%C2%85')).toBeNull();
  });

  it('decodes like percent_decode_str: a malformed escape stays literal; a non-UTF-8 address is refused', () => {
    // Rust keeps "%zz" as-is (decodeURIComponent would throw and refuse what Rust allows).
    expect(toAllowedExternalUrl('mailto:a%zz@example.com?subject=50%')).toBe('mailto:a%zz@example.com?subject=50%25');
    expect(toAllowedExternalUrl('mailto:a%FF@example.com')).toBeNull();
  });

  it('refuses what is not a URL at all', () => {
    expect(toAllowedExternalUrl('not a url')).toBeNull();
    expect(toAllowedExternalUrl('/relative/path')).toBeNull();
  });
});

describe('formatLogLine', () => {
  it('renders event key=value pairs, quoting values that need it', () => {
    expect(formatLogLine('app.event')).toBe('app.event');
    expect(formatLogLine('app.event', { n: 3, ok: true, kind: 'a b' })).toBe('app.event n=3 ok=true kind="a b"');
  });
});

describe('createWebPlatform', () => {
  it('reports the detected platform', () => {
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    expect(platform).toMatchObject({ kind: 'web', os: 'macos', formFactor: 'desktop', modKey: 'meta' });
    expect(platform.finePointer).toBe(true);
    expect('readNativeTheme' in platform).toBe(false);
  });

  it('follows prefers-color-scheme through matchMedia', () => {
    const { media, removed } = fakeMedia(false);
    const platform = createWebPlatform({ detected: MAC, matchMedia: () => media });
    expect(platform.systemTheme()).toBe('light');
    const seen: string[] = [];
    const stop = platform.subscribeSystemTheme((theme) => seen.push(theme));
    media.set(true);
    expect(platform.systemTheme()).toBe('dark');
    stop();
    media.set(false);
    expect(seen).toEqual(['dark']);
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it('falls back to light without matchMedia', () => {
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    expect(platform.systemTheme()).toBe('light');
    expect(() => {
      platform.subscribeSystemTheme(() => undefined)();
    }).not.toThrow();
  });

  it('opens allowed http(s) URLs in a new browsing context without an opener', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    await expect(platform.openExternal('https://example.com/docs')).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');
  });

  it('refuses disallowed URLs without opening anything', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    await expect(platform.openExternal('javascript:alert(1)')).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('has no native side effects on the web', async () => {
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    await expect(platform.applyThemePreference('dark')).resolves.toBeUndefined();
    await expect(platform.revealWindow()).resolves.toBeUndefined();
    await expect(platform.setZoom(1.5)).resolves.toBeUndefined();
  });

  it('stores through the safe localStorage wrapper', () => {
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    platform.storage.set('test.key', 'v');
    expect(platform.storage.get('test.key')).toBe('v');
    platform.storage.remove('test.key');
    expect(platform.storage.get('test.key')).toBeNull();
  });

  it('logs to the console only in dev surfaces builds', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    createWebPlatform({ detected: MAC, matchMedia: undefined }).log('info', 'test.event', { n: 1 });
    // Vitest runs with dev surfaces on (vite serve): the dev console is the sink.
    expect(info).toHaveBeenCalledWith('test.event n=1');
  });
});

describe('saveFile', () => {
  const stubObjectUrls = (create: (blob: Blob) => string, revoke: (url: string) => void = () => undefined): void => {
    Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true });
  };

  afterEach(() => {
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('hands the file to the browser with a detached download link, then releases its URL', async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:saved');
    const revokeObjectURL = vi.fn();
    stubObjectUrls(createObjectURL, revokeObjectURL);
    const clicked: { href: string; download: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download, attached: this.isConnected });
    });
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    await expect(
      platform.saveFile?.({ name: 'launch-plan.md', type: 'text/markdown;charset=utf-8', data: '# Plan' }),
    ).resolves.toBe(true);
    expect(clicked).toEqual([{ href: 'blob:saved', download: 'launch-plan.md', attached: false }]);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob?.type).toBe('text/markdown;charset=utf-8');
    await expect(blob?.text()).resolves.toBe('# Plan');
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:saved');
  });

  it('says so when the file cannot be handed over', async () => {
    stubObjectUrls(() => {
      throw new Error('blocked');
    });
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    await expect(platform.saveFile?.({ name: 'a.md', type: 'text/markdown', data: 'a' })).resolves.toBe(false);
  });
});

describe('copyText', () => {
  let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

  beforeEach(() => {
    writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
    Reflect.deleteProperty(document, 'execCommand');
  });

  it('starts the Clipboard API write synchronously in a secure context', async () => {
    vi.stubGlobal('isSecureContext', true);
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    const result = platform.copyText('hello');
    // Called before the first await: Safari/WKWebView refuse writes outside the gesture.
    expect(writeText).toHaveBeenCalledWith('hello');
    await expect(result).resolves.toBe(true);
  });

  it('falls back to execCommand outside secure contexts and restores focus', async () => {
    vi.stubGlobal('isSecureContext', false);
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();

    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    await expect(platform.copyText('hello')).resolves.toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(input).toHaveFocus();
    expect(document.querySelector('textarea')).toBeNull();
    input.remove();
  });

  it('falls back when the Clipboard API rejects', async () => {
    vi.stubGlobal('isSecureContext', true);
    writeText.mockRejectedValueOnce(new Error('denied'));
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    const platform = createWebPlatform({ detected: MAC, matchMedia: undefined });
    await expect(platform.copyText('hello')).resolves.toBe(false);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });
});
