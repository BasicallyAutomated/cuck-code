/**
 * The SYSTEMS AI spend is shown by on the Spending tab (2026-11-25): one pure
 * rule from a ledger row's raw `role`, `feature` and `reported_by` to the part of the app that made the call. The
 * server's report (server/features/ledger/report.ts) and the UI both read it, so a row never counts under one system
 * on the server and another on screen. The rule is an ORDERED list (`SPEND_SYSTEM_RULES`): the first rule whose every
 * condition holds names the system, and a row no rule matches is `other` (shown by its feature key). The server turns
 * the same list into SQL for its filters (`systemCaseSql`), so the two readings cannot drift.
 *
 * Rows written before the ladder router had a feature key of its own bill as role `fast` under the agent's feature:
 * they are `router-legacy`, never folded into the coding agent or the router.
 */

/** The feature key the ladder router's calls are filed under (older rows: role `fast` + feature `agent`). */
export const ROUTER_FEATURE_KEY = 'router';
/** The coding agent's own feature key (server/features/engine/model-port.ts › AGENT_FEATURE_KEY). */
export const AGENT_SPEND_FEATURE_KEY = 'agent';

export const SPEND_SYSTEM_KEYS = [
  'coding-agent',
  'router',
  'router-legacy',
  'auto-reviewer',
  'other-checks',
  'chat',
  'knowledge',
  'summaries',
  'supervisor',
  'memory',
  'imports',
  'evaluations',
  'claude-code',
  'opencode',
  'codex',
  'other',
] as const;

export type SpendSystemKey = (typeof SPEND_SYSTEM_KEYS)[number];

/** One condition set of the rule list; every field given must hold (a list: any of its values). */
export interface SpendSystemRule {
  readonly system: Exclude<SpendSystemKey, 'other'>;
  readonly reportedBy?: readonly string[];
  readonly features?: readonly string[];
  readonly roles?: readonly string[];
}

/** In order: the first matching rule names the system. Outside engines first (their own figure), then features. */
export const SPEND_SYSTEM_RULES: readonly SpendSystemRule[] = [
  { system: 'claude-code', reportedBy: ['claude-code'] },
  { system: 'opencode', reportedBy: ['opencode'] },
  { system: 'codex', reportedBy: ['codex'] },
  { system: 'claude-code', features: ['engine.claude-code'] },
  { system: 'opencode', features: ['engine.opencode'] },
  { system: 'codex', features: ['engine.codex'] },
  { system: 'router', features: [ROUTER_FEATURE_KEY] },
  { system: 'auto-reviewer', features: ['reviewer', 'ladder-review', 'code-review'] },
  {
    system: 'other-checks',
    features: [
      'verifier',
      'mutation',
      'plan-critic',
      'research',
      'repro-first',
      'duplication',
      'diff-size',
      'check-planner',
    ],
  },
  { system: 'chat', features: ['chat'] },
  { system: 'knowledge', features: ['knowledge.embed', 'knowledge.rerank'] },
  { system: 'supervisor', features: ['supervisor'] },
  { system: 'memory', features: ['memory'] },
  { system: 'imports', features: ['import'] },
  { system: 'evaluations', features: ['evaluations'] },
  // A summary or a compaction, whatever work asked for it (a named feature above wins).
  { system: 'summaries', roles: ['summariser'] },
  // The agent's own feature: the older router calls (role `fast`), its review step, and the work itself.
  { system: 'router-legacy', features: [AGENT_SPEND_FEATURE_KEY], roles: ['fast'] },
  { system: 'auto-reviewer', features: [AGENT_SPEND_FEATURE_KEY], roles: ['reviewer'] },
  { system: 'coding-agent', features: [AGENT_SPEND_FEATURE_KEY] },
];

const holds = (allowed: readonly string[] | undefined, value: string | null): boolean =>
  allowed === undefined || (value !== null && allowed.includes(value));

/** The system a ledger row's call belongs to (`rules` is the shipped list; a proof passes a mutant). */
export function systemOf(
  role: string | null,
  feature: string | null,
  reportedBy: string | null,
  rules: readonly SpendSystemRule[] = SPEND_SYSTEM_RULES,
): SpendSystemKey {
  for (const rule of rules) {
    if (holds(rule.reportedBy, reportedBy) && holds(rule.features, feature) && holds(rule.roles, role))
      return rule.system;
  }
  return 'other';
}

export function isSpendSystemKey(value: string): value is SpendSystemKey {
  return (SPEND_SYSTEM_KEYS as readonly string[]).includes(value);
}

/**
 * A report grouped by system lists `other` rows by their feature key, each as its own group keyed `other:<feature>`
 * (`other:` alone for a row with no feature). `systemOfGroupKey` reads the system back from either kind of key.
 */
export const OTHER_GROUP_PREFIX = 'other:';
export const otherGroupKey = (feature: string | null): string => `${OTHER_GROUP_PREFIX}${feature ?? ''}`;
export function systemOfGroupKey(key: string): SpendSystemKey | null {
  if (key.startsWith(OTHER_GROUP_PREFIX)) return 'other';
  return isSpendSystemKey(key) ? key : null;
}

export interface SpendSystemInfo {
  readonly key: SpendSystemKey;
  /** The copy key of its name (src/copy/en/spend.ts). */
  readonly labelKey: `spend.systems.${string}`;
  /** Its fixed chart colour: the brand's chart slot token. Six slots, so systems rarely shown together share one. */
  readonly colorToken: `--cc-color-chart-${'1' | '2' | '3' | '4' | '5' | '6'}`;
  /** The same slot as a 1-based series number (the UI library's charts take `series`). */
  readonly slot: 1 | 2 | 3 | 4 | 5 | 6;
}

const info = (key: SpendSystemKey, label: string, slot: SpendSystemInfo['slot']): SpendSystemInfo => ({
  key,
  labelKey: `spend.systems.${label}`,
  colorToken: `--cc-color-chart-${String(slot) as '1' | '2' | '3' | '4' | '5' | '6'}`,
  slot,
});

/** Every system, in the order the tab lists them, with its copy key and colour. */
export const SPEND_SYSTEMS: readonly SpendSystemInfo[] = [
  info('coding-agent', 'codingAgent', 1),
  info('router', 'router', 2),
  info('router-legacy', 'routerLegacy', 2),
  info('auto-reviewer', 'autoReviewer', 3),
  info('other-checks', 'otherChecks', 4),
  info('chat', 'chat', 5),
  info('knowledge', 'knowledge', 6),
  info('summaries', 'summaries', 4),
  info('supervisor', 'supervisor', 5),
  info('memory', 'memory', 6),
  info('imports', 'imports', 3),
  info('evaluations', 'evaluations', 2),
  info('claude-code', 'claudeCode', 1),
  info('opencode', 'openCode', 3),
  info('codex', 'codex', 5),
  info('other', 'other', 6),
];

export function spendSystemInfo(key: SpendSystemKey): SpendSystemInfo {
  const found = SPEND_SYSTEMS.find((system) => system.key === key);
  if (found === undefined) throw new Error(`no spend system '${key}'`);
  return found;
}
