/**
 * local/token-math — raw design values must not reach a design-bearing ("strict", see ../strict-values.ts)
 * property through the indirections declaration-strict-value accepts without looking inside: any
 * calc()/min()/max()/clamp() and any var().
 *
 *  1. Math in a strict property (calc, min, max, clamp; nested groups included): every leaf is var(--token),
 *     env(safe-area-inset-*), a unitless number, a percentage, zero, or 100 of a viewport/container unit
 *     (`calc(100dvh - var(--layout-header-height))`: the whole viewport is geometry, like 100%). At least one
 *     leaf is a token/env reference, so `calc(0.5)` cannot launder a literal. Math in non-strict properties
 *     (sizing, transforms) is left alone: the bare property accepts raw non-px lengths as well, and checking the
 *     math only would push authors from `min(65ch, 100%)` to a less careful `65ch`.
 *  2. Fallbacks: never on generated tokens (local/known-token guarantees they exist, so a fallback is dead code
 *     or a way around the tokens). A fallback on a Base UI runtime variable or a private property is checked as
 *     a value of the property consuming it (rule 3), since it applies whenever the variable is unset.
 *  3. A component-private property (`--_x: …`) is checked against every strict property that consumes it in this
 *     file, directly or through other private properties: each word must be accepted by all of them exactly as
 *     declaration-strict-value would accept it written in place (`--_o: 1` may feed opacity but not z-index), and
 *     strings and functions other than var()/env()/math are rejected. One consumed only by non-strict properties
 *     is as unrestricted as they are; one consumed nowhere in the file is held to the neutral values, because
 *     whatever inherits it is out of sight.
 * Zero in any unit counts as neutral. Raw colors are not repeated here: color-no-hex / color-named /
 * function-disallowed-list cover every value, custom properties included.
 */
import { acceptsWord, isNeutralWord, isStrictProperty } from '../strict-values.ts';
import {
  createLocalRule,
  declarationValueIndex,
  rawDeclarationValue,
  report,
  ruleMessages,
  validateOptions,
  type Declaration,
} from '../utils.ts';
import {
  FULL_EXTENT_UNITS,
  parseDimension,
  parseValue,
  walkValue,
  type FunctionNode,
  type ValueNode,
} from '../value-parser.ts';
import { isBaseUiVariable } from './known-token.ts';

export const ruleName = 'local/token-math';

export const messages = ruleMessages(ruleName, {
  rawLeaf: (leaf: string, fn: string) =>
    `Unexpected raw value "${leaf}" in ${fn}(): use var(--token), env(safe-area-inset-*), a unitless number or a percentage`,
  noToken: (fn: string) => `Expected ${fn}() to reference at least one token`,
  function: (name: string, fn: string) => `Unexpected ${name}() inside ${fn}()`,
  env: (name: string) => `Unexpected env(${name}): only env(safe-area-inset-*) is allowed`,
  tokenFallback: (name: string) =>
    `Unexpected fallback in var(${name}): generated tokens always exist, so a fallback is dead code or a way around the tokens`,
  rawFallback: (leaf: string, target: string) => `Unexpected "${leaf}" in a var() fallback for ${target}: use a token`,
  rawCustomProperty: (leaf: string, prop: string, target: string) =>
    `Unexpected "${leaf}" in "${prop}" (used by ${target}): use a token`,
});

const MATH_FUNCTIONS = new Set(['calc', 'min', 'max', 'clamp']);
const REFERENCE_FUNCTIONS = new Set(['var', '-var']);
const SAFE_AREA = /^safe-area-inset-(?:top|right|bottom|left)$/;
const OPERATORS = new Set(['+', '-']);
const UNUSED = 'no declaration in this file';

interface Problem {
  readonly node: ValueNode;
  readonly message: string;
}

/**
 * What a value is checked against. `accepts === null` means an open (non-strict) consumer: only fallbacks on
 * generated tokens are reported there.
 */
interface Context {
  readonly accepts: ((word: string) => boolean) | null;
  /** The consuming properties, quoted, for messages. */
  readonly target: string;
  /** Message for a rejected word, string or function (`name()`). */
  readonly raw: (leaf: string) => string;
}

/** 'all' checks every word; 'functions' only looks into functions (top-level words belong to strict-value). */
type Mode = 'all' | 'functions';

