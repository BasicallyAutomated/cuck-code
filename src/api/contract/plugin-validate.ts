/**
 * The plugin manifest validator: whether a value is a valid PluginManifest (./plugin-manifest.ts), and when it is not,
 * every problem with a precise path and a plain message (`contributes.commands[1].id: "Open" must be lowercase
 * letters, digits and hyphens`). Dependency-free and pure: the server runs it before it lists a plugin, the app runs it
 * again before it loads one (the dev-mode loader shows the issues).
 *
 * It refuses what it does not know (an unknown field, permission, event or icon), so a manifest can never ask for
 * something the bridge would silently grant later.
 */
import { EVENT_CATALOG, isEventType } from './events.ts';
import {
  PLUGIN_CONTRIBUTION_ID_PATTERN,
  PLUGIN_EXTENSION_POINTS,
  PLUGIN_ICONS,
  PLUGIN_ID_PATTERN,
  PLUGIN_LIMITS,
  PLUGIN_MANIFEST_VERSION,
  PLUGIN_PERMISSIONS,
  PLUGIN_TOOL_NAME_PATTERN,
  PLUGIN_VERSION_PATTERN,
  SETTINGS_GROUP_IDS,
  type PluginManifest,
} from './plugin-manifest.ts';

export type PluginIssueCode =
  | 'wrong_type'
  | 'required'
  | 'unknown_property'
  | 'manifest_version'
  | 'invalid_id'
  | 'invalid_version'
  | 'too_long'
  | 'too_many'
  | 'empty'
  | 'unknown_permission'
  | 'unknown_event'
  | 'event_not_for_plugins'
  | 'missing_permission'
  | 'unknown_icon'
  | 'unknown_group'
  | 'duplicate'
  | 'invalid_schema';

export interface PluginIssue {
  /** Where (`contributes.panels[0].title`; empty for the manifest itself). */
  readonly path: string;
  readonly code: PluginIssueCode;
  readonly message: string;
}

export type PluginValidation =
  | { readonly ok: true; readonly manifest: PluginManifest }
  | { readonly ok: false; readonly issues: readonly PluginIssue[] };

type Bag = Readonly<Record<string, unknown>>;

const isBag = (value: unknown): value is Bag => typeof value === 'object' && value !== null && !Array.isArray(value);

const at = (path: string, key: string | number): string =>
  typeof key === 'number' ? `${path}[${String(key)}]` : path === '' ? key : `${path}.${key}`;

const quote = (value: unknown): string => (value === undefined ? 'undefined' : JSON.stringify(value));

class Checker {
  readonly issues: PluginIssue[] = [];

  add(path: string, code: PluginIssueCode, message: string): void {
    this.issues.push({ path, code, message: path === '' ? message : `${path}: ${message}` });
  }

  /** Refuses fields outside `allowed`. */
  known(bag: Bag, path: string, allowed: readonly string[]): void {
    for (const key of Object.keys(bag)) {
      if (!allowed.includes(key))
        this.add(at(path, key), 'unknown_property', `unknown field; allowed: ${allowed.join(', ')}`);
    }
  }

  text(bag: Bag, path: string, key: string, max: number, required = true): string | undefined {
    const value = bag[key];
    const where = at(path, key);
    if (value === undefined) {
      if (required) this.add(where, 'required', 'is required');
      return undefined;
    }
    if (typeof value !== 'string') {
      this.add(where, 'wrong_type', 'must be a string');
      return undefined;
    }
    if (value.trim() === '') this.add(where, 'empty', 'must not be empty');
    else if (value.length > max) this.add(where, 'too_long', `must be at most ${String(max)} characters`);
    return value;
  }

  list(bag: Bag, path: string, key: string, max: number, required = false): readonly unknown[] | undefined {
    const value = bag[key];
    const where = at(path, key);
    if (value === undefined) {
      if (required) this.add(where, 'required', 'is required');
      return undefined;
    }
    if (!Array.isArray(value)) {
      this.add(where, 'wrong_type', 'must be a list');
      return undefined;
    }
    const list: readonly unknown[] = value;
    if (list.length > max) this.add(where, 'too_many', `must have at most ${String(max)} entries`);
    return list;
  }

