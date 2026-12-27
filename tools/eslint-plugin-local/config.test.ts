/**
 * Integration test for eslint.config.js: lints snippets as if they lived at given paths and checks
 * which rules fire. RuleTester covers each rule's logic; this covers the path scoping (files/ignores),
 * which is where boundary configs silently go wrong. Type-aware parsing is switched off (the snippets
 * are virtual files), which none of the asserted rules need.
 */
import path from 'node:path';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');

let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({
    cwd: ROOT,
    overrideConfig: [{ ...tseslint.configs.disableTypeChecked, name: 'test/no-type-info' }],
  });
});

async function ruleIds(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, file) });
  return (result?.messages ?? []).map((message) => message.ruleId ?? `fatal: ${message.message}`);
}

interface Case {
  readonly file: string;
  readonly code: string;
  /** Rule ids that must be reported. */
  readonly reports?: readonly string[];
  /** Rule ids that must NOT be reported (the path is exempt). */
  readonly allows?: readonly string[];
}

function run(title: string, cases: readonly Case[]): void {
  describe(title, () => {
    it.each(cases.map((c) => [`${c.file}: ${c.code.slice(0, 60)}`, c] as const))('%s', async (_name, c) => {
      const ids = await ruleIds(c.file, c.code);
      expect(ids.filter((id) => id.startsWith('fatal'))).toEqual([]);
      for (const id of c.reports ?? []) expect(ids).toContain(id);
      for (const id of c.allows ?? []) expect(ids).not.toContain(id);
    });
  });
}

const BASE_UI =
  "import { Menu } from '@base-ui/react/menu';\nimport { x } from '@base-ui/utils';\nexport const M = [Menu, x];\n";
const ROUTER_LINK = "import { Link } from 'react-router';\nexport const L = Link;\n";
const LUCIDE = "import { Send } from 'lucide-react';\nexport const I = Send;\n";
const VIRTUOSO = "import { Virtuoso } from 'react-virtuoso';\nexport const V = Virtuoso;\n";
const TAURI = "import { getCurrentWindow } from '@tauri-apps/api/window';\nexport const w = getCurrentWindow;\n";
const UNIFIED = "import { unified } from 'unified';\nexport const u = unified;\n";
const ZOD = "import { z } from 'zod';\nexport const s = z.string();\n";

