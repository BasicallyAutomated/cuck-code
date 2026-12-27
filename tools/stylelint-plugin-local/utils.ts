/**
 * Shared plumbing for the local Stylelint rules. Erasable TS only: stylelint.config.js imports this tree
 * straight from disk through Node's type stripping.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import stylelint from 'stylelint';
import type { Plugin, PostcssResult, Rule, RuleContext, RuleMessages } from 'stylelint';

// `postcss` is only a transitive dependency (pnpm does not hoist it, and we may not add one), so the node
// types are derived from the root type stylelint hands to every rule instead of being imported.
export type PostcssRoot = Parameters<ReturnType<Rule>>[0];
export type ChildNode = PostcssRoot['nodes'][number];
export type Declaration = Extract<ChildNode, { type: 'decl' }>;
export type AtRule = Extract<ChildNode, { type: 'atrule' }>;
export type StyleRule = Extract<ChildNode, { type: 'rule' }>;
export type AnyNode = ChildNode | PostcssRoot;

/** Repository root, resolved from this file so lint results do not depend on the caller's cwd. */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const { report, ruleMessages, validateOptions } = stylelint.utils;

/** The linted file as a repo-relative POSIX path, or undefined for anonymous input (stdin / `code` without a name). */
export function repoRelativePath(root: PostcssRoot): string | undefined {
  const file = root.source?.input.file;
  if (file === undefined) return undefined;
  return path.relative(REPO_ROOT, path.resolve(file)).split(path.sep).join('/');
}

/**
 * Structural view of a parent chain. postcss types Root/Document/Container parents nominally and they do not
 * unify under exactOptionalPropertyTypes, while walking up only needs `type` and `parent`.
 */
interface ParentLink {
  readonly type: string;
  readonly parent?: ParentLink | undefined;
}

/** Ancestors, innermost first. */
export function* ancestors(node: ChildNode): Generator<ParentLink> {
  for (let parent: ParentLink | undefined = node.parent; parent !== undefined; parent = parent.parent) yield parent;
}

/** Enclosing at-rules, innermost first. */
export function* enclosingAtRules(node: ChildNode): Generator<AtRule> {
  for (const parent of ancestors(node)) if (parent.type === 'atrule') yield parent as unknown as AtRule;
}

/** True when an enclosing at-rule satisfies `predicate`. */
export function hasEnclosingAtRule(node: ChildNode, predicate: (atRule: AtRule) => boolean): boolean {
  for (const atRule of enclosingAtRules(node)) if (predicate(atRule)) return true;
  return false;
}

/** At-rule params with comments stripped, whitespace collapsed and lowercased, for exact comparisons. */
export function normalizeParams(params: string): string {
  return params
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*:\s*/g, ': ')
    .trim()
    .toLowerCase();
}

/**
 * Offset of the declaration value inside the declaration's source string (what `report({ index })` is relative
 * to). Mirrors stylelint's own declarationValueIndex.
 */
export function declarationValueIndex(decl: Declaration): number {
  return decl.prop.length + (decl.raws.between ?? ':').length;
}

/** The value exactly as written (comments included), so parsed offsets line up with the source. */
export function rawDeclarationValue(decl: Declaration): string {
  const raw = decl.raws.value as { raw?: string } | undefined;
  return raw?.raw ?? decl.value;
}

export interface LocalRuleSpec<P, S, M extends RuleMessages> {
  readonly name: string;
  readonly messages: M;
  readonly fixable?: boolean;
  readonly primaryOptionArray?: boolean;
  /** Validates options (via validateOptions) and returns false to skip the rule. */
  readonly validate: (result: PostcssResult, primary: P, secondary: S | undefined) => boolean;
  readonly lint: (
    root: PostcssRoot,
    result: PostcssResult,
    primary: P,
    secondary: S | undefined,
    context: RuleContext,
  ) => Promise<void> | void;
}

/** Builds a namespaced plugin; `meta.url` points at the rule source so editors can jump to the docs comment. */
export function createLocalRule<P, S, M extends RuleMessages>(spec: LocalRuleSpec<P, S, M>, sourceUrl: string): Plugin {
  const rule = ((primary: P, secondary: S | undefined, context: RuleContext) =>
    async (root: PostcssRoot, result: PostcssResult) => {
      if (!spec.validate(result, primary, secondary)) return;
      await spec.lint(root, result, primary, secondary, context);
    }) as Rule<P, S, M>;
  rule.ruleName = spec.name;
  rule.messages = spec.messages;
  rule.meta = { url: sourceUrl, fixable: spec.fixable ?? false };
  if (spec.primaryOptionArray === true) rule.primaryOptionArray = true;
  return stylelint.createPlugin(spec.name, rule);
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
