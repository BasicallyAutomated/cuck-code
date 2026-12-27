import path from 'node:path';
import { ruleTester } from '../test-utils.ts';
import rule from './no-path-imports.ts';

// A virtual repo: <ROOT>/brand is the aliased directory; files are linted as if they lived in <ROOT>/src.
const ROOT = path.resolve('/repo');
const options = [
  {
    directory: path.join(ROOT, 'brand'),
    root: ROOT,
    alias: '#brand',
    reason: 'honours BRAND_FILE',
    allowTypeImports: true,
  },
];
const at = (file: string) => path.join(ROOT, file);

ruleTester().run('no-path-imports', rule, {
  valid: [
    { code: "import { brand } from '#brand';", filename: at('src/app/theme.ts') },
    // An unrelated src folder that happens to be called brand.
    { code: "import { Preview } from './brand/Preview.tsx';", filename: at('src/features/settings/Appearance.tsx') },
    { code: "import { Preview } from '../brand/Preview.tsx';", filename: at('src/features/settings/x/A.tsx') },
    // Type-only imports are erased; the frozen packages/ui/src/types.ts relies on this.
    { code: "import type { SpaceStep } from '../../../brand/types.ts';", filename: at('packages/ui/src/types.ts') },
    { code: "import { type SpaceStep } from '../../../brand/types.ts';", filename: at('packages/ui/src/types.ts') },
    { code: "export type { BrandConfig } from '../../../brand/types.ts';", filename: at('packages/ui/src/types.ts') },
    // Packages and other directories.
    { code: "import x from 'brand';", filename: at('src/app/a.ts') },
    { code: "import x from '../../brandmark/x.ts';", filename: at('src/app/a.ts') },
    { code: 'const m = import(name);', filename: at('src/app/a.ts') },
  ].map((testCase) => ({ ...testCase, options })),
  invalid: [
    {
      code: "import { brand } from '../../brand/brand.config.ts';",
      filename: at('src/app/theme.ts'),
      errors: [
        {
          messageId: 'pathImport',
          data: {
            directory: 'brand',
            alias: '#brand',
            reason: ' (honours BRAND_FILE)',
            specifier: '../../brand/brand.config.ts',
          },
        },
      ],
    },
    { code: "import '../brand';", filename: at('src/main.tsx'), errors: 1 },
    {
      code: "import logo from '../../../../brand/assets/logo.svg?url';",
      filename: at('packages/ui/src/BrandMark/A.tsx'),
      errors: 1,
    },
    { code: "import x from '/brand/brand.config.ts';", filename: at('src/app/a.ts'), errors: 1 },
    { code: "export { brand } from '../../brand/brand.config.ts';", filename: at('src/app/a.ts'), errors: 1 },
    { code: "export * from '../../brand/derive.ts';", filename: at('src/app/a.ts'), errors: 1 },
    { code: "const m = import('../../brand/brand.config.ts');", filename: at('src/app/a.ts'), errors: 1 },
    { code: 'const m = import(`../../brand/derive.ts`);', filename: at('src/app/a.ts'), errors: 1 },
    // A value import next to a type import is a runtime dependency.
    { code: "import { derive, type X } from '../../brand/derive.ts';", filename: at('src/app/a.ts'), errors: 1 },
  ].map((testCase) => ({ ...testCase, options })),
});