const OPEN: Context = { accepts: null, target: '', raw: () => '' };

const isZero = (word: string): boolean => parseDimension(word)?.number === 0;

/** Numbers that are not design values inside math: unitless, %, zero in any unit, and 100 viewport units. */
function isNeutralNumber(word: string): boolean {
  const dim = parseDimension(word);
  if (dim === undefined) return false;
  return (
    dim.unit === '' || dim.unit === '%' || dim.number === 0 || (dim.number === 100 && FULL_EXTENT_UNITS.has(dim.unit))
  );
}

const referenceName = (fn: FunctionNode): string => {
  const first = fn.nodes[0];
  return first?.type === 'word' ? first.value : '';
};

const fallbackContext = (ctx: Context): Context =>
  ctx.accepts === null ? OPEN : { ...ctx, raw: (leaf) => messages.rawFallback(leaf, ctx.target) };

/** Nodes after the first top-level comma (var()/env() fallbacks may themselves contain commas). */
function fallbackOf(fn: FunctionNode): readonly ValueNode[] | undefined {
  const comma = fn.nodes.findIndex((node) => node.type === 'div' && node.value === ',');
  return comma === -1 ? undefined : fn.nodes.slice(comma + 1);
}

function checkReference(fn: FunctionNode, ctx: Context, problems: Problem[]): void {
  const fallback = fallbackOf(fn);
  if (fallback === undefined) return;
  const name = referenceName(fn);
  if (!name.startsWith('--_') && !isBaseUiVariable(name)) {
    problems.push({ node: fn, message: messages.tokenFallback(name) });
    return;
  }
  checkNodes(fallback, fallbackContext(ctx), 'all', problems);
}

/** Returns whether the env() is a safe-area inset (counts as a reference inside math). */
function checkEnv(fn: FunctionNode, ctx: Context, problems: Problem[]): boolean {
  const name = referenceName(fn);
  const safeArea = SAFE_AREA.test(name);
  if (!safeArea && ctx.accepts !== null) problems.push({ node: fn, message: messages.env(name) });
  const fallback = fallbackOf(fn);
  if (fallback !== undefined) checkNodes(fallback, fallbackContext(ctx), 'all', problems);
  return safeArea;
}

/** Math in a strict context: returns whether a token/env reference was found. */
function checkMath(fn: FunctionNode, outer: string, ctx: Context, problems: Problem[]): boolean {
  let referencesToken = false;
  for (const node of fn.nodes) {
    if (node.type === 'div') continue;
    if (node.type === 'word') {
      if (!OPERATORS.has(node.value) && !isNeutralNumber(node.value)) {
        problems.push({ node, message: messages.rawLeaf(node.value, outer) });
      }
      continue;
    }
    if (node.type === 'string') {
      problems.push({ node, message: messages.rawLeaf(node.value, outer) });
      continue;
    }
    const name = node.name.toLowerCase();
    if (name === '' || MATH_FUNCTIONS.has(name)) {
      referencesToken = checkMath(node, outer, ctx, problems) || referencesToken;
    } else if (REFERENCE_FUNCTIONS.has(name)) {
      checkReference(node, ctx, problems);
      referencesToken = true;
    } else if (name === 'env') {
      referencesToken = checkEnv(node, ctx, problems) || referencesToken;
    } else {
      problems.push({ node, message: messages.function(node.name, outer) });
    }
  }
  return referencesToken;
}

function checkFunction(fn: FunctionNode, ctx: Context, mode: Mode, problems: Problem[]): void {
  const name = fn.name.toLowerCase();
  if (REFERENCE_FUNCTIONS.has(name)) {
    checkReference(fn, ctx, problems);
  } else if (name === 'env') {
    checkEnv(fn, ctx, problems);
  } else if (MATH_FUNCTIONS.has(name) && ctx.accepts !== null) {
    if (!checkMath(fn, name, ctx, problems)) problems.push({ node: fn, message: messages.noToken(name) });
  } else if (mode === 'all' && ctx.accepts !== null) {
    // declaration-strict-value rejects any other function in a strict property, so indirection must too.
    problems.push({ node: fn, message: ctx.raw(`${fn.name}()`) });
  } else {
    checkNodes(fn.nodes, ctx, mode, problems);
  }
}

