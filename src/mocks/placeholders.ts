/**
 * `{name}` placeholders in mock text (e.g. `{appName}`), so the stub data never hardcodes the brand. The
 * MockBackend resolves them where mock-authored data enters it, never in user-typed text. Unknown names
 * are left as written. Generators must never split a placeholder across stream deltas (see `tokenize` in
 * ./content.ts), because each delta is resolved on its own.
 *
 * Environment-neutral.
 */

export type PlaceholderValues = Readonly<Record<string, string>>;

const PLACEHOLDER = /\{(\w+)\}/g;

export function resolveText(text: string, values: PlaceholderValues): string {
  if (!text.includes('{')) return text;
  return text.replace(PLACEHOLDER, (match, name: string) =>
    Object.hasOwn(values, name) ? (values[name] ?? match) : match,
  );
}

/**
 * Deep copy of `value` with every string resolved. Plain data only (objects, arrays, primitives) —
 * which is all a mock response is.
 */
export function resolvePlaceholders<T>(value: T, values: PlaceholderValues): T {
  if (typeof value === 'string') return resolveText(value, values) as T;
  if (Array.isArray(value)) return value.map((item: unknown) => resolvePlaceholders(item, values)) as T;
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = resolvePlaceholders(item, values);
    return out as T;
  }
  return value;
}
