/**
 * Person grants outside the organisation: the permission modes above `acceptEdits`. `code.mode.auto` (the reviewer
 * decides each action instead of the person) and `code.mode.bypass` (no prompts, no reviewer; its holder may also
 * pick Auto). The one person at their machine holds Auto (principal.ts › LOCAL_SERVER_CONTEXT) and not Bypass; the
 * hub's calls through the app link carry both (server/features/app-link/hub-calls.ts).
 *
 * The archived hosted build's admin rights (`server.manage`, `server.limits.manage`, `server.projects.manage` and the
 * rest) are gone (L.13, owner Q10: the one person may do everything possible): what they guarded is the person's own.
 */
export const SERVER_PERMISSIONS = [
  /** Run sessions in `auto` mode (the reviewer decides each action). A person grant; the local person holds it. */
  'code.mode.auto',
  /** Run coding sessions in `bypass` mode (no prompts, no reviewer). A person grant; held by nobody by default. */
  'code.mode.bypass',
] as const;

export type ServerPermission = (typeof SERVER_PERMISSIONS)[number];

/** What the hub may grant a person, one by one. */
export const PERSON_GRANTABLE = ['code.mode.auto', 'code.mode.bypass'] as const satisfies readonly ServerPermission[];

export type PersonGrant = (typeof PERSON_GRANTABLE)[number];