run('import boundaries', [
  { file: 'src/features/chat/Composer.tsx', code: BASE_UI, reports: ['restrict/base-ui-imports'] },
  { file: 'packages/ui/src/Menu/Menu.tsx', code: BASE_UI, allows: ['restrict/base-ui-imports'] },
  { file: 'src/features/chat/Sidebar.tsx', code: ROUTER_LINK, reports: ['restrict/router-link-imports'] },
  { file: 'packages/ui/src/Link/Link.tsx', code: ROUTER_LINK, allows: ['restrict/router-link-imports'] },
  { file: 'packages/ui/src/NavItem/NavItem.tsx', code: ROUTER_LINK, allows: ['restrict/router-link-imports'] },
  {
    file: 'src/features/chat/useGo.ts',
    code: "import { useNavigate } from 'react-router';\nexport const n = useNavigate;\n",
    allows: ['restrict/router-link-imports'],
  },
  { file: 'packages/ui/src/Button/Button.tsx', code: LUCIDE, reports: ['restrict/icon-imports'] },
  { file: 'packages/ui/src/Icon/registry.ts', code: LUCIDE, allows: ['restrict/icon-imports'] },
  { file: 'src/features/chat/sidebar/List.tsx', code: VIRTUOSO, reports: ['restrict/virtuoso-imports'] },
  { file: 'src/features/chat/timeline/ChatTimeline.tsx', code: VIRTUOSO, reports: ['restrict/virtuoso-imports'] },
  {
    file: 'packages/chat-ui/src/ChatTranscript/TranscriptFeed.tsx',
    code: VIRTUOSO,
    allows: ['restrict/virtuoso-imports'],
  },
  { file: 'packages/ui/src/VirtualList/VirtualList.tsx', code: VIRTUOSO, allows: ['restrict/virtuoso-imports'] },
  { file: 'src/platform/web.ts', code: TAURI, reports: ['restrict/tauri-imports'] },
  { file: 'src/platform/tauri/adapter.ts', code: TAURI, allows: ['restrict/tauri-imports'] },
  { file: 'src/app/markdown/render.tsx', code: UNIFIED, reports: ['restrict/main-thread-parser-imports'] },
  { file: 'config/app.config.ts', code: ZOD, reports: ['restrict/main-thread-parser-imports'] },
  { file: 'src/workers/markdown/pipeline.ts', code: UNIFIED, allows: ['restrict/main-thread-parser-imports'] },
  { file: 'src/api/worker/http.ts', code: ZOD, allows: ['restrict/main-thread-parser-imports'] },
  { file: 'src/api/contract/contract.test.ts', code: ZOD, allows: ['restrict/main-thread-parser-imports'] },
  {
    file: 'src/app/markdown/adapter.tsx',
    code: "import { toJsxRuntime } from 'hast-util-to-jsx-runtime';\nimport type { Root } from 'hast';\nimport type { ZodType } from 'zod';\nexport const f = (r: Root, z: ZodType) => [toJsxRuntime, r, z];\n",
    allows: ['restrict/main-thread-parser-imports'],
  },
  {
    file: 'src/app/markdown/adapter.tsx',
    code: "import { toString } from 'hast-util-to-string';\nexport const f = toString;\n",
    reports: ['restrict/main-thread-parser-imports'],
  },
  {
    file: 'src/app/theme.ts',
    code: "import { brand } from '../../brand/brand.config.ts';\nexport const b = brand;\n",
    reports: ['local/no-path-imports'],
  },
  {
    file: 'packages/ui/src/types.ts',
    code: "import type { SpaceStep } from '../../brand/types.ts';\nimport { brand } from '#brand';\nexport type S = SpaceStep;\nexport const b = brand;\n",
    allows: ['local/no-path-imports'],
  },
  {
    // A src folder that happens to be called brand is not the brand.
    file: 'src/features/settings/Appearance.tsx',
    code: "import { Preview } from './brand/Preview.tsx';\nexport const P = Preview;\n",
    allows: ['local/no-path-imports'],
  },
  {
    file: 'src/features/x/Logo.tsx',
    code: "import logo from './logo.svg';\nexport const l = logo;\n",
    reports: ['restrict/svg-imports'],
  },
  {
    file: 'src/features/x/Logo.tsx',
    code: "import logo from './logo.svg?url';\nexport const l = logo;\n",
    reports: ['restrict/svg-imports'],
  },
  {
    file: 'packages/ui/src/BrandMark/BrandMark.tsx',
    code: "import logo from './logo.svg';\nexport const l = logo;\n",
    allows: ['restrict/svg-imports'],
  },
  {
    file: 'src/features/alpha/AlphaPage.tsx',
    code: "import { x } from '../beta/format.ts';\nexport const y = x;\n",
    reports: ['local/feature-boundaries'],
  },
  {
    file: 'src/app/startup.ts',
    code: "import { x } from '../features/chat/format.ts';\nexport const y = x;\n",
    reports: ['local/feature-boundaries'],
  },
  {
    file: 'src/app/routes.ts',
    code: "export const m = () => import('../features/alpha/route.tsx');\n",
    allows: ['local/feature-boundaries'],
  },
  {
    // Tests outside src may reach into a feature to test it.
    file: 'tests/unit/chat/a.test.ts',
    code: "import { x } from '../../../src/features/chat/format.ts';\nexport const y = x;\n",
    allows: ['local/feature-boundaries'],
  },
]);

