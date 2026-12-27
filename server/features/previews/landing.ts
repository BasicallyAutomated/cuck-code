/**
 * Where a person following a share link lands (A2c.5). The `/p/<id>/` and `/pv/<id>/` entries serve the project's
 * code to nobody but a capability holder, and they read no session (an opaque page sends none: A0.6), so for a
 * private or named-people share they can only say "private". The notice carries this link: the app, signed in, asks
 * the contract (`openBuild` / `openLivePreview`), which DOES know the person, and opens the capability URL for them.
 * Pure.
 */

/** The `?open=` value of the Code tab for a target: `p:<pageId>` or `pv:<projectId>` (mirrors src/features/code/params.ts). */
export const landingTarget = (kind: 'pv' | 'p', id: string): string => `${kind}:${id}`;

/** The in-app link the private notice offers. */
export const landingLink = (kind: 'pv' | 'p', id: string): string => `/code?open=${landingTarget(kind, id)}`;
