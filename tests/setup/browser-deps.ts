/**
 * Every bare module the browser Vitest projects load — the app, its workers, the browser tests and their
 * harnesses — so Vite optimizes them all before the first test instead of discovering one mid-run and
 * reloading (vitest.config.ts). tests/node/browser-deps.test.ts fails when an import is missing here.
 */
import { FEATURES } from '../../config/features.ts';

/** Whether the Documents tab ships (its spreadsheet's xlsx worker is the one dependency only it loads). */
const SHIPS_DOCUMENTS = (FEATURES as readonly string[]).includes('documents');
/** Whether the Code tab ships (the crew walks and its composer reach two agent-runtime packages nothing else loads). */
const SHIPS_CODE = (FEATURES as readonly string[]).includes('code');

export const BROWSER_DEPS = [
  // main thread
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-router',
  'react-router/dom',
  '@tanstack/react-query',
  'zustand',
  'zustand/vanilla',
  'react-virtuoso',
  'lucide-react',
  'hast-util-to-jsx-runtime',
  'uqr',
  '@base-ui/react/alert-dialog',
  '@base-ui/react/autocomplete',
  '@base-ui/react/checkbox',
  '@base-ui/react/context-menu',
  '@base-ui/react/combobox',
  '@base-ui/react/collapsible',
  '@base-ui/react/csp-provider',
  '@base-ui/react/dialog',
  '@base-ui/react/direction-provider',
  '@base-ui/react/form',
  '@base-ui/react/menu',
  '@base-ui/react/number-field',
  '@base-ui/react/otp-field',
  '@base-ui/react/popover',
  '@base-ui/react/slider',
  '@base-ui/react/preview-card',
  '@base-ui/react/progress',
  '@base-ui/react/radio',
  '@base-ui/react/radio-group',
  '@base-ui/react/select',
  '@base-ui/react/switch',
  '@base-ui/react/tabs',
  '@base-ui/react/toast',
  '@base-ui/react/toggle',
  '@base-ui/react/toggle-group',
  '@base-ui/react/toolbar',
  '@base-ui/react/tooltip',
  '@base-ui/react/use-render',
  // @gen:browser-deps-base-ui (new @base-ui/react/<part> imports go above this line)
  // the coding workspace's engines (packages/ui/src/Code: lazy chunks the editor, diff and terminal load on mount)
  '@codemirror/autocomplete',
  '@codemirror/commands',
  '@codemirror/lang-css',
  '@codemirror/lang-go',
  '@codemirror/lang-html',
  '@codemirror/lang-javascript',
  '@codemirror/lang-json',
  '@codemirror/lang-markdown',
  '@codemirror/lang-python',
  '@codemirror/lang-rust',
  '@codemirror/language',
  '@codemirror/lint',
  '@codemirror/merge',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/highlight',
  '@xterm/xterm',
  '@xterm/addon-fit',
  '@xterm/addon-web-links',
  // the 3D chunk (packages/ui/src/ThreeD/runtime.ts): three.js, its addons and @react-three/fiber
  'three',
  'three/addons/controls/OrbitControls.js',
  'three/addons/loaders/GLTFLoader.js',
  // the model viewer's other formats (packages/ui/src/ThreeD/ModelViewer/model.ts) and the texture viewer's
  // (packages/ui/src/ThreeD/TextureViewer/texture.ts)
  'three/addons/loaders/OBJLoader.js',
  'three/addons/loaders/PLYLoader.js',
  'three/addons/loaders/STLLoader.js',
  'three/addons/loaders/DDSLoader.js',
  'three/addons/loaders/EXRLoader.js',
  'three/addons/loaders/HDRLoader.js',
  'three/addons/loaders/TGALoader.js',
  'three/addons/environments/RoomEnvironment.js',
  '@react-three/fiber',
  // the rich-text editor's lazy chunk (packages/ui/src/RichText): Tiptap's open-source core and extensions
  '@tiptap/core',
  '@tiptap/pm/model',
  '@tiptap/pm/state',
  '@tiptap/pm/view',
  '@tiptap/extension-blockquote',
  '@tiptap/extension-bold',
  '@tiptap/extension-code',
  '@tiptap/extension-code-block',
  '@tiptap/extension-document',
  '@tiptap/extension-hard-break',
  '@tiptap/extension-heading',
  '@tiptap/extension-horizontal-rule',
  '@tiptap/extension-italic',
  '@tiptap/extension-link',
  '@tiptap/extension-list',
  '@tiptap/extension-paragraph',
  '@tiptap/extension-strike',
  '@tiptap/extension-table',
  '@tiptap/extension-text',
  '@tiptap/extensions',
  '@tiptap/suggestion',
  // workers (api.worker, markdown.worker): reached through `new Worker(new URL(…))`, which the dependency
  // scan does not follow — exactly the imports that used to be discovered mid-run
  'zod',
  'unified',
  'remark-parse',
  'remark-gfm',
  'remark-rehype',
  'rehype-sanitize',
  'remend',
  'lowlight',
  'micromark-extension-math',
  'mdast-util-math',
  'katex',
  // the API worker's mock AI accounts (src/api/worker/mock/accounts.ts): the pool and rollover rules
  '@cuckcode/model-routing',
  // the agent runtime's memory tools (packages/agent-runtime/src/tools/memory), reached by the crew walks, and the
  // Code tab composer's `#` note (src/features/code/views/tools): the runtime's instruction-file rules. Both only
  // while the Code tab ships (`pnpm feature:remove code` takes the walks and the composer).
  // The crew's card (src/features/code/views/crew/snapshot.ts) reads the runtime's subagent rules, also Code-only.
  ...(SHIPS_CODE
    ? (['@cuckcode/memory', '@cuckcode/agent-runtime/instructions', '@cuckcode/agent-runtime/subagents'] as const)
    : []),
  // the Code mock's working-policy section (src/mocks/code.mock.ts): the Code API outlives the tab (other code
  // still calls it), so feature:remove keeps its mock and this entry stays with it
  '@cuckcode/agent-runtime/policy',
  // the agent runtime's tool gate (packages/agent-runtime/src/gate/host.ts) reads the tool host's policy rules
  '@cuckcode/tool-host/policy',
  // the API worker's diff-review mock (src/api/worker/mock/code-review.ts) and the quality program's mock data
  // (src/mocks/quality.mock.ts): the runtime's review findings and quality items, kept with the Code API's mock
  '@cuckcode/agent-runtime/review',
  '@cuckcode/agent-runtime/quality',
  // the xlsx worker (Documents › spreadsheets): SheetJS CE's mini build, loaded only while the Documents tab ships
  // (`pnpm feature:remove documents` takes the worker, and this entry with it)
  ...(SHIPS_DOCUMENTS ? (['xlsx/dist/xlsx.mini.min.js'] as const) : []),
  // test helpers
  'vitest-browser-react',
  '@testing-library/react',
] as const;