  /** Each entry once. */
  unique(values: readonly unknown[], path: string): void {
    const seen = new Set<unknown>();
    values.forEach((value, index) => {
      if (seen.has(value)) this.add(at(path, index), 'duplicate', `${quote(value)} is listed twice`);
      seen.add(value);
    });
  }
}

const CONTRIBUTION_FIELDS = {
  commands: ['id', 'title', 'icon'],
  panels: ['id', 'title', 'icon'],
  messageActions: ['id', 'title', 'icon', 'roles'],
  settingsSections: ['id', 'title', 'group'],
  tools: ['name', 'description', 'inputSchema'],
} as const;

function checkContribution(
  check: Checker,
  point: keyof typeof CONTRIBUTION_FIELDS,
  entry: unknown,
  path: string,
): string | undefined {
  if (!isBag(entry)) {
    check.add(path, 'wrong_type', 'must be an object');
    return undefined;
  }
  check.known(entry, path, CONTRIBUTION_FIELDS[point]);
  if (point === 'tools') {
    const name = check.text(entry, path, 'name', PLUGIN_LIMITS.title);
    if (name !== undefined && !PLUGIN_TOOL_NAME_PATTERN.test(name)) {
      check.add(at(path, 'name'), 'invalid_id', `${quote(name)} must be snake_case: lowercase letters, digits and _`);
    }
    check.text(entry, path, 'description', PLUGIN_LIMITS.toolDescription);
    const schema = entry['inputSchema'];
    const where = at(path, 'inputSchema');
    if (schema === undefined) check.add(where, 'required', 'is required');
    else if (!isBag(schema) || schema['type'] !== 'object' || !isBag(schema['properties'])) {
      check.add(where, 'invalid_schema', 'must be a JSON Schema object: { "type": "object", "properties": { … } }');
    } else if (
      schema['required'] !== undefined &&
      (!Array.isArray(schema['required']) || schema['required'].some((key) => typeof key !== 'string'))
    ) {
      check.add(at(where, 'required'), 'invalid_schema', 'must be a list of property names');
    }
    return name;
  }
  const id = check.text(entry, path, 'id', PLUGIN_LIMITS.title);
  if (id !== undefined && !PLUGIN_CONTRIBUTION_ID_PATTERN.test(id)) {
    check.add(
      at(path, 'id'),
      'invalid_id',
      `${quote(id)} must be lowercase letters, digits and hyphens, starting with a letter`,
    );
  }
  check.text(entry, path, 'title', PLUGIN_LIMITS.title);
  if ('icon' in entry && !(PLUGIN_ICONS as readonly unknown[]).includes(entry['icon'])) {
    check.add(
      at(path, 'icon'),
      'unknown_icon',
      `${quote(entry['icon'])} is not an icon; use one of ${PLUGIN_ICONS.join(', ')}`,
    );
  }
  if (
    point === 'settingsSections' &&
    'group' in entry &&
    !(SETTINGS_GROUP_IDS as readonly unknown[]).includes(entry['group'])
  ) {
    check.add(
      at(path, 'group'),
      'unknown_group',
      `${quote(entry['group'])} is not a settings group; use one of ${SETTINGS_GROUP_IDS.join(', ')}`,
    );
  }
  if (point === 'messageActions' && 'roles' in entry) {
    const roles = check.list(entry, path, 'roles', 2);
    roles?.forEach((role, index) => {
      if (role !== 'user' && role !== 'assistant') {
        check.add(at(at(path, 'roles'), index), 'wrong_type', 'must be "user" or "assistant"');
      }
    });
  }
  return id;
}

