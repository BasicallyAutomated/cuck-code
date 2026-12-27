/**
 * local/no-path-imports — a directory that has an import alias is imported only through the alias.
 *
 * The brand is imported as '#brand' everywhere in src so BRAND_FILE can swap it in one place; a
 * relative path into brand/ would pin the default brand. A pattern on the specifier text cannot tell
 * `../../brand/x.ts` (the root brand/ directory) from `./brand/Preview.tsx` (an unrelated src folder),
 * so this rule resolves each relative / root-absolute specifier against the importing file and
 * compares it with the real directory. Covers static imports, re-exports and dynamic `import()`.
 */
import path from 'node:path';
import { is, staticString, type Node } from '../ast.ts';
import { defineRule, type RuleContext } from '../rule.ts';

type Options = readonly [
  {
    /** Absolute path of the aliased directory. */
    readonly directory: string;
    /** The specifier to use instead, e.g. '#brand'. */
    readonly alias: string;
    /** Why, appended to the message. */
    readonly reason?: string;
    /** Type-only imports are erased and cannot pin a runtime module. */
    readonly allowTypeImports?: boolean;
    /** Base for root-absolute specifiers ('/brand/x'); defaults to ESLint's cwd. */
    readonly root?: string;
  },
];

const isTypeOnly = (
  kind: string | undefined,
  specifiers: readonly Node[],
  specifierKind: 'importKind' | 'exportKind',
) =>
  kind === 'type' ||
  (specifiers.length > 0 &&
    specifiers.every((specifier) => (specifier as Node & Readonly<Record<string, unknown>>)[specifierKind] === 'type'));

export default defineRule<Options>({
  meta: {
    type: 'problem',
    docs: { description: 'Import an aliased directory through its alias, never by a path.' },
    schema: [
      {
        type: 'object',
        properties: {
          directory: { type: 'string' },
          alias: { type: 'string' },
          reason: { type: 'string' },
          allowTypeImports: { type: 'boolean' },
          root: { type: 'string' },
        },
        required: ['directory', 'alias'],
        additionalProperties: false,
      },
    ],
    messages: {
      pathImport: "Import {{directory}}/ through '{{alias}}'{{reason}}, never by path ('{{specifier}}').",
    },
  },
  create(context: RuleContext<Options>) {
    const [{ directory, alias, reason = '', allowTypeImports = false, root = context.cwd }] = context.options;
    const target = path.resolve(directory);
    const from = path.dirname(context.filename);

    const check = (source: Node | null | undefined, typeOnly: boolean): void => {
      const specifier = staticString(source);
      if (!source || specifier === undefined || (typeOnly && allowTypeImports)) return;
      const file = specifier.replace(/[?#].*$/, '');
      let resolved: string;
      if (file.startsWith('./') || file.startsWith('../') || file === '.' || file === '..') {
        resolved = path.resolve(from, file);
      } else if (file.startsWith('/')) {
        resolved = path.join(root, file);
      } else {
        return; // a package or an alias
      }
      if (resolved !== target && !resolved.startsWith(target + path.sep)) return;
      context.report({
        node: source,
        messageId: 'pathImport',
        data: {
          directory: path.relative(root, target) || target,
          alias,
          reason: reason ? ` (${reason})` : '',
          specifier,
        },
      });
    };

    return {
      ImportDeclaration(node) {
        check(node.source, isTypeOnly(node.importKind, node.specifiers, 'importKind'));
      },
      ExportNamedDeclaration(node) {
        check(node.source, isTypeOnly(node.exportKind, node.specifiers, 'exportKind'));
      },
      ExportAllDeclaration(node) {
        check(node.source, node.exportKind === 'type');
      },
      ImportExpression(node) {
        if (is(node.source, 'Literal') || is(node.source, 'TemplateLiteral')) check(node.source, false);
      },
    };
  },
});
