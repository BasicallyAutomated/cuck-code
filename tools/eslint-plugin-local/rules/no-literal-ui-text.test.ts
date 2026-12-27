import { describe, expect, it } from 'vitest';
import { fixtureFile, ruleTester, typedRuleTester } from '../test-utils.ts';
import rule, { isSentenceLike } from './no-literal-ui-text.ts';

const sentences = [{ sentences: true }];

describe('isSentenceLike', () => {
  it.each(['Send message', 'Send', 'Hello, world', 'done.', 'Really?', 'Loading…', 'x items loaded'])('%s', (text) => {
    expect(isSentenceLike(text)).toBe(true);
  });
  it.each(['send', 'chat.send', 'primary', 'aria-label', 'UTC', '42', '—', 'sm', 'routeChat'])('not %s', (text) => {
    expect(isSentenceLike(text)).toBe(false);
  });
});

ruleTester().run('no-literal-ui-text (JSX positions)', rule, {
  valid: [
    "const a = <Button>{t('chat.send')}</Button>;",
    'const a = <div className="row" id="x" role="region" />;',
    'const a = <Stack gap="md" align="center" padding="2" as="section" />;',
    'const a = <Foo labelKey="chat.send" itemId="a" onPress={go} data-state="open" aria-describedby="hint" />;',
    'const a = <Kbd chord="Mod+Shift+K" />;',
    'const a = <input type="text" value="abc" />;',
    'const a = <p>{count}</p>;',
    "const a = <p>{'—'} … 42</p>;",
    "document.title = t('shell.routes.chat');",
    "toast(t('settings.saved'));",
    "toastManager.add({ title: t('settings.saved'), type: 'success', priority: 'low' });",
    "const a = <Select options={[{ value: 'dark', label: t('settings.dark') }]} />;",
    "const a = <ScrollAreaViewport style={{ overflow: 'hidden auto' }} />;",
    // Sentence pass is off by default.
    "const label = 'Send message';",
  ],
  invalid: [
    { code: 'const a = <p>Hello</p>;', errors: [{ messageId: 'literal', data: { text: 'Hello' } }] },
    { code: "const a = <p>{'Hello'}</p>;", errors: [{ messageId: 'literal' }] },
    { code: "const a = <p>{ok ? 'Yes' : t('no')}</p>;", errors: [{ messageId: 'literal', data: { text: 'Yes' } }] },
    { code: "const a = <p>{ready && 'Ready'}</p>;", errors: [{ messageId: 'literal' }] },
    { code: "const a = <p>{name ?? 'Anonymous'}</p>;", errors: [{ messageId: 'literal' }] },
    { code: "const a = <p>{'Hi ' + name}</p>;", errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{`Hi ${name}`}</p>;', errors: [{ messageId: 'literal' }] },
    { code: "const a = <ul>{['One', 'Two']}</ul>;", errors: 2 },
    { code: 'const a = <img alt="Logo" src={src} />;', errors: [{ messageId: 'literal', data: { text: 'Logo' } }] },
    { code: 'const a = <div aria-label="Close" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <div title="tip" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <input type="submit" value="Go" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <Button label="Save" />;', errors: [{ messageId: 'literal' }] },
    {
      code: 'const a = <Stack gap="md" heading="Hello" />;',
      errors: [{ messageId: 'literal', data: { text: 'Hello' } }],
    },
    { code: "const a = <Foo text={cond ? 'A' : 'B'} />;", errors: 2 },
    { code: "const a = <Foo aria-label={'Close'} />;", errors: [{ messageId: 'literal' }] },
    { code: "document.title = 'Settings';", errors: [{ messageId: 'literal' }] },
    { code: "toast('Saved');", errors: [{ messageId: 'literal' }] },
    {
      code: "toastManager.add({ title: 'Saved', type: 'success' });",
      errors: [{ messageId: 'literal', data: { text: 'Saved' } }],
    },
    { code: "toast.show({ title: t('a'), description: 'details' });", errors: [{ messageId: 'literal' }] },
    {
      code: "const a = <Menu items={[{ id: 'rename', label: 'Rename', onSelect }]} />;",
      errors: [{ messageId: 'literal', data: { text: 'Rename' } }],
    },
    { code: "const a = <Badge>{'New' as CopyText}</Badge>;", errors: [{ messageId: 'literal' }] },
    { code: "const label = 'send' as CopyText;", errors: [{ messageId: 'castCopyText' }] },
    { code: "const label = <CopyText>'send';", filename: 'file.ts', errors: [{ messageId: 'castCopyText' }] },
  ],
});

ruleTester().run('no-literal-ui-text (sentences)', rule, {
  valid: [
    "import x from 'Some Module';",
    "export * from 'A b';",
    "const o = { 'Hello world': 1 };",
    "type A = 'Hello world';",
    "interface I { 'Hello there': string }",
    "'use client';",
    "console.warn('Something failed:', error);",
    "throw new Error('Could not load');",
    'throw new TypeError(`Bad value ${x}`);',
    "throw 'Unexpected state';",
    "const e = new DOMException('Aborted', 'AbortError');",
    "const s = t('Send message');",
    "if (event.key === 'Enter') go();",
    "switch (kind) { case 'Hello world': break; }",
    "const keys = ['Enter', 'Escape', 'ArrowUp', 'PageDown', 'F10', 'KeyK'];",
    "const chord = 'Mod+Shift+K';",
    "const mime = 'text/plain; charset=utf-8';",
    "const q = matchMedia('(prefers-color-scheme: dark)');",
    "const q = '(prefers-reduced-motion: reduce) and (pointer: fine)';",
    "const els = root.querySelectorAll('input, select');",
    "Composer.displayName = 'Composer';",
    "const v = record['Some Key'];",
    "const has = 'Notification' in window;",
    "const s = 'chat.send';",
    "const v = 'primary';",
    "platform.log('info', 'app-ready');",
    "const url = 'https://example.com/Docs';",
    "const prop = '--color-accent';",
    "window.addEventListener('visibilitychange', onChange);",
    'const cls = `${styles.row} ${styles.active}`;',
    "const a = <Stack gap='md' />;",
    "platform.log('info', 'Theme changed');",
    "services.platform.log('warn', 'Slow start');",
    "logger.warn('Took too long');",
    "log.info('Took too long');",
    "log('Took too long');",
    "console.error('Something failed');",
    "import { info } from '@tauri-apps/plugin-log'; info(`App ready build=${id}`);",
    "import { warn as w, error } from './logger.ts'; error('Something failed');",
    "assert(row, 'Expected a row');",
    "invariant(row, 'Expected a row');",
    "class AppError extends Error { constructor() { super('Something failed'); } }",
    "const e = new ApiError('Request failed', { cause });",
    // Key names that double as labels are fine where they are bound to a key.
    "const CLOSE_KEYS = ['Escape', 'Tab'];",
    "const submitKeys = new Set(['Enter']);",
    "const binding = { key: 'Delete', run };",
    "if (isKey(event, 'Home')) go();",
    "const k = 'ArrowUp';",
    // Machine values: CSS, selectors, token lists, platform probes, error codes, auth headers.
    "const s = { overflow: 'hidden auto', gridTemplateColumns: '1fr auto' };",
    "const s = { transition: 'opacity var(--duration-fast) var(--easing-standard)', willChange: 'transform, opacity' };",
    "const s = { fontVariantNumeric: 'tabular-nums slashed-zero', fontFamily: 'Fixture Sans, system-ui' };",
    "const scrollerStyle = { mask: 'Linear gradient' };",
    "const FOCUSABLE = 'a[href], button:not([disabled]), textarea';",
    "const rel = 'noopener noreferrer';",
    "const sandbox = 'allow-scripts allow-same-origin';",
    "const autoComplete = 'section-chat username';",
    "const link = { rel: 'Noopener', sandbox: 'Allow scripts' };",
    "const mac = platform.startsWith('Mac') || ua.includes('Mac OS X');",
    "const parts = text.split('. ');",
    "const failure = { code: 'NetworkError', kind: 'Timeout', status: 'Failed' };",
    'const init = { headers: { Authorization: `Bearer ${token}` } };',
    'const auth = `Bearer ${token}`;',
    "headers.set('Authorization', 'Basic abc');",
    "const requestHeaders = { 'X-Client': 'Desktop app' };",
  ].map((code) => ({ code, options: sentences })),
  invalid: [
    { code: "const label = 'Send message';", errors: [{ messageId: 'sentence', data: { text: 'Send message' } }] },
    { code: "const label = 'Send';", errors: [{ messageId: 'sentence' }] },
    { code: "const msg = 'done.';", errors: [{ messageId: 'sentence' }] },
    { code: "const nav = [{ label: 'Chat' }];", errors: [{ messageId: 'sentence' }] },
    { code: 'const s = `${count} messages`;', errors: [{ messageId: 'sentence' }] },
    { code: "const [v] = useState('Hello there');", errors: [{ messageId: 'sentence' }] },
    { code: "const x = cond ? 'Yes please' : 'No';", errors: 2 },
    { code: "const x = 'Hello ' + name;", errors: 1 },
    { code: 'const render = () => "Welcome back";', errors: [{ messageId: 'sentence' }] },
    { code: "notify('Saved changes');", errors: [{ messageId: 'sentence' }] },
    {
      code: "class Panel extends Base { constructor() { super('Hello there'); } }",
      errors: [{ messageId: 'sentence' }],
    },
    // Near misses of the diagnostic / error exemptions render text.
    { code: "setError('Failed to load your conversations.');", errors: [{ messageId: 'sentence' }] },
    { code: "showError('Something went wrong, try again');", errors: [{ messageId: 'sentence' }] },
    { code: "reportError('Upload failed');", errors: [{ messageId: 'sentence' }] },
    { code: "toast.error('Could not send message');", errors: [{ messageId: 'sentence' }] },
    { code: "confirmDialog.warn('Delete this conversation?');", errors: [{ messageId: 'sentence' }] },
    { code: "notifications.log('New reply from assistant');", errors: [{ messageId: 'sentence' }] },
    { code: "info('Your message was sent');", errors: [{ messageId: 'sentence' }] },
    { code: "import { info } from './toast.ts'; info('Your message was sent');", errors: [{ messageId: 'sentence' }] },
    // Key names and slash pairs that are labels when they stand alone.
    { code: "const label = 'Delete';", errors: [{ messageId: 'sentence' }] },
    { code: "const items = ['Home', 'Escape'];", errors: 2 },
    { code: "const toggle = 'Show/Hide';", errors: [{ messageId: 'sentence' }] },
    { code: "const answer = 'Yes/No';", errors: [{ messageId: 'sentence' }] },
    // Lowercase prose is not a token list; text-bearing keys in plain objects stay checked.
    { code: "const empty = 'no conversations yet';", errors: [{ messageId: 'sentence' }] },
    { code: "const hint = 'sign-in required';", errors: [{ messageId: 'sentence' }] },
    { code: "const chat = { name: 'New chat' };", errors: [{ messageId: 'sentence' }] },
    { code: "const s = { content: 'Loading more' };", errors: [{ messageId: 'sentence' }] },
    { code: 'const s = `Hello ${name}, welcome`;', errors: [{ messageId: 'sentence' }] },
  ].map((testCase) => ({ ...testCase, options: sentences })),
});

// Prop names deliberately outside NON_TEXT_PROPS: only their declared types exempt them.
const COMPONENTS = `
type FollowOutput = boolean | 'smooth' | 'auto' | ((atBottom: boolean) => boolean | 'smooth');
function Toast(_props: { edge?: 'left' | 'right'; trap?: boolean | 'trap-focus'; follow?: FollowOutput; label?: string; text?: string | number }) {
  return null;
}
`;

// Generic slots: the declared type decides, so a type parameter counts only through its constraint.
const GENERICS = `
function pick<T extends string>(value: T): T { return value; }
function defineNav<const T extends readonly { label: string }[]>(items: T): T { return items; }
function choose<T extends 'Grid view' | 'List view'>(value: T): T { return value; }
function useValue<S>(value: S): S { return value; }
function Select<T extends string>(_props: { value: T; options: readonly T[]; placeholder: T }) { return null; }
function Segmented<T extends 'Grid view' | 'List view'>(_props: { current: T }) { return null; }
interface CSSProperties { textEmphasis?: string }
`;

typedRuleTester().run('no-literal-ui-text (type-aware)', rule, {
  valid: [
    { code: `${COMPONENTS} const a = <Toast edge="right" trap="trap-focus" />;` },
    { code: `${COMPONENTS} const a = <Toast edge={wide ? 'left' : 'right'} />; declare const wide: boolean;` },
    { code: `${COMPONENTS} const a = <Toast follow="smooth" />;` },
    { code: "type KeyName = 'Page Up' | 'Page Down'; const k: KeyName = 'Page Up';", options: sentences },
    { code: "function f(_x: 'Hello world'): void {} f('Hello world');", options: sentences },
    // A constraint that enumerates, explicit type arguments, and receiver-bound type parameters.
    { code: `${GENERICS} choose('Grid view');`, options: sentences },
    { code: `${GENERICS} const a = <Segmented current="List view" />;` },
    { code: `${GENERICS} useValue<'Dark mode' | 'Light mode'>('Dark mode');`, options: sentences },
    {
      code: "declare const modes: Map<string, 'Dark mode' | 'Light mode'>; modes.set('k', 'Dark mode');",
      options: sentences,
    },
    { code: "const modes = new Map<string, 'Dark mode' | 'Light mode'>([['a', 'Light mode']]);", options: sentences },
    { code: "const pair: [number, 'Dark mode'] = [1, 'Dark mode'];", options: sentences },
    { code: "const enabled = new Set<'Dark mode' | 'Light mode'>(['Dark mode']);", options: sentences },
    { code: "type Mode = 'Dark mode' | 'Light mode'; const m = (): Mode => 'Dark mode';", options: sentences },
    { code: `${GENERICS} const s: CSSProperties = { textEmphasis: 'filled sesame' };`, options: sentences },
  ].map((testCase) => ({ ...testCase, filename: fixtureFile() })),
  invalid: [
    { code: `${COMPONENTS} const a = <Toast label="Hello" />;`, errors: [{ messageId: 'literal' }] },
    { code: `${COMPONENTS} const a = <Toast text="Hello" />;`, errors: [{ messageId: 'literal' }] },
    { code: `${COMPONENTS} const a = <Toast follow="smoothly" />;`, errors: [{ messageId: 'literal' }] },
    { code: "const s: string = 'Hello world';", options: sentences, errors: [{ messageId: 'sentence' }] },
    // Type arguments inferred from the literal itself must not turn it into a token.
    {
      code: "const copy = Object.freeze({ empty: 'No conversations yet' });",
      options: sentences,
      errors: [{ messageId: 'sentence' }],
    },
    { code: `${GENERICS} defineNav([{ label: 'Start a new chat' }]);`, options: sentences, errors: 1 },
    { code: `${GENERICS} pick('Something went wrong');`, options: sentences, errors: 1 },
    { code: `${GENERICS} useValue('Hello there');`, options: sentences, errors: 1 },
    { code: "const p = Promise.resolve('Loading your messages');", options: sentences, errors: 1 },
    { code: `${GENERICS} const r = [0].map(() => 'Hello there');`, options: sentences, errors: 1 },
    {
      code: `${GENERICS} const a = <Select value="Dark mode" options={['Dark mode', 'Light mode']} placeholder="Choose a theme" />;`,
      errors: [{ messageId: 'literal' }, { messageId: 'literal' }, { messageId: 'literal' }],
    },
    { code: `${GENERICS} const s = { textEmphasis: 'filled sesame' };`, options: sentences, errors: 1 },
    // A tuple's other members do not lend their types: the slot here is `string`.
    { code: "const pair: ['Dark mode', string] = ['Dark mode', 'Light mode'];", options: sentences, errors: 1 },
    {
      code: "type CopyText = string & { readonly brand: unique symbol }; const s = 'hi' as CopyText;",
      errors: [{ messageId: 'castCopyText' }],
    },
  ].map((testCase) => ({ ...testCase, filename: fixtureFile() })),
});

// Without type information the same token props are reported: the exemption above comes from types.
ruleTester().run('no-literal-ui-text (same cases, untyped)', rule, {
  valid: [],
  invalid: [
    { code: `${COMPONENTS} const a = <Toast edge="right" trap="trap-focus" />;`, errors: 2 },
    { code: "type KeyName = 'Page Up'; const k: KeyName = 'Page Up';", options: sentences, errors: 1 },
  ],
});
