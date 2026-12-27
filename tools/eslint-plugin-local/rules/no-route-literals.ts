/**
 * local/no-route-literals — URL paths are built with `paths.*` from src/app/route-paths.ts, so renaming
 * a route is one edit. The registered paths are read from ROUTE_SEGMENTS itself, so the rule follows
 * every rename without being touched.
 *
 * Flags string literals and templates that are a registered path or start with one ('/chat',
 * '/chat/abc', `/chat/${id}`, '/library?x'), and a bare segment ('chat') where it is used as a path:
 * path-like JSX attributes, path-like object keys, and the first argument of router/navigation calls.
 * A bare segment elsewhere is just a word ('chat' is also a RouteId, e.g. `paths.route('chat')`).
 */
import { attributeName, calleeName, is, nameOf, staticString, valueConsumer, type Node } from '../ast.ts';
import { defineRule, words, type RuleContext } from '../rule.ts';
import { ROUTE_SEGMENTS } from '../../../src/app/route-paths.ts';

const PATH_ATTRIBUTES = new Set(['to', 'href', 'path', 'from', 'action', 'formAction', 'redirectTo']);
const PATH_KEYS = new Set(['path', 'to', 'href', 'pathname', 'from', 'redirectTo', 'segment']);
const PATH_CALLS: ReadonlySet<string> = new Set(
  words(`navigate redirect redirectDocument replace push useMatch matchPath matchRoutes generatePath resolvePath useHref
    useResolvedPath useLinkClickHandler createPath`),
);

type Options = readonly [{ readonly segments?: readonly string[] }];

function isUsedAsPath(node: Node): boolean {
  const { consumer, child } = valueConsumer(node);
  if (is(consumer, 'JSXAttribute')) return PATH_ATTRIBUTES.has(attributeName(consumer));
  if (is(consumer, 'JSXExpressionContainer') && is(consumer.parent, 'JSXAttribute')) {
    return PATH_ATTRIBUTES.has(attributeName(consumer.parent));
  }
  if (is(consumer, 'Property') && consumer.value === child) return PATH_KEYS.has(nameOf(consumer.key) ?? '');
  if (is(consumer, 'CallExpression') && consumer.arguments[0] === child) {
    return PATH_CALLS.has(calleeName(consumer.callee) ?? '');
  }
  return false;
}

export default defineRule<Options>({
  meta: {
    type: 'problem',
    docs: { description: 'No string literals equal to registered route paths outside src/app/route-paths.ts.' },
    schema: [
      {
        type: 'object',
        properties: { segments: { type: 'array', items: { type: 'string', minLength: 1 } } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{}],
    messages: {
      path: 'Route path literal "{{text}}": build paths with `paths.*` from src/app/route-paths.ts (renaming a route is one edit).',
    },
  },
  create(context: RuleContext<Options>) {
    const segments = new Set(context.options[0].segments ?? Object.values(ROUTE_SEGMENTS));
    const prefixes = [...segments].map((segment) => `/${segment}`);
    const startsWithRoute = (text: string): boolean =>
      prefixes.some(
        (prefix) => text === prefix || (text.startsWith(prefix) && '/?#'.includes(text.charAt(prefix.length))),
      );

    const report = (node: Node, text: string): void => {
      context.report({ node, messageId: 'path', data: { text: text.slice(0, 40) } });
    };

    return {
      Literal(node) {
        const text = staticString(node);
        if (text === undefined || node.parent?.type === 'ImportDeclaration') return;
        if (startsWithRoute(text) || (segments.has(text) && isUsedAsPath(node))) report(node, text);
      },
      TemplateLiteral(node) {
        const [head] = node.quasis;
        const text = head?.value.cooked ?? '';
        const whole = node.expressions.length === 0;
        if (startsWithRoute(text) || (whole && segments.has(text) && isUsedAsPath(node))) report(node, text);
      },
    };
  },
});
