/**
 * The Spending tab's URL params (./params.ts reads and writes them): the module's own `params`, which travel with it when
 * an old address redirects. Dependency-free: the Lab's manifest (the entry chunk) imports it.
 */
export const SPEND_PARAMS = [
  'period',
  'from',
  'to',
  'project',
  'session',
  'system',
  'model',
  'account',
  'metric',
  'show',
  'limit',
  // `edit`: the spend tripwire's editor is open (./SpendTripwire.tsx; the supervisor chip links to it).
  'tripwire',
] as const;
export type SpendParam = (typeof SPEND_PARAMS)[number];