const dynamicImport = (specifier: string): string => `export const m = import('${specifier}');\n`;

run('import boundaries: dynamic import()', [
  { file: 'src/features/chat/a.ts', code: dynamicImport('@base-ui/react/menu'), reports: ['restrict/base-ui-imports'] },
  {
    file: 'packages/ui/src/Dialog/Dialog.tsx',
    code: dynamicImport('@base-ui/react/dialog'),
    allows: ['restrict/base-ui-imports'],
  },
  { file: 'src/features/chat/a.ts', code: dynamicImport('react-router'), reports: ['restrict/router-link-imports'] },
  { file: 'packages/ui/src/Button/a.ts', code: dynamicImport('lucide-react'), reports: ['restrict/icon-imports'] },
  { file: 'src/features/chat/a.ts', code: dynamicImport('react-virtuoso'), reports: ['restrict/virtuoso-imports'] },
  {
    file: 'src/features/chat/timeline/ChatTimeline.tsx',
    code: dynamicImport('react-virtuoso'),
    reports: ['restrict/virtuoso-imports'],
  },
  {
    file: 'packages/chat-ui/src/ChatTranscript/TranscriptFeed.tsx',
    code: dynamicImport('react-virtuoso'),
    allows: ['restrict/virtuoso-imports'],
  },
  { file: 'src/features/chat/a.ts', code: dynamicImport('@tauri-apps/api/core'), reports: ['restrict/tauri-imports'] },
  { file: 'src/platform/tauri/a.ts', code: dynamicImport('@tauri-apps/api/core'), allows: ['restrict/tauri-imports'] },
  { file: 'src/features/chat/a.ts', code: dynamicImport('zod'), reports: ['restrict/main-thread-parser-imports'] },
  {
    file: 'src/features/chat/a.ts',
    code: 'export const m = import(`rehype-sanitize`);\n',
    reports: ['restrict/main-thread-parser-imports'],
  },
  { file: 'src/features/x/Logo.tsx', code: dynamicImport('./logo.svg'), reports: ['restrict/svg-imports'] },
  {
    file: 'src/app/theme.ts',
    code: dynamicImport('../../brand/brand.config.ts'),
    reports: ['local/no-path-imports'],
  },
  {
    // Route-level code splitting and type queries are not boundary crossings.
    file: 'src/app/routes.tsx',
    code: "export const m = import('../features/chat/ChatRoute.tsx');\nexport type Z = typeof import('zod');\n",
    allows: ['restrict/main-thread-parser-imports', 'restrict/base-ui-imports'],
  },
]);

