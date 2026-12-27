/**
 * 2.12 (capability `hubDirectory`, accounts phase 5c, 2026-12-01/06): the hub's directory.
 *
 *   directory  down  the businesses of the deployment with the cuck plugin enabled and, in each, the people who hold
 *                    `plugin.cuck.access` there; `manage` marks those who also hold `plugin.cuck.manage` (AutoHUB
 *                    Admin-role accounts hold it automatically). Sent after `hello` and again whenever its content
 *                    changes (the hub rechecks it every ~15 s, like the offer).
 *
 * Each frame is COMPLETE: a business, or a person in a business, missing from it is gone. A malformed frame is refused
 * whole (`checkHubDirectoryFrame`) and changes nothing; extra keys a newer minor adds are dropped. What the app does
 * with it (an organisation per business, password-less accounts, memberships) is the app's: see
 * server/features/app-link/hub-directory.ts. A 2.11 hub never sends it (the handshake's intersection).
 */

/** The most businesses one frame names, and people one business lists. */
export const APP_LINK_DIRECTORY_MAX_BUSINESSES = 500;
export const APP_LINK_DIRECTORY_MAX_PEOPLE = 5000;
/** The longest business or person id (the agent-id shape), name, and email. */
export const APP_LINK_DIRECTORY_ID_MAX = 200;
export const APP_LINK_DIRECTORY_NAME_MAX = 200;
export const APP_LINK_DIRECTORY_EMAIL_MAX = 254;

/** One person of a business, as the hub lists them. */
export interface AppLinkDirectoryPerson {
  /** Their id at the hub: the same id a page tunnel's `viewer.subject` names (./worker-tunnel.ts). */
  readonly personId: string;
  /** Their name at the hub, trimmed (may be ''). */
  readonly name: string;
  /** Their email at the hub (`local@domain`); null when it has none, never ''. */
  readonly email: string | null;
  /** They hold `plugin.cuck.manage` in this business. */
  readonly manage: boolean;
}

/** One business with the cuck plugin enabled, and its people who hold `plugin.cuck.access`. */
export interface AppLinkDirectoryBusiness {
  readonly id: string;
  /** Its name at the hub, trimmed (may be ''). */
  readonly name: string;
  readonly people: readonly AppLinkDirectoryPerson[];
}

/** The `directory` down frame. */
export interface AppLinkHubDirectoryFrame {
  readonly type: 'directory';
  readonly businesses: readonly AppLinkDirectoryBusiness[];
}

export type AppLinkHubDirectoryCheck =
  | { readonly ok: true; readonly frame: AppLinkHubDirectoryFrame }
  | { readonly ok: false; readonly code: 'malformed'; readonly message: string };

const ID = /^[\w.:-]{1,200}$/;
// C0 and C1 controls and DEL: never part of a name or an address.
// eslint-disable-next-line no-control-regex -- the rule is about control characters: they are what it refuses
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nameOk = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= APP_LINK_DIRECTORY_NAME_MAX && !CONTROL.test(value);

const emailOk = (value: unknown): value is string | null =>
  value === null ||
  (typeof value === 'string' &&
    value.length <= APP_LINK_DIRECTORY_EMAIL_MAX &&
    !CONTROL.test(value) &&
    EMAIL.test(value));

const refused = (message: string): AppLinkHubDirectoryCheck => ({ ok: false, code: 'malformed', message });

/**
 * Checks a `directory` frame from the hub and answers it normalized (its known fields only, names trimmed). Refused
 * whole when: it is not `{ type: 'directory', businesses: [...] }`; more than APP_LINK_DIRECTORY_MAX_BUSINESSES
 * businesses, or a business id twice; a business or person id not the agent-id shape (`[A-Za-z0-9_.:-]`, 1..200); a
 * name longer than 200 or holding a control character; an email neither null nor one `local@domain` of at most 254
 * characters with no space or control character; `manage` not a boolean; more than APP_LINK_DIRECTORY_MAX_PEOPLE
 * people in a business, or a person twice in one.
 */
export function checkHubDirectoryFrame(frame: unknown): AppLinkHubDirectoryCheck {
  if (!isRecord(frame) || frame['type'] !== 'directory' || !Array.isArray(frame['businesses'])) {
    return refused('not a directory frame');
  }
  const raw = frame['businesses'] as readonly unknown[];
  if (raw.length > APP_LINK_DIRECTORY_MAX_BUSINESSES) return refused('too many businesses');
  const businesses: AppLinkDirectoryBusiness[] = [];
  const businessIds = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry)) return refused('a business is not an object');
    const { id, name, people } = entry;
    if (typeof id !== 'string' || !ID.test(id) || businessIds.has(id))
      return refused('a business id is not well formed');
    if (!nameOk(name)) return refused('a business name is not well formed');
    if (!Array.isArray(people) || people.length > APP_LINK_DIRECTORY_MAX_PEOPLE) {
      return refused('a business lists its people wrongly');
    }
    businessIds.add(id);
    const listed: AppLinkDirectoryPerson[] = [];
    const personIds = new Set<string>();
    for (const one of people as readonly unknown[]) {
      if (!isRecord(one)) return refused('a person is not an object');
      const { personId, name: personName, email, manage } = one;
      if (typeof personId !== 'string' || !ID.test(personId) || personIds.has(personId)) {
        return refused('a person id is not well formed');
      }
      if (!nameOk(personName) || !emailOk(email) || typeof manage !== 'boolean') {
        return refused('a person is not well formed');
      }
      personIds.add(personId);
      listed.push({ personId, name: personName.trim(), email, manage });
    }
    businesses.push({ id, name: name.trim(), people: listed });
  }
  return { ok: true, frame: { type: 'directory', businesses } };
}
