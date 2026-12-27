/**
 * Shadow mode for automations (A5.11): a NEW automation starts in shadow. It decides what it would do for each event
 * but acts on nothing (the effect port is never called in shadow), and records what it would have done next to what
 * people actually did about the same event. Only a PERSON promotes it to live, after reading that comparison; a
 * session, a trigger or the automation itself cannot. Pure and port-based: the store, the effect port and the
 * decision are injected, so the same code serves tests and the server.
 */
export type AutomationMode = 'shadow' | 'live';

/** One thing an automation does (or would do): open a task, send a notification, move a phase. */
export interface Effect {
  readonly kind: string;
  readonly target: string;
}

export interface ShadowAutomation {
  readonly id: string;
  readonly projectId: string;
  readonly mode: AutomationMode;
  readonly createdAt: number;
  readonly promotedBy: string | null;
  readonly promotedAt: number | null;
}

/** Who is asking: only `person` may promote. */
export interface Actor {
  readonly kind: 'person' | 'session' | 'automation' | 'system';
  readonly id: string;
}

export interface Observation {
  readonly eventKey: string;
  readonly wouldHave: readonly Effect[];
  readonly actual: readonly Effect[] | null;
}

export interface ShadowStore {
  get(id: string): Promise<ShadowAutomation | null>;
  put(automation: ShadowAutomation): Promise<void>;
  /** Appends or merges one event's observation (`wouldHave` and `actual` arrive separately). */
  observe(
    id: string,
    eventKey: string,
    part: { wouldHave?: readonly Effect[]; actual?: readonly Effect[] },
  ): Promise<void>;
  observations(id: string): Promise<readonly Observation[]>;
}

/** The ONLY way an automation changes anything: never called while it is in shadow. */
export interface EffectPort {
  apply(automationId: string, effects: readonly Effect[]): Promise<void>;
}

export interface ShadowDeps {
  readonly store: ShadowStore;
  readonly effects: EffectPort;
  readonly now: () => number;
  /** Test seam: a broken rule for when an automation acts. Never set by the app. */
  readonly decide?: {
    readonly acts?: (mode: AutomationMode) => boolean;
    readonly mayPromote?: (actor: Actor) => boolean;
  };
}

export class ShadowRefused extends Error {}

export async function createAutomation(deps: ShadowDeps, id: string, projectId: string): Promise<ShadowAutomation> {
  const automation: ShadowAutomation = {
    id,
    projectId,
    mode: 'shadow',
    createdAt: deps.now(),
    promotedBy: null,
    promotedAt: null,
  };
  await deps.store.put(automation);
  return automation;
}

/** Decides for one event: in shadow, records it; live, applies it. Answers whether anything was applied. */
export async function handleEvent(
  deps: ShadowDeps,
  id: string,
  eventKey: string,
  decide: () => Promise<readonly Effect[]> | readonly Effect[],
): Promise<{ readonly applied: boolean; readonly effects: readonly Effect[] }> {
  const automation = await deps.store.get(id);
  if (automation === null) throw new ShadowRefused('no such automation');
  const effects = await decide();
  const acts = (deps.decide?.acts ?? ((mode: AutomationMode) => mode === 'live'))(automation.mode);
  if (!acts) {
    await deps.store.observe(id, eventKey, { wouldHave: effects });
    return { applied: false, effects };
  }
  await deps.effects.apply(id, effects);
  return { applied: true, effects };
}

/** What people actually did about an event (read from their own actions; never from the automation). */
export function recordActual(deps: ShadowDeps, id: string, eventKey: string, actual: readonly Effect[]): Promise<void> {
  return deps.store.observe(id, eventKey, { actual });
}

export type Verdict = 'same' | 'differs' | 'would-only' | 'actual-only';

export interface ShadowReportRow {
  readonly eventKey: string;
  readonly wouldHave: readonly Effect[];
  readonly actual: readonly Effect[] | null;
  readonly verdict: Verdict;
}

export interface ShadowReport {
  readonly automationId: string;
  readonly mode: AutomationMode;
  readonly rows: readonly ShadowReportRow[];
  readonly counts: Readonly<Record<Verdict, number>>;
  /** Share of events where it would have done exactly what people did; null with nothing to compare. */
  readonly agreement: number | null;
}

const sig = (effects: readonly Effect[]): string =>
  effects
    .map((e) => `${e.kind}:${e.target}`)
    .sort()
    .join('|');

export function verdictOf(wouldHave: readonly Effect[], actual: readonly Effect[] | null): Verdict {
  if (actual === null || actual.length === 0) return wouldHave.length === 0 ? 'same' : 'would-only';
  if (wouldHave.length === 0) return 'actual-only';
  return sig(wouldHave) === sig(actual) ? 'same' : 'differs';
}

export async function report(deps: ShadowDeps, id: string): Promise<ShadowReport> {
  const automation = await deps.store.get(id);
  if (automation === null) throw new ShadowRefused('no such automation');
  const rows = (await deps.store.observations(id)).map((o): ShadowReportRow => ({
    ...o,
    verdict: verdictOf(o.wouldHave, o.actual),
  }));
  const counts: Record<Verdict, number> = { same: 0, differs: 0, 'would-only': 0, 'actual-only': 0 };
  for (const row of rows) counts[row.verdict] += 1;
  return {
    automationId: id,
    mode: automation.mode,
    rows,
    counts,
    agreement: rows.length === 0 ? null : counts.same / rows.length,
  };
}

/** Promotes to live. Only a person, and only an automation still in shadow that has something observed. */
export async function promote(deps: ShadowDeps, id: string, actor: Actor): Promise<ShadowAutomation> {
  if (!(deps.decide?.mayPromote ?? ((a: Actor) => a.kind === 'person'))(actor))
    throw new ShadowRefused('only a person promotes an automation out of shadow');
  const automation = await deps.store.get(id);
  if (automation === null) throw new ShadowRefused('no such automation');
  if (automation.mode === 'live') throw new ShadowRefused('it is already live');
  if ((await deps.store.observations(id)).length === 0) throw new ShadowRefused('nothing has been observed yet');
  const next: ShadowAutomation = { ...automation, mode: 'live', promotedBy: actor.id, promotedAt: deps.now() };
  await deps.store.put(next);
  return next;
}

export function memoryShadowStore(): ShadowStore {
  const automations = new Map<string, ShadowAutomation>();
  const seen = new Map<string, Map<string, { wouldHave: readonly Effect[]; actual: readonly Effect[] | null }>>();
  return {
    get: (id) => Promise.resolve(automations.get(id) ?? null),
    put: (a) => {
      automations.set(a.id, a);
      return Promise.resolve();
    },
    observe: (id, eventKey, part) => {
      const events =
        seen.get(id) ?? new Map<string, { wouldHave: readonly Effect[]; actual: readonly Effect[] | null }>();
      const old = events.get(eventKey) ?? { wouldHave: [], actual: null };
      events.set(eventKey, {
        wouldHave: part.wouldHave ?? old.wouldHave,
        actual: part.actual ?? old.actual,
      });
      seen.set(id, events);
      return Promise.resolve();
    },
    observations: (id) =>
      Promise.resolve([...(seen.get(id)?.entries() ?? [])].map(([eventKey, v]) => ({ eventKey, ...v }))),
  };
}
