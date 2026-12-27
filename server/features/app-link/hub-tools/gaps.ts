/**
 * How a failed call to the hub's 2.3 routes reads to a session (`AutohubGap`, packages/agent-runtime/src/tools/autohub):
 * never an empty answer, always why — the app is offline, the link did not agree the capability (a 2.2 hub), the hub
 * refused by name (with the organizations to choose from), or it answered something this app cannot read.
 */
import type { AutohubGap } from '@cuckcode/agent-runtime/tools';
import { AppLinkError, hubOrgOf, type AppLinkHubOrg } from '../../../../packages/sdk/src/hub/app-link/index.ts';

export const NOT_LINKED: AutohubGap = {
  gap: 'app-offline',
  code: 'not-linked',
  message: 'This app is not linked to an AutoHUB (Connections › AutoHUB).',
};

export const notAgreed = (what: 'hubTools' | 'stagedPublish'): AutohubGap => ({
  gap: 'not-agreed',
  code: 'incompatible',
  message:
    what === 'hubTools'
      ? 'The linked hub does not offer its AI tools to this app (it speaks an older hub API than 2.3).'
      : 'The linked hub cannot stage a Front Pages publish (it speaks an older hub API than 2.3).',
});

function organizationsOf(detail: Readonly<Record<string, unknown>>): readonly AppLinkHubOrg[] | undefined {
  const list = detail['organizations'];
  if (!Array.isArray(list)) return undefined;
  return list.map(hubOrgOf).filter((org): org is AppLinkHubOrg => org !== null);
}

/** A thrown error from a 2.3 call, as the session reads it. */
export function gapOf(error: unknown): AutohubGap {
  if (!(error instanceof AppLinkError)) {
    return {
      gap: 'app-offline',
      code: 'app-offline',
      message: 'The linked hub could not be reached; nothing was sent or changed.',
    };
  }
  if (error.code === 'incompatible' || error.code === 'hub-tools-unavailable')
    return { gap: 'not-agreed', code: error.code, message: error.message || 'The hub does not offer this.' };
  if (error.code === 'invalid-answer') return { gap: 'invalid-answer', code: error.code, message: error.message };
  if (error.status === 0 || error.status >= 500)
    return { gap: 'app-offline', code: error.code, message: error.message || 'The hub could not answer.' };
  const organizations = organizationsOf(error.detail);
  // The publish door answers `unauthorized` with `reason: choose-organization` (the link's codes are fixed): read it
  // as the choice it is, so the session is told the organizations to name (2026-11-26).
  const code = error.detail['reason'] === 'choose-organization' ? 'choose-organization' : error.code;
  return {
    gap: 'refused',
    code,
    message: error.message || `The hub refused (${error.code}).`,
    ...(organizations === undefined ? {} : { organizations }),
  };
}