/** Checks a value (parsed JSON) against the manifest's rules. */
export function validatePluginManifest(value: unknown): PluginValidation {
  const check = new Checker();
  if (!isBag(value))
    return { ok: false, issues: [{ path: '', code: 'wrong_type', message: 'A manifest must be a JSON object.' }] };
  check.known(value, '', [
    'manifestVersion',
    'id',
    'version',
    'name',
    'publisher',
    'description',
    'permissions',
    'events',
    'contributes',
  ]);
  if (value['manifestVersion'] !== PLUGIN_MANIFEST_VERSION) {
    check.add('manifestVersion', 'manifest_version', `must be ${String(PLUGIN_MANIFEST_VERSION)}`);
  }
  const id = check.text(value, '', 'id', PLUGIN_LIMITS.id);
  if (id !== undefined && !PLUGIN_ID_PATTERN.test(id)) {
    check.add('id', 'invalid_id', `${quote(id)} must be lowercase letters and digits, joined by dots or hyphens`);
  }
  const version = check.text(value, '', 'version', 40);
  if (version !== undefined && !PLUGIN_VERSION_PATTERN.test(version)) {
    check.add('version', 'invalid_version', `${quote(version)} must be a semantic version, like 1.0.0`);
  }
  check.text(value, '', 'name', PLUGIN_LIMITS.name);
  check.text(value, '', 'publisher', PLUGIN_LIMITS.publisher);
  check.text(value, '', 'description', PLUGIN_LIMITS.description);

  const permissions = check.list(value, '', 'permissions', PLUGIN_PERMISSIONS.length, true) ?? [];
  permissions.forEach((permission, index) => {
    if (!(PLUGIN_PERMISSIONS as readonly unknown[]).includes(permission)) {
      check.add(
        at('permissions', index),
        'unknown_permission',
        `${quote(permission)} is not a permission; use ${PLUGIN_PERMISSIONS.join(', ')}`,
      );
    }
  });
  check.unique(permissions, 'permissions');

  const events = check.list(value, '', 'events', EVENT_CATALOG.length) ?? [];
  events.forEach((type, index) => {
    const where = at('events', index);
    if (!isEventType(type)) {
      check.add(where, 'unknown_event', `${quote(type)} is not in the event catalog`);
      return;
    }
    const entry = EVENT_CATALOG.find((spec) => spec.type === type);
    if (!entry?.plugins) {
      check.add(where, 'event_not_for_plugins', `${quote(type)} is delivered to webhooks only`);
    } else if ('pluginPermission' in entry && !permissions.includes(entry.pluginPermission)) {
      check.add(where, 'missing_permission', `${quote(type)} needs the "${entry.pluginPermission}" permission`);
    }
  });
  check.unique(events, 'events');

  const contributes = value['contributes'];
  if (contributes === undefined) check.add('contributes', 'required', 'is required (an object of extension points)');
  else if (!isBag(contributes)) check.add('contributes', 'wrong_type', 'must be an object');
  else {
    check.known(contributes, 'contributes', PLUGIN_EXTENSION_POINTS);
    let total = 0;
    for (const point of PLUGIN_EXTENSION_POINTS) {
      const path = at('contributes', point);
      const entries = check.list(contributes, 'contributes', point, PLUGIN_LIMITS.perPoint) ?? [];
      total += entries.length;
      const seen = new Set<string>();
      entries.forEach((entry, index) => {
        const entryId = checkContribution(check, point, entry, at(path, index));
        if (entryId === undefined) return;
        if (seen.has(entryId)) check.add(at(path, index), 'duplicate', `${quote(entryId)} is used twice`);
        seen.add(entryId);
      });
    }
    if (total === 0) check.add('contributes', 'empty', 'must contribute to at least one extension point');
  }

  return check.issues.length === 0
    ? { ok: true, manifest: value as unknown as PluginManifest }
    : { ok: false, issues: check.issues };
}

/** Reads a manifest file's text: JSON parse errors become one issue. */
export function parsePluginManifest(text: string): PluginValidation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, issues: [{ path: '', code: 'wrong_type', message: 'The manifest is not valid JSON.' }] };
  }
  return validatePluginManifest(parsed);
}