function checkNodes(nodes: readonly ValueNode[], ctx: Context, mode: Mode, problems: Problem[]): void {
  for (const node of nodes) {
    if (node.type === 'div') continue;
    if (node.type === 'function') {
      checkFunction(node, ctx, mode, problems);
    } else if (mode === 'all' && ctx.accepts !== null) {
      const ok = node.type === 'word' && (isZero(node.value) || ctx.accepts(node.value));
      if (!ok) problems.push({ node, message: ctx.raw(node.value) });
    }
  }
}

const quoteList = (props: Iterable<string>): string => [...props].map((prop) => `"${prop}"`).join(', ');

interface Entry {
  readonly decl: Declaration;
  readonly nodes: readonly ValueNode[];
}

/** Private property → the declarations (property names) that reference it directly. */
function referenceGraph(entries: readonly Entry[]): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const { decl, nodes } of entries) {
    // Custom property names are case-sensitive; standard property names are not.
    const consumer = decl.prop.startsWith('--') ? decl.prop : decl.prop.toLowerCase();
    walkValue(nodes, (node) => {
      if (node.type !== 'function' || !REFERENCE_FUNCTIONS.has(node.name.toLowerCase())) return;
      const name = referenceName(node);
      if (!name.startsWith('--_')) return;
      let consumers = graph.get(name);
      if (consumers === undefined) graph.set(name, (consumers = new Set()));
      consumers.add(consumer);
    });
  }
  return graph;
}

/** Standard properties reached from a private property, following private-property chains (cycle-safe). */
function resolveConsumers(graph: ReadonlyMap<string, ReadonlySet<string>>, name: string): Set<string> {
  const found = new Set<string>();
  const seen = new Set<string>([name]);
  const queue = [name];
  for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
    for (const consumer of graph.get(current) ?? []) {
      if (!consumer.startsWith('--')) found.add(consumer);
      else if (!seen.has(consumer)) {
        seen.add(consumer);
        queue.push(consumer);
      }
    }
  }
  return found;
}

function privateContext(prop: string, consumers: ReadonlySet<string>): Context {
  if (consumers.size === 0) {
    return { accepts: isNeutralWord, target: UNUSED, raw: (leaf) => messages.rawCustomProperty(leaf, prop, UNUSED) };
  }
  const strict = [...consumers].filter(isStrictProperty).sort();
  if (strict.length === 0) return OPEN;
  const target = quoteList(strict);
  return {
    accepts: (word) => strict.every((consumer) => acceptsWord(consumer, word)),
    target,
    raw: (leaf) => messages.rawCustomProperty(leaf, prop, target),
  };
}

function propertyContext(prop: string): Context {
  if (!isStrictProperty(prop)) return OPEN;
  const target = `"${prop}"`;
  return { accepts: (word) => acceptsWord(prop, word), target, raw: (leaf) => messages.rawFallback(leaf, target) };
}

export default createLocalRule<boolean, undefined, typeof messages>(
  {
    name: ruleName,
    messages,
    validate: (result, primary) => validateOptions(result, ruleName, { actual: primary, possible: [true] }),
    lint(root, result) {
      const entries: Entry[] = [];
      root.walkDecls((decl) => {
        entries.push({ decl, nodes: parseValue(rawDeclarationValue(decl)) });
      });
      const graph = referenceGraph(entries);

      for (const { decl, nodes } of entries) {
        const problems: Problem[] = [];
        if (decl.prop.startsWith('--_')) {
          checkNodes(nodes, privateContext(decl.prop, resolveConsumers(graph, decl.prop)), 'all', problems);
        } else if (decl.prop.startsWith('--')) {
          // A public definition is local/known-token's error; only token fallbacks are reported here.
          checkNodes(nodes, OPEN, 'functions', problems);
        } else {
          checkNodes(nodes, propertyContext(decl.prop), 'functions', problems);
        }
        const valueIndex = declarationValueIndex(decl);
        for (const problem of problems) {
          report({
            ruleName,
            result,
            node: decl,
            message: problem.message,
            index: valueIndex + problem.node.start,
            endIndex: valueIndex + problem.node.end,
          });
        }
      }
    },
  },
  import.meta.url,
);
