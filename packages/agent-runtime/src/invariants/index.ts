/**
 * The invariants registry (A2.28, § Harness ideas 2): rules a machine can check, declared once and run on every task.
 * `/init` proposes them (single sinks, banned patterns); a person accepts; after an incident the agent proposes a
 * new one. An ACCEPTED invariant is offered to the gate as a check (`gateChecks`) and its `forbid_path` rules go to
 * the plan critic (`forbiddenPathsOf`). A PROPOSED one is shown to the person and never enforced.
 */
import type { ForbiddenPath } from '../planning/critic.ts';
import { matchesGlob } from '../planning/paths.ts';

export type InvariantRule =
  /** The pattern must not appear in files matching the glob (a banned call, a raw query outside the sink). */
  | { readonly kind: 'forbid_pattern'; readonly pathGlob: string; readonly pattern: string }
  /** Every file matching the glob must contain the pattern (a license header, a required import). */
  | { readonly kind: 'require_pattern'; readonly pathGlob: string; readonly pattern: string }
  /** Nothing may be created or changed under the glob (generated files, a retired folder). */
  | { readonly kind: 'forbid_path'; readonly pathGlob: string };

export interface Invariant {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly why: string;
  readonly rule: InvariantRule;
  readonly severity: 'error' | 'warning';
  /** `init` and `incident` arrive as proposals; `manual` is a person's own. */
  readonly origin: 'init' | 'incident' | 'manual';
  readonly status: 'proposed' | 'accepted';
  readonly createdAt: number;
}

export interface Violation {
  readonly invariantId: string;
  readonly severity: Invariant['severity'];
  readonly path: string;
  /** 1-based, or 0 for a whole-file rule. */
  readonly line: number;
  readonly message: string;
}

/** A check as the gate runs it: which files it applies to and what it says about one file's content. */
export interface GateCheck {
  readonly id: string;
  readonly title: string;
  readonly appliesTo: (path: string) => boolean;
  readonly run: (path: string, content: string) => readonly Violation[];
}

function regexOf(pattern: string): RegExp | null {
  if (pattern === '' || pattern.length > 200) return null;
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

export function checkFor(invariant: Invariant): GateCheck {
  const { rule } = invariant;
  const base = { id: invariant.id, title: invariant.title };
  const violation = (path: string, line: number, message: string): Violation => ({
    invariantId: invariant.id,
    severity: invariant.severity,
    path,
    line,
    message: `${invariant.title}: ${message}`,
  });
  const appliesTo = (path: string): boolean => matchesGlob(rule.pathGlob, path);
  if (rule.kind === 'forbid_path') {
    return {
      ...base,
      appliesTo,
      run: (path) => [violation(path, 0, `${path} is under ${rule.pathGlob}, which is off limits`)],
    };
  }
  const regex = regexOf(rule.pattern);
  if (regex === null) {
    // An unusable pattern cannot prove anything: say so on every file instead of passing silently.
    return {
      ...base,
      appliesTo,
      run: (path) => [violation(path, 0, 'its pattern is not a usable regular expression')],
    };
  }
  if (rule.kind === 'forbid_pattern') {
    return {
      ...base,
      appliesTo,
      run(path, content) {
        const out: Violation[] = [];
        content.split('\n').forEach((line, index) => {
          if (regex.test(line))
            out.push(violation(path, index + 1, `${path}:${String(index + 1)} matches ${rule.pattern}`));
        });
        return out;
      },
    };
  }
  return {
    ...base,
    appliesTo,
    run: (path, content) =>
      regex.test(content) ? [] : [violation(path, 0, `${path} does not contain ${rule.pattern}`)],
  };
}

/** The checks the gate runs: accepted invariants only. */
export function gateChecks(invariants: readonly Invariant[]): readonly GateCheck[] {
  return invariants.filter((invariant) => invariant.status === 'accepted').map(checkFor);
}

/** Runs every applicable accepted check over one file's content. */
export function checkContent(invariants: readonly Invariant[], path: string, content: string): readonly Violation[] {
  return gateChecks(invariants).flatMap((check) => (check.appliesTo(path) ? check.run(path, content) : []));
}

export function forbiddenPathsOf(invariants: readonly Invariant[]): readonly ForbiddenPath[] {
  return invariants
    .filter((invariant) => invariant.status === 'accepted' && invariant.rule.kind === 'forbid_path')
    .map((invariant) => ({ glob: invariant.rule.pathGlob, kind: 'invariant' as const, why: invariant.title }));
}

/** After an incident: the invariant that would have caught it, as a proposal for a person to accept. */
export function proposeFromIncident(input: {
  readonly id: string;
  readonly projectId: string;
  readonly what: string;
  readonly rule: InvariantRule;
  readonly now: number;
}): Invariant {
  return {
    id: input.id,
    projectId: input.projectId,
    title: input.what,
    why: `proposed after an incident: ${input.what}`,
    rule: input.rule,
    severity: 'error',
    origin: 'incident',
    status: 'proposed',
    createdAt: input.now,
  };
}

export function accept(invariant: Invariant): Invariant {
  return { ...invariant, status: 'accepted' };
}

/** The project's invariants, in memory; a host persists them with the project (the contract's store is the host's). */
export class InvariantRegistry {
  readonly #items = new Map<string, Invariant>();

  constructor(initial: readonly Invariant[] = []) {
    for (const item of initial) this.#items.set(item.id, item);
  }

  add(invariant: Invariant): void {
    this.#items.set(invariant.id, invariant);
  }

  accept(id: string): boolean {
    const found = this.#items.get(id);
    if (found === undefined) return false;
    this.#items.set(id, accept(found));
    return true;
  }

  remove(id: string): boolean {
    return this.#items.delete(id);
  }

  list(): readonly Invariant[] {
    return [...this.#items.values()];
  }

  /** What the gate is offered: accepted invariants as checks. */
  gate(): readonly GateCheck[] {
    return gateChecks(this.list());
  }
}