run('runtime API boundaries', [
  { file: 'src/features/chat/send.ts', code: "export const r = fetch('/x');\n", reports: ['restrict/network-globals'] },
  {
    file: 'src/features/chat/send.ts',
    code: "export const r = window.fetch('/x');\n",
    reports: ['restrict/network-members'],
  },
  {
    file: 'src/api/worker/http.ts',
    code: "export const r = fetch('/x'); export const s = new EventSource('/s');\n",
    allows: ['restrict/network-globals'],
  },
  {
    file: 'src/platform/web.ts',
    code: "export const r = new WebSocket('wss://x');\n",
    allows: ['restrict/network-globals'],
  },
  {
    file: 'src/workers/markdown/markdown.worker.ts',
    code: 'delete (self as { fetch?: unknown }).fetch;\ndelete self.XMLHttpRequest;\n',
    allows: ['restrict/network-members'],
  },
  {
    file: 'src/features/settings/store.ts',
    code: "export const v = localStorage.getItem('k');\n",
    reports: ['restrict/storage-globals'],
  },
  {
    file: 'src/features/settings/store.ts',
    code: 'export const s = window.sessionStorage;\n',
    reports: ['restrict/storage-members'],
  },
  {
    file: 'src/lib/storage.ts',
    code: "export const v = localStorage.getItem('k');\n",
    allows: ['restrict/storage-globals'],
  },
  {
    file: 'src/lib/storage.test.ts',
    code: "export const v = localStorage.getItem('k');\n",
    allows: ['restrict/storage-globals'],
  },
  {
    file: 'src/platform/web.ts',
    code: 'export const s = window.localStorage;\n',
    allows: ['restrict/storage-members'],
  },
  {
    file: 'src/features/chat/idle.ts',
    code: 'requestIdleCallback(() => undefined);\n',
    reports: ['restrict/scheduling-apis'],
  },
  {
    file: 'src/features/chat/idle.ts',
    code: 'export const y = scheduler.yield();\n',
    reports: ['restrict/scheduling-globals'],
  },
  {
    file: 'src/features/chat/idle.ts',
    code: 'export const s = globalThis.scheduler;\n',
    reports: ['restrict/scheduling-apis'],
  },
  {
    file: 'src/lib/schedule.ts',
    code: "export const y = 'scheduler' in globalThis ? scheduler.yield() : requestIdleCallback(() => undefined);\n",
    allows: ['restrict/scheduling-apis', 'restrict/scheduling-globals'],
  },
  { file: 'src/app/os.ts', code: 'export const p = navigator.userAgentData;\n', reports: ['restrict/ua-client-hints'] },
  {
    file: 'src/lib/platform-detect.ts',
    code: 'export const p = navigator.userAgentData;\n',
    reports: ['restrict/ua-client-hints'],
  },
  {
    file: 'packages/ui/src/Dialog/Dialog.tsx',
    code: 'export const w = new CloseWatcher();\n',
    reports: ['restrict/cross-engine-apis'],
  },
  {
    file: 'packages/ui/src/Tooltip/Tooltip.tsx',
    code: 'export const T = () => <div popover="hint" />;\n',
    reports: ['restrict/cross-engine-apis'],
  },
  {
    file: 'packages/ui/src/Menu/Menu.tsx',
    code: 'export const T = () => <div commandfor="m" command="show-popover" />;\n',
    reports: ['restrict/cross-engine-apis'],
  },
  {
    file: 'src/workers/markdown/pipeline.ts',
    code: "export const m = import('./grammars.ts');\n",
    reports: ['restrict/worker-lazy-modules'],
  },
  {
    file: 'src/api/worker/mock/fragments.ts',
    code: "export const m = import('./finance.ts');\n",
    allows: ['restrict/worker-lazy-modules'],
  },
  {
    file: 'src/api/worker/api.worker.ts',
    code: "export const w = new Worker('x.js');\nimportScripts('y.js');\n",
    reports: ['restrict/worker-single-file'],
  },
  {
    file: 'src/features/chat/route.tsx',
    code: "export const m = import('./heavy.ts');\n",
    allows: ['restrict/worker-lazy-modules'],
  },
  {
    file: 'src/workers/markdown/x.ts',
    code: "export const a = new self.Worker('x');\nexport const b = new globalThis.SharedWorker('y');\n",
    reports: ['restrict/worker-single-file'],
  },
]);

const NETWORK_EVASIONS = [
  "export const a = window['fetch']('/x');",
  'const { fetch: f } = globalThis;\nexport const a = f;',
  'export const a = (globalThis as { fetch: typeof fetch }).fetch;',
  'const g: { WebSocket: typeof WebSocket } = globalThis;\nexport const a = g.WebSocket;',
  "export const a = 'EventSource' in window;",
];
const STORAGE_EVASIONS = [
  'export const a = (window as Window).localStorage;',
  'export const a = (globalThis as { localStorage?: Storage }).localStorage;',
  "export const a = window['sessionStorage'];",
  'const { localStorage: s } = window;\nexport const a = s;',
];
const SCHEDULER_EVASIONS = [
  'export const a = (globalThis as { scheduler?: { yield(): Promise<void> } }).scheduler?.yield();',
  'const g: { scheduler?: { yield(): Promise<void> } } = globalThis;\nexport const a = g.scheduler?.yield();',
  "export const a = window['requestIdleCallback'];",
  "export const a = 'scheduler' in globalThis;",
];

