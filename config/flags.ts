/**
 * Remote feature flags — THE catalog: every flag the app reads, with its default (docs/recipes/add-a-feature-flag.md).
 *
 * Capabilities (config/capabilities.ts) and flags are different tools:
 *  - a CAPABILITY decides what is BUILT: it is read at build time, a switched-off branch is not in the bundle, and
 *    changing it means a new release;
 *  - a FLAG decides what of the built app is SHOWN, at run time, per user or workspace: the server answers
 *    `GET /v1/flags` (capability `flags.remote`) and the app reads `useFlag(name)`. A flag can only narrow what a
 *    capability built: code reads `CAPABILITIES.x.y && flag`, never the reverse.
 *
 * The default is what the app does when the server has not answered (first start offline, the request failed, or
 * `flags.remote` is off) and the server does not know the flag: choose the safe, shipped behaviour. After one
 * answer, the last values are remembered on the device and used until the next. Dev and e2e builds can override any
 * flag from the Lab's Platform view.
 *
 * Names are `<area>.<camelCase>`; the owner is the area (a feature id, or a shell area).
 * Dependency-free on purpose: the app, Node tooling and the e2e suite all import it.
 */

export interface FlagDefinition {
  /** The value without a server answer. */
  readonly default: boolean;
  /** What turning it on shows; who owns it. Shown in the Lab's override panel (developer text, not copy). */
  readonly description: string;
}

export const FLAGS = {
  'billing.annualPlans': {
    default: true,
    description: 'Yearly prices in the plans dialog (the Monthly / Yearly switch). Owner: billing.',
  },
  'tours.shell': {
    default: true,
    description: 'The first-run tour of the shell (tabs, search, notifications, settings). Owner: tours.',
  },
  'tours.chat': {
    default: true,
    description: 'The first-visit tour of the chat (conversations, composer, model). Owner: chat.',
  },
  // @gen:flags (new flags go above this line)
} as const satisfies Readonly<Record<string, FlagDefinition>>;

export type FlagName = keyof typeof FLAGS;

export const FLAG_NAMES = Object.keys(FLAGS) as readonly FlagName[];
