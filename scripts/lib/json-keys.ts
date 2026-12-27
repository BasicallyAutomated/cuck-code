/**
 * Partial ownership of JSON files: brand-sync owns specific keys of files that other code (the native
 * slice) also edits, e.g. src-tauri/tauri.conf.json. A key path is a list of object keys; the segment
 * `[label=<x>]` selects the element of an array whose `label` is `<x>` (Tauri windows), so ownership
 * survives reordering of the array.
 */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = Record<string, JsonValue>;
export type KeyPath = readonly string[];

export interface OwnedKey {
  readonly path: KeyPath;
  readonly value: JsonValue;
}

const SELECTOR = /^\[(\w+)=(.*)\]$/;

export const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Human-readable path for reports: `app.windows[label=main].title`. */
export const formatKeyPath = (keyPath: KeyPath): string =>
  keyPath
    .map((segment, i) => {
      if (SELECTOR.test(segment)) return segment;
      if (!/^[A-Za-z_$][\w$]*$/.test(segment)) return `[${JSON.stringify(segment)}]`;
      return i === 0 ? segment : `.${segment}`;
    })
    .join('');

export const sameKeyPath = (a: KeyPath, b: KeyPath): boolean => a.length === b.length && a.every((s, i) => s === b[i]);

function child(container: JsonValue | undefined, segment: string): JsonValue | undefined {
  const selector = SELECTOR.exec(segment);
  if (selector) {
    if (!Array.isArray(container)) return undefined;
    const [, field = '', expected] = selector;
    return container.find((item) => isObject(item) && item[field] === expected);
  }
  return isObject(container) ? container[segment] : undefined;
}

export function getKey(root: JsonObject, keyPath: KeyPath): JsonValue | undefined {
  let current: JsonValue | undefined = root;
  for (const segment of keyPath) current = child(current, segment);
  return current;
}

/** Sets a value, creating missing objects (and selected array elements) on the way. */
export function setKey(root: JsonObject, keyPath: KeyPath, value: JsonValue): void {
  let container: JsonValue = root;
  keyPath.forEach((segment, index) => {
    const last = index === keyPath.length - 1;
    const nextIsSelector = !last && SELECTOR.test(keyPath[index + 1] ?? '');
    const selector = SELECTOR.exec(segment);
    if (selector) {
      if (!Array.isArray(container)) throw new Error(`expected an array before ${segment}`);
      const [, field = '', expected = ''] = selector;
      let element = container.find((item) => isObject(item) && item[field] === expected);
      if (!element) {
        element = { [field]: expected };
        container.push(element);
      }
      if (last) throw new Error(`a key path cannot end in a selector (${formatKeyPath(keyPath)})`);
      container = element;
      return;
    }
    if (!isObject(container)) throw new Error(`cannot set ${formatKeyPath(keyPath)}: parent is not an object`);
    if (last) {
      container[segment] = value;
      return;
    }
    const existing = container[segment];
    if (existing === undefined || (nextIsSelector ? !Array.isArray(existing) : !isObject(existing))) {
      container[segment] = nextIsSelector ? [] : {};
    }
    container = container[segment] as JsonValue;
  });
}

export function deleteKey(root: JsonObject, keyPath: KeyPath): void {
  const parentPath = keyPath.slice(0, -1);
  const parent = parentPath.length === 0 ? root : getKey(root, parentPath);
  const last = keyPath[keyPath.length - 1];
  if (isObject(parent) && last !== undefined && !SELECTOR.test(last)) Reflect.deleteProperty(parent, last);
}

/** Order-insensitive for object keys (JSON semantics), order-sensitive for arrays. */
export function jsonEqual(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => jsonEqual(item, b[i]));
  }
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && jsonEqual(a[key], b[key]));
}

export function parseJsonObject(text: string, file: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error(`${file} must hold a JSON object`);
  return parsed as JsonObject;
}