run('runtime API boundaries: evasions', [
  ...NETWORK_EVASIONS.map((code) => ({ file: 'src/features/chat/a.ts', code, reports: ['restrict/network-members'] })),
  ...NETWORK_EVASIONS.map((code) => ({ file: 'src/platform/web.ts', code, allows: ['restrict/network-members'] })),
  ...STORAGE_EVASIONS.map((code) => ({ file: 'src/features/chat/a.ts', code, reports: ['restrict/storage-members'] })),
  ...STORAGE_EVASIONS.map((code) => ({ file: 'src/lib/storage.ts', code, allows: ['restrict/storage-members'] })),
  ...SCHEDULER_EVASIONS.map((code) => ({
    file: 'src/features/chat/a.ts',
    code,
    reports: ['restrict/scheduling-apis'],
  })),
  ...SCHEDULER_EVASIONS.map((code) => ({ file: 'src/lib/schedule.ts', code, allows: ['restrict/scheduling-apis'] })),
  {
    file: 'src/features/chat/a.ts',
    code: "export const a = (navigator as unknown as Record<string, unknown>)['userAgentData'];\n",
    reports: ['restrict/ua-client-hints'],
  },
  {
    file: 'src/features/chat/a.ts',
    code: "export const a = (globalThis as Record<string, unknown>)['CloseWatcher'];\n",
    reports: ['restrict/cross-engine-apis'],
  },
  {
    // A component prop named like an invoker attribute is not the attribute.
    file: 'src/features/chat/A.tsx',
    code: 'declare const CommandPalette: (p: { command: string }) => null;\nexport const A = (p: { cmd: string }) => <CommandPalette command={p.cmd} />;\n',
    allows: ['restrict/cross-engine-apis'],
  },
]);

run('security and hygiene (everywhere)', [
  {
    file: 'tools/x/inject.ts',
    code: 'export function f(el: Element, x: string) { el.innerHTML = x; }\n',
    reports: ['restrict/xss-sinks'],
  },
  { file: 'tests/unit/dom.test.ts', code: "document.body['outerHTML'] = '';\n", reports: ['restrict/xss-sinks'] },
  {
    file: 'packages/ui/src/Box/Box.tsx',
    code: 'export const B = (p: { h: string }) => <div dangerouslySetInnerHTML={{ __html: p.h }} />;\n',
    reports: ['restrict/xss-sinks'],
  },
  {
    file: 'src/lib/x.ts',
    code: "document.write('x');\nwindow.document.writeln('y');\n",
    reports: ['restrict/xss-sinks'],
  },
  ...[
    "const o = { 'dangerouslySetInnerHTML': { __html: h } };",
    "const o = { ['dangerouslySetInnerHTML']: { __html: h } };",
    'Object.assign(el, { innerHTML: h });',
    "el.setAttribute('srcdoc', h);",
    "el.setAttribute('onclick', h);",
    'el.srcdoc = h;',
    "document.execCommand('insertHTML', false, h);",
    'frame.contentDocument.write(h);',
  ].map((statement) => ({
    file: 'packages/ui/src/Box/a.ts',
    code: `declare const el: HTMLIFrameElement; declare const frame: HTMLIFrameElement; declare const h: string;\n${statement}\n`,
    reports: ['restrict/xss-sinks'],
  })),
  ...[
    "export const d = new DOMParser().parseFromString('<p></p>', 'text/html');",
    'const d = document;\nd.write("x");',
  ].flatMap((code) => [
    { file: 'src/features/chat/a.ts', code, reports: ['restrict/xss-sinks-src'] },
    // Tests parse fixture markup to inspect it.
    { file: 'src/lib/keyboard.test.ts', code, allows: ['restrict/xss-sinks-src'] },
  ]),
  {
    file: 'packages/ui/src/Box/Frame.tsx',
    code: 'export const F = (p: { h: string }) => <iframe title={p.h} srcDoc={p.h} />;\n',
    reports: ['restrict/xss-sinks'],
  },
  {
    // Reading is not a sink; neither is a stream's write().
    file: 'packages/ui/src/Box/a.ts',
    code: 'export const f = (el: Element, w: WritableStreamDefaultWriter<string>) => {\n  const { innerHTML } = el;\n  return w.write(innerHTML);\n};\n',
    allows: ['restrict/xss-sinks'],
  },
  {
    file: 'scripts/x.ts',
    code: "eval('1');\nexport const f = new Function('a', 'return a');\n",
    reports: ['no-eval', 'no-new-func'],
  },
  { file: 'src/features/chat/log.ts', code: "console.log('x');\n", reports: ['no-console'] },
  { file: 'src/dev/probe.ts', code: "console.log('x');\n", allows: ['no-console'] },
  { file: 'scripts/x.ts', code: "console.log('x');\n", allows: ['no-console'] },
  {
    file: 'tools/x/y.ts',
    code: `export const s = 'a${String.fromCodePoint(0x202e)}b';\n`,
    reports: ['local/no-invisible-characters'],
  },
  { file: 'src/lib/schedule.ts', code: 'requestIdleCallback(() => undefined);\n', reports: ['compat/compat'] },
]);

