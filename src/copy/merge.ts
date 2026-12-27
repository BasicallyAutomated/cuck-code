/**
 * Deep merge of two catalog modules of one namespace: a feature's strings its manifest shows at start-up
 * (`<id>.manifest.ts`) and the rest of its catalog, which loads with its tab (`<id>.ts`). Plain data only (nested
 * objects of strings); where both have the same key, `b` wins for a string and the two merge for an object.
 */
type Node = Readonly<Record<string, unknown>>;

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value);

export function mergeCatalog<A extends object, B extends object>(a: A, b: B): A & B {
  const out: Record<string, unknown> = { ...(a as Node) };
  for (const [key, value] of Object.entries(b as Node)) {
    const existing = out[key];
    out[key] = isNode(existing) && isNode(value) ? mergeCatalog(existing, value) : value;
  }
  return out as A & B;
}
