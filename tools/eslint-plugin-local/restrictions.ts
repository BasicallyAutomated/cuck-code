/**
 * Path-scoped restrictions built from ESLint's own `no-restricted-*` rules.
 *
 * Flat config replaces (never merges) a rule's options when a later config object matches the same
 * file, so one `no-restricted-imports` entry cannot say "Base UI only in packages/ui/src" AND "lucide only in
 * the icon registry" — the narrower scope would silently drop the other ban. Each restriction is
 * therefore registered as its own rule id (`restrict/<name>`) backed by the core implementation, with
 * its own `files`/`ignores`. A violation names the boundary it crossed.
 *
 * Imports use typescript-eslint's `no-restricted-imports` (a superset of core that understands
 * `import type`), extended to dynamic `import('x')`: the core rules only see static declarations, and
 * lazy-loading a heavy dependency (a Base UI dialog, Virtuoso, a parser) is exactly how a boundary
 * gets crossed. The rest use the core rules.
 */
import type { ESLint, Linter, Rule } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import { staticString, type ImportExpression, type Node } from './ast.ts';

export type RestrictionKind = 'imports' | 'globals' | 'properties' | 'syntax';

export interface Restriction {
  /** Rule id suffix; violations are reported as `restrict/<name>`. */
  readonly name: string;
  readonly kind: RestrictionKind;
  readonly files: readonly string[];
  readonly ignores?: readonly string[];
  /** Options of the underlying `no-restricted-<kind>` rule (everything after the severity). */
  readonly options: readonly unknown[];
}

type ImportDeclarationVisitor = (node: Node) => void;

/**
 * Applies an import rule to `import('x')` too, by handing its ImportDeclaration visitor a synthesized
 * `import * as _ from 'x'` at the expression's location — the same technique typescript-eslint uses for
 * `import x = require('x')`. The namespace specifier stands for "every export", so `importNames`
 * restrictions (react-router's Link) apply as well; `allowTypeImports` does not, since import() is a
 * runtime load. Non-literal specifiers are left alone.
 */
function withDynamicImports(rule: Rule.RuleModule): Rule.RuleModule {
  return {
    meta: rule.meta ?? {},
    create(context) {
      const visitors = rule.create(context);
      const checkDeclaration = visitors.ImportDeclaration as ImportDeclarationVisitor | undefined;
      if (!checkDeclaration) return visitors;
      return {
        ...visitors,
        ImportExpression(node: Rule.Node) {
          const expression = node as unknown as ImportExpression;
          const value = staticString(expression.source);
          if (value === undefined) return;
          const { loc, range } = expression;
          const location = { loc, range, parent: expression.parent };
          checkDeclaration({
            ...location,
            type: 'ImportDeclaration',
            importKind: 'value',
            attributes: [],
            source: { ...location, type: 'Literal', value, raw: JSON.stringify(value) },
            specifiers: [
              { ...location, type: 'ImportNamespaceSpecifier', local: { ...location, type: 'Identifier', name: '_' } },
            ],
          } as unknown as Node);
        },
      };
    },
  };
}

function implementation(kind: RestrictionKind): Rule.RuleModule {
  const rule =
    kind === 'imports'
      ? (tseslint.plugin as ESLint.Plugin).rules?.['no-restricted-imports']
      : // eslint-disable-next-line @typescript-eslint/no-deprecated -- the only public handle on core rule implementations; aliasing them is the point
        builtinRules.get(`no-restricted-${kind}`);
  if (!rule) throw new Error(`restrictions: no implementation for no-restricted-${kind}`);
  return kind === 'imports' ? withDynamicImports(rule) : rule;
}

export function restrictions(list: readonly Restriction[]): Linter.Config[] {
  const rules: Record<string, Rule.RuleModule> = {};
  const configs: Linter.Config[] = [];
  for (const { name, kind, files, ignores = [], options } of list) {
    if (name in rules) throw new Error(`restrictions: duplicate name "${name}"`);
    rules[name] = implementation(kind);
    configs.push({
      name: `restrict/${name}`,
      files: [...files],
      ignores: [...ignores],
      rules: { [`restrict/${name}`]: ['error', ...options] },
    });
  }
  return [{ name: 'restrict/plugin', plugins: { restrict: { meta: { name: 'restrict' }, rules } } }, ...configs];
}