run('local rule scoping', [
  {
    file: 'src/features/chat/Empty.tsx',
    code: 'export const E = () => <p>Hello</p>;\n',
    reports: ['local/no-literal-ui-text'],
  },
  {
    file: 'src/mocks/chat.mock.tsx',
    code: 'export const E = () => <p>Hello</p>;\n',
    allows: ['local/no-literal-ui-text'],
  },
  {
    file: 'src/features/chat/Empty.test.tsx',
    code: 'export const E = () => <p>Hello</p>;\n',
    allows: ['local/no-literal-ui-text'],
  },
  {
    file: 'src/features/chat/labels.ts',
    code: "export const label = 'Send message';\n",
    reports: ['local/no-literal-ui-text'],
  },
  { file: 'src/theme/x.ts', code: "export const label = 'Dark mode';\n", reports: ['local/no-literal-ui-text'] },
  { file: 'src/lib/keyboard.ts', code: "export const label = 'Send message';\n", allows: ['local/no-literal-ui-text'] },
  {
    file: 'src/copy/en/chat.ts',
    code: "export const chat = { send: 'Send message' };\n",
    allows: ['local/no-literal-ui-text'],
  },
  {
    file: 'src/features/chat/colors.ts',
    code: "export const c = '#ffffff';\n",
    reports: ['local/no-raw-design-values'],
  },
  {
    file: 'packages/ui/src/Box/colors.ts',
    code: "export const c = '12px';\n",
    reports: ['local/no-raw-design-values'],
  },
  { file: 'src/mocks/chat.mock.ts', code: "export const c = '#ffffff';\n", allows: ['local/no-raw-design-values'] },
  {
    file: 'src/features/chat/Row.tsx',
    code: 'export const R = () => <div style={{}} />;\n',
    reports: ['local/no-raw-design-values'],
  },
  {
    file: 'packages/ui/src/Box/Box.tsx',
    code: 'export const R = () => <div style={{}} />;\n',
    allows: ['local/no-raw-design-values'],
  },
  {
    file: 'src/features/chat/Send.tsx',
    code: 'export const S = () => <button type="button" />;\n',
    reports: ['local/restricted-elements'],
  },
  {
    file: 'packages/ui/src/Button/Button.tsx',
    code: 'export const S = () => <button type="button" />;\n',
    reports: ['local/restricted-elements'],
  },
  {
    file: 'packages/ui/src/primitives/Pressable.tsx',
    code: 'export const S = () => <button type="button" />;\n',
    allows: ['local/restricted-elements'],
  },
  {
    file: 'packages/ui/src/Heading/Heading.tsx',
    code: 'export const H = () => <h1 tabIndex={-1} />;\n',
    allows: ['local/restricted-elements'],
  },
  {
    file: 'src/features/chat/Title.tsx',
    code: 'export const H = () => <h1 />;\n',
    reports: ['local/restricted-elements'],
  },
  {
    // The Phase-1 stub exemption is gone: no file outside packages/ui/src/primitives may render a native <button>.
    file: 'packages/ui/src/_stubs.tsx',
    code: 'export const S = () => <button type="button" />;\n',
    reports: ['local/restricted-elements'],
  },
  {
    file: 'src/features/chat/go.ts',
    code: "export const go = (navigate: (p: string) => void) => { navigate('/chat'); };\n",
    reports: ['local/no-route-literals'],
  },
  { file: 'src/app/route-paths.ts', code: "export const p = '/chat';\n", allows: ['local/no-route-literals'] },
]);

