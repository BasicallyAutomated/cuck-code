/**
 * Strict readers for the runner's typed JSON: an object must carry exactly the keys a request names (an unknown key
 * is refused, never ignored: A0.2 measured a socket proxy passing `Privileged` through because it only filtered
 * paths), and every value is checked for its type and range. No dependency: the runner runs on Node's built-ins.
 */
export class RequestError extends Error {
  override readonly name = 'RequestError';
  readonly code: 'invalid' | 'refused' | 'not_found' | 'unavailable';
  constructor(code: 'invalid' | 'refused' | 'not_found' | 'unavailable', message: string) {
    super(message);
    this.code = code;
  }
}

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** `value` as an object whose keys are all in `required` ∪ `optional`, with every required key present. */
export function exactObject(
  value: unknown,
  where: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RequestError('invalid', `${where}: expected an object`);
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new RequestError('invalid', `${where}: unknown field '${key}'`);
  }
  for (const key of required) {
    if (!(key in record)) throw new RequestError('invalid', `${where}: missing field '${key}'`);
  }
  return record;
}

export function str(value: unknown, where: string, pattern: RegExp, max = 256): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || !pattern.test(value)) {
    throw new RequestError('invalid', `${where}: not a valid value`);
  }
  return value;
}

export function int(value: unknown, where: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RequestError('invalid', `${where}: expected an integer from ${String(min)} to ${String(max)}`);
  }
  return value;
}

export function oneOf<const T extends string>(value: unknown, where: string, options: readonly T[]): T {
  if (typeof value !== 'string' || !(options as readonly string[]).includes(value)) {
    throw new RequestError('invalid', `${where}: expected one of ${options.join(', ')}`);
  }
  return value as T;
}

/** A lower-case canonical UUID (every id the runner turns into a path is one: no `..`, no `/`, no case games). */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** A full Docker/Podman container id. Names are never accepted: a name could be anyone's container. */
export const CONTAINER_ID = /^[0-9a-f]{64}$/;

/** `value` as an object with any keys (a map the caller then checks key by key). */
export function anyObject(value: unknown, where: string): Readonly<Record<string, unknown>> {
  return exactObject(value, where, [], typeof value === 'object' && value !== null ? Object.keys(value) : []);
}
