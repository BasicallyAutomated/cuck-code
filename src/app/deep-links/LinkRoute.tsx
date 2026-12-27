/**
 * `/l/<kind>/<value>…` (capability `reach.deepLinks`): a deep link opening in the app — a universal / app link, one
 * copied with "Copy link", a push notification's, the desktop app's scheme URL. It replaces itself with the path the
 * shipped feature's link builds (so Back never returns here), or shows the not-found page for anything else: an
 * unknown kind, a removed feature, a malformed value. Nothing here ever leaves the app.
 */
import { useMemo } from 'react';
import { Navigate, useLocation } from 'react-router';
import { NotFound } from '../NotFound.tsx';
import { featureLinks } from './links.ts';
import { parseLink, resolveParsed } from './router.ts';

const LINKS = featureLinks();
/** The path form needs no origins: only the in-app `/l/…` path is read here. */
const PATH_ONLY = { origins: [], scheme: '' } as const;

export function LinkRoute() {
  const { pathname } = useLocation();
  const target = useMemo(() => {
    const parsed = parseLink(pathname, PATH_ONLY);
    return parsed === null ? null : resolveParsed(parsed, LINKS);
  }, [pathname]);
  return target === null ? <NotFound /> : <Navigate to={target} replace />;
}

export const Component = LinkRoute;