// Focus wiring is primitives-only: the same markup is an error in a component and accepted in a primitive.
const SCROLL_REGION =
  'export const R = (p: { label: string }) => <div role="region" aria-label={p.label} tabIndex={0} />;\n';
const FEED_ARTICLE =
  'export const A = (p: { active: boolean; onKeyDown: () => void }) => <article tabIndex={p.active ? 0 : -1} onKeyDown={p.onKeyDown} />;\n';

run('focus wiring', [
  {
    file: 'packages/ui/src/CodeBlock/CodeBlock.tsx',
    code: SCROLL_REGION,
    reports: ['local/restricted-elements', 'jsx-a11y-x/no-noninteractive-tabindex'],
  },
  {
    file: 'packages/ui/src/primitives/FocusRegion.tsx',
    code: SCROLL_REGION,
    allows: ['local/restricted-elements', 'jsx-a11y-x/no-noninteractive-tabindex'],
  },
  {
    file: 'packages/ui/src/VirtualList/VirtualList.tsx',
    code: FEED_ARTICLE,
    reports: ['local/restricted-elements', 'jsx-a11y-x/no-noninteractive-element-interactions'],
  },
  {
    file: 'packages/ui/src/primitives/FeedArticle.tsx',
    code: FEED_ARTICLE,
    allows: ['jsx-a11y-x/no-noninteractive-tabindex', 'jsx-a11y-x/no-noninteractive-element-interactions'],
  },
  {
    // The allowance is narrow: a clickable section is still an a11y error in a primitive.
    file: 'packages/ui/src/primitives/X.tsx',
    code: 'export const X = (p: { go: () => void }) => <section aria-label="x" onClick={p.go} tabIndex={0} />;\n',
    reports: ['jsx-a11y-x/no-noninteractive-element-interactions', 'jsx-a11y-x/no-noninteractive-tabindex'],
  },
]);

describe('rule pairs that would contradict each other', () => {
  // `x!` is forbidden; the stylistic "write `x!` instead of `as T`" rule would send an agent round in circles.
  it.each(['src/features/chat/x.ts', 'scripts/x.ts', 'tests/unit/x.test.ts'])(
    '%s: no-non-null-assertion is on, non-nullable-type-assertion-style is off',
    async (file) => {
      const config = (await new ESLint({ cwd: ROOT }).calculateConfigForFile(path.join(ROOT, file))) as {
        readonly rules: Readonly<Record<string, unknown>>;
      };
      const level = (rule: string): unknown => {
        const value = config.rules[rule];
        return Array.isArray(value) ? value[0] : value;
      };
      expect(level('@typescript-eslint/no-non-null-assertion')).toBe(2);
      expect(level('@typescript-eslint/non-nullable-type-assertion-style')).toBe(0);
    },
  );
});
