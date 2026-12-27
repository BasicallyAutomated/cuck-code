import path from 'node:path';
import { ruleTester } from '../test-utils.ts';
import rule from './feature-boundaries.ts';

// A virtual repo: <ROOT>/src/features holds the features.
const ROOT = path.resolve('/repo');
const options = [{ directory: path.join(ROOT, 'src/features'), entries: ['route.tsx', 'feature.ts'], root: ROOT }];
const at = (file: string) => path.join(ROOT, file);

ruleTester().run('feature-boundaries', rule, {
  valid: [
    // Inside one feature, anything goes.
    { code: "import { x } from './format.ts';", filename: at('src/features/lab/LabPage.tsx') },
    { code: "import { x } from '../state/store.ts';", filename: at('src/features/chat/timeline/Row.tsx') },
    { code: "import { x } from '../../chat/state/store.ts';", filename: at('src/features/chat/timeline/x/Row.tsx') },
    // Features use the shared layers.
    { code: "import { Tile } from '../../ui/index.ts';", filename: at('src/features/lab/LabPage.tsx') },
    { code: "import { useServices } from '../../app/services.ts';", filename: at('src/features/lab/LabPage.tsx') },
    // The app reaches features through their entry files only.
    { code: "const m = import('../features/lab/route.tsx');", filename: at('src/app/routes.ts') },
    { code: "import { lab } from '../features/lab/feature.ts';", filename: at('src/app/features.ts') },
    { code: "import { lab } from '../../src/features/lab/feature';", filename: at('config/x/features.ts') },
    // Packages, aliases and unrelated folders named "features".
    { code: "import x from 'features';", filename: at('src/features/lab/a.ts') },
    { code: "import { brand } from '#brand';", filename: at('src/features/lab/a.ts') },
    { code: "import x from './features/a.ts';", filename: at('packages/ui/src/Thing/A.tsx') },
    { code: 'const m = import(name);', filename: at('src/app/a.ts') },
  ].map((testCase) => ({ ...testCase, options })),
  invalid: [
    {
      code: "import { DashboardWidgetTile } from '../dashboard/widgets.tsx';",
      filename: at('src/features/lab/LabPage.tsx'),
      errors: [
        { messageId: 'crossFeature', data: { from: 'lab', to: 'dashboard', specifier: '../dashboard/widgets.tsx' } },
      ],
    },
    // Types too: removing the other feature must not break this one.
    { code: "import type { X } from '../settings/model.ts';", filename: at('src/features/chat/a.ts'), errors: 1 },
    // Even another feature's entry files.
    { code: "import { lab } from '../lab/feature.ts';", filename: at('src/features/chat/a.ts'), errors: 1 },
    { code: "export { x } from '../../lab/format.ts';", filename: at('src/features/chat/x/a.ts'), errors: 1 },
    { code: "export * from '../lab/format.ts';", filename: at('src/features/chat/a.ts'), errors: 1 },
    { code: "const m = import('../lab/LabPage.tsx');", filename: at('src/features/chat/a.ts'), errors: 1 },
    { code: 'const m = import(`../lab/LabPage.tsx`);', filename: at('src/features/chat/a.ts'), errors: 1 },
    { code: "import x from '/src/features/lab/format.ts';", filename: at('src/features/chat/a.ts'), errors: 1 },
    // Outside src/features: internals are off limits.
    {
      code: "import { SettingsDialog } from '../../features/settings/SettingsDialog.tsx';",
      filename: at('src/app/shell/Host.tsx'),
      errors: [
        {
          messageId: 'internals',
          data: {
            to: 'settings',
            specifier: '../../features/settings/SettingsDialog.tsx',
            entries: 'route.tsx, feature.ts',
          },
        },
      ],
    },
    { code: "import type { X } from '../features/chat/markdown/api.ts';", filename: at('src/dev/a.ts'), errors: 1 },
    // An entry file name below the feature root is not the entry.
    { code: "import x from '../features/chat/sub/route.tsx';", filename: at('src/app/a.ts'), errors: 1 },
    { code: "import x from '../features/index.ts';", filename: at('src/app/a.ts'), errors: 1 },
  ].map((testCase) => ({ ...testCase, options })),
});
