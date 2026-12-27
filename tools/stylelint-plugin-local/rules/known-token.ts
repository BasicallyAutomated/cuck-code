/**
 * local/known-token — every `var(--x)` must name something that exists:
 *  - a generated brand token (the list comes from the brand generator; see ../brand-tokens.ts), or
 *  - a Base UI runtime variable (set inline by Base UI on positioners/popups/panels), or
 *  - a component-private `--_x` property defined in the same file.
 * Custom property *definitions* outside the generated stylesheet must be component-private (`--_x`), so no
 * module can shadow or invent a brand token for its subtree.
 * `-var(--x)` is reported too: it parses as an unknown function `-var`, so browsers drop the declaration, yet
 * declaration-strict-value accepts it as a negated variable. The name inside is still checked.
 *
 * Secondary options (tests only; the repo config uses the defaults):
 *   prefix: string         the kit's namespace: tokens are the generator's under `--<prefix>-` (`--cc-color-bg`), and the
 *                          unprefixed ones are unknown there (packages/ui reads `--cc-*` only; A1.11)
 *   tokens: string[]       explicit token list instead of loading the generator
 *   tokensModule: string   alternative generator module (repo-relative)
 *   brandFile: string      alternative brand file (repo-relative)
 */
import { loadTokenNames, normalizeTokenName } from '../brand-tokens.ts';
import {
  createLocalRule,
  declarationValueIndex,
  rawDeclarationValue,
  report,
  ruleMessages,
  validateOptions,
  type Declaration,
} from '../utils.ts';
import { parseValue, walkValue } from '../value-parser.ts';

export const ruleName = 'local/known-token';

export const messages = ruleMessages(ruleName, {
  unknown: (name: string) => `Unknown custom property "${name}": not a generated brand token or Base UI variable`,
  unknownPrivate: (name: string) => `Unknown private custom property "${name}": define it in this file`,
  publicDefinition: (name: string) =>
    `Unexpected definition of "${name}": only component-private "--_*" properties may be defined outside the generated tokens`,
  negated: (name: string) =>
    `Unexpected -var(${name}): there is no "-var" function (the declaration is dropped); use calc(var(${name}) * -1)`,
});

/**
 * Variables Base UI (1.8) sets at runtime on its parts. Patterns, not names: Base UI derives several of them
 * (e.g. --active-tab-<side>), and the families grow between minors.
 * Beyond the plan's list, --positioner-* (every positioner) and --nested-dialogs (Dialog popup) are included
 * because our Popover/Menu/Tooltip/Dialog wrappers style with them.
 */
export const BASE_UI_RUNTIME_VARIABLES: readonly RegExp[] = [
  /^--anchor-(?:width|height)$/,
  /^--available-(?:width|height)$/,
  /^--transform-origin$/,
  /^--positioner-(?:width|height)$/,
  /^--nested-dialogs$/,
  /^--active-tab-[a-z-]+$/,
  /^--collapsible-panel-[a-z-]+$/,
  /^--accordion-panel-[a-z-]+$/,
  /^--popup-[a-z-]+$/,
  /^--scroll-area-[a-z-]+$/,
  /^--toast-[a-z-]+$/,
];

const isString = (value: unknown): boolean => typeof value === 'string';

export const isBaseUiVariable = (name: string): boolean => BASE_UI_RUNTIME_VARIABLES.some((re) => re.test(name));

export interface KnownTokenOptions {
  readonly prefix?: string;
  readonly tokens?: readonly string[];
  readonly tokensModule?: string;
  readonly brandFile?: string;
}

interface Reference {
  readonly decl: Declaration;
  readonly name: string;
  readonly index: number;
}

export default createLocalRule<boolean, KnownTokenOptions, typeof messages>(
  {
    name: ruleName,
    messages,
    validate: (result, primary, secondary) =>
      validateOptions(
        result,
        ruleName,
        { actual: primary, possible: [true] },
        {
          actual: secondary,
          // validateOptions checks array options element by element.
          possible: { prefix: [isString], tokens: [isString], tokensModule: [isString], brandFile: [isString] },
          optional: true,
        },
      ),
    async lint(root, result, _primary, secondary) {
      const privateDefinitions = new Set<string>();
      const references: Reference[] = [];

      root.walkDecls((decl) => {
        if (decl.prop.startsWith('--')) {
          if (decl.prop.startsWith('--_')) {
            privateDefinitions.add(decl.prop);
          } else {
            report({
              ruleName,
              result,
              node: decl,
              message: messages.publicDefinition(decl.prop),
              index: 0,
              endIndex: decl.prop.length,
            });
          }
        }
        const valueIndex = declarationValueIndex(decl);
        walkValue(parseValue(rawDeclarationValue(decl)), (node) => {
          if (node.type !== 'function') return;
          const fn = node.name.toLowerCase();
          if (fn !== 'var' && fn !== '-var') return;
          const first = node.nodes[0];
          const name = first?.type === 'word' ? first.value : '';
          if (fn === '-var') {
            report({
              ruleName,
              result,
              node: decl,
              message: messages.negated(name),
              index: valueIndex + node.start,
              endIndex: valueIndex + node.end,
            });
          }
          if (first !== undefined && name.startsWith('--')) {
            references.push({ decl, name, index: valueIndex + first.start });
          }
        });
      });

      const needsTokens = references.filter((ref) => !ref.name.startsWith('--_') && !isBaseUiVariable(ref.name));
      const loaded =
        needsTokens.length === 0
          ? new Set<string>()
          : secondary?.tokens !== undefined
            ? new Set(secondary.tokens.map(normalizeTokenName))
            : await loadTokenNames({ tokensModule: secondary?.tokensModule, brandFile: secondary?.brandFile });
      const prefix = secondary?.prefix;
      const tokens: ReadonlySet<string> =
        prefix === undefined ? loaded : new Set([...loaded].map((name) => `--${prefix}-${name.slice(2)}`));

      for (const ref of references) {
        const isPrivate = ref.name.startsWith('--_');
        if (isPrivate ? privateDefinitions.has(ref.name) : isBaseUiVariable(ref.name) || tokens.has(ref.name)) continue;
        report({
          ruleName,
          result,
          node: ref.decl,
          message: isPrivate ? messages.unknownPrivate(ref.name) : messages.unknown(ref.name),
          index: ref.index,
          endIndex: ref.index + ref.name.length,
        });
      }
    },
  },
  import.meta.url,
);
