/**
 * local/feature-boundaries — features are isolated folders that can be added or removed on their own.
 *
 *  - Code in src/features/<a>/ never imports src/features/<b>/ (not even types: removing <b> must not
 *    break <a>). Shared code lives in packages/ui/src (visual) or src/app (behaviour).
 *  - Code outside src/features reaches a feature only through its entry files (`route.tsx`, the lazy
 *    route module, and `feature.ts`, the manifest), so a feature's internals can change freely.
 *
 * Each relative / root-absolute specifier is resolved against the importing file and compared with the
 * real features directory. Covers static imports, re-exports and dynamic `import()`.
 */
import path from 'node:path';
import { is, staticString, type Node } from '../ast.ts';
import { defineRule, type RuleContext } from '../rule.ts';

type Options = readonly [
  {
    /** Absolute path of the features directory (src/features). */
    readonly directory: string;
    /** File names (in a feature's root folder) that code outside src/features may import. */
    readonly entries: readonly string[];
    /** Base for root-absolute specifiers ('/src/x') and for the paths in messages; defaults to ESLint's cwd. */
    readonly root?: string;
  },
];

const stripExtension = (file: string): string => file.replace(/\.[cm]?[jt]sx?$/, '');

export default defineRule<Options>({
  meta: {
    type: 'problem',
    docs: { description: 'Features never import each other; the rest of the app reaches them only via entry files.' },
    schema: [
      {
        type: 'object',
        properties: {
          directory: { type: 'string' },
          entries: { type: 'array', items: { type: 'string' } },
          root: { type: 'string' },
        },
        required: ['directory', 'entries'],
        additionalProperties: false,
      },
    ],
    messages: {
      crossFeature:
        "Feature '{{from}}' imports feature '{{to}}' ('{{specifier}}'): features may not import other features. " +
        'Move the shared code to packages/ui/src (visual) or src/app (behaviour) and import it from there in both.',
      internals:
        "'{{specifier}}' is internal to feature '{{to}}': code outside src/features may import only a feature's entry " +
        'files ({{entries}}). Expose it through the entry file, or move shared code to packages/ui/src (visual) or src/app (behaviour).',
    },
  },
  create(context: RuleContext<Options>) {
    const [{ directory, entries, root = context.cwd }] = context.options;
    const features = path.resolve(directory);
    const entryNames = new Set(entries.flatMap((entry) => [entry, stripExtension(entry)]));

    /** The feature id a path belongs to (its first segment under src/features), if any. */
    const featureOf = (file: string): string | undefined => {
      const relative = path.relative(features, file);
      if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
      const [id, ...rest] = relative.split(path.sep);
      return rest.length > 0 ? id : undefined;
    };
    const from = featureOf(context.filename);
    const base = path.dirname(context.filename);

    const check = (source: Node | null | undefined): void => {
      const specifier = staticString(source);
      if (!source || specifier === undefined) return;
      const file = specifier.replace(/[?#].*$/, '');
      let resolved: string;
      if (file.startsWith('./') || file.startsWith('../') || file === '.' || file === '..') {
        resolved = path.resolve(base, file);
      } else if (file.startsWith('/')) {
        resolved = path.join(root, file);
      } else {
        return; // a package or an alias
      }
      const relative = path.relative(features, resolved);
      if (relative.startsWith('..') || path.isAbsolute(relative)) return;
      const [to = '', ...rest] = relative.split(path.sep);
      if (to === from) return;
      if (from !== undefined) {
        context.report({ node: source, messageId: 'crossFeature', data: { from, to, specifier } });
        return;
      }
      const isEntry = rest.length === 1 && entryNames.has(rest[0] ?? '');
      if (!isEntry) {
        context.report({
          node: source,
          messageId: 'internals',
          data: { to: to || path.relative(root, features), specifier, entries: entries.join(', ') },
        });
      }
    };

    return {
      ImportDeclaration(node) {
        check(node.source);
      },
      ExportNamedDeclaration(node) {
        check(node.source);
      },
      ExportAllDeclaration(node) {
        check(node.source);
      },
      ImportExpression(node) {
        if (is(node.source, 'Literal') || is(node.source, 'TemplateLiteral')) check(node.source);
      },
    };
  },
});
