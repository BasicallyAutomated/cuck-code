/**
 * An AutoHUB address as the engine keeps it (server/features/app-link/service.ts `checkHubUrl`): the URL's own form
 * without trailing slashes, so `https://hub.example/api/plugins/acme/` and `…/acme` are one hub. Something that is not
 * a URL stays as typed (trimmed): the engine refuses it, and two of them still compare.
 */
export function plainHubUrl(raw: string): string {
  const trimmed = raw.trim();
  try {
    return new URL(trimmed).toString().replace(/\/+$/, '');
  } catch {
    return trimmed;
  }
}

/** Whether two hub addresses name the same hub (accounts phase 4b: one link per hub). */
export function sameHubUrl(a: string, b: string): boolean {
  return plainHubUrl(a) === plainHubUrl(b);
}
