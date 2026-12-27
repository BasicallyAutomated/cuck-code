/**
 * The flags module: remote feature flags (GET /v1/flags; capability `flags.remote`, src/api/contract/flags.ts),
 * evaluated for the signed-in user and their current organisation. The catalog and its defaults are the app's
 * (config/flags.ts); `FLAG_RULES` (server/.env.example) turns flags on or off, for everyone, for listed users or
 * organisations, or for a stable percentage of users (a rollout: the same user always lands on the same side).
 * A flag the rules name but the catalog does not is answered too (the app ignores names it does not know), so the
 * server can add a flag before the app ships it.
 *
 * Replace `evaluate` with a call to a flag service (LaunchDarkly, Unleash, GrowthBook…) when one decides instead:
 * the contract stays the same.
 */
import { createHash } from 'node:crypto';
import { FLAGS } from '../../../config/flags.ts';
import type { FlagValues } from '../../../src/api/contract/index.ts';
import { flagValuesSchema } from '../../../src/api/worker/http/flags.ts';
import type { ServerConfig } from '../../core/config.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';

export type FlagRule = ServerConfig['FLAG_RULES'][string];

/** Which of 100 buckets a user falls in for a flag: stable per (flag, user), independent between flags. */
export function rolloutBucket(flag: string, userId: string): number {
  return createHash('sha256').update(`${flag}:${userId}`).digest().readUInt32BE(0) % 100;
}

/** One flag's value for a user in an organisation. */
export function evaluate(
  flag: string,
  rule: FlagRule | undefined,
  fallback: boolean,
  subject: { readonly userId: string; readonly orgId: string | null },
): boolean {
  if (rule === undefined) return fallback;
  if (typeof rule === 'boolean') return rule;
  if (rule.users?.includes(subject.userId) === true) return true;
  if (subject.orgId !== null && rule.orgs?.includes(subject.orgId) === true) return true;
  if (rule.rollout !== undefined && rolloutBucket(flag, subject.userId) < rule.rollout) return true;
  return (
    rule.default ?? (rule.rollout === undefined && rule.users === undefined && rule.orgs === undefined && fallback)
  );
}

export const flagsModule = defineModule({
  id: 'flags',
  routes(routes, services) {
    routes.add('getFlags', { response: flagValuesSchema }, ({ ctx }) => {
      const principal = signedIn(ctx);
      const subject = { userId: principal.userId, orgId: principal.org?.id ?? null };
      const rules = services.config.FLAG_RULES;
      const names = new Set([...Object.keys(FLAGS), ...Object.keys(rules)]);
      const flags: Record<string, boolean> = {};
      for (const name of names) {
        const fallback = (FLAGS as Readonly<Record<string, { readonly default: boolean }>>)[name]?.default ?? false;
        flags[name] = evaluate(name, rules[name], fallback, subject);
      }
      const answer: FlagValues = { flags, subject: { userId: subject.userId, workspaceId: subject.orgId } };
      return Promise.resolve(answer);
    });
  },
});
