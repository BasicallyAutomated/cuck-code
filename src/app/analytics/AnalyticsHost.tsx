/**
 * Mounted once by the shell (ShellServices, capability `analytics.events`): installs the default sink (the
 * platform log) unless a vendor sink is already installed, resets the sink when consent is withdrawn, and records
 * a page view each time the page changes (its route id only: never the URL, which can hold ids).
 */
import { useEffect, useRef } from 'react';
import { registerDevApi } from '../../dev/probes.ts';
import { useServices } from '../services.ts';
import { useCurrentPage } from '../shell/route-handle.ts';
import { useAnalyticsConsent } from './consent.ts';
import { logSink, recentAnalyticsEvents, resetAnalyticsSink, setAnalyticsSink, track } from './track.ts';

export function AnalyticsHost() {
  const { platform } = useServices();
  const page = useCurrentPage();
  const consent = useAnalyticsConsent();
  const previous = useRef(consent);

  useEffect(() => setAnalyticsSink(logSink(platform)), [platform]);
  // Dev and e2e builds: what was sent (`window.__app.analyticsEvents()`; the privacy e2e proves consent gates it).
  useEffect(() => registerDevApi('analyticsEvents', () => recentAnalyticsEvents().map((entry) => entry.event)), []);

  useEffect(() => {
    if (previous.current === 'granted' && consent !== 'granted') resetAnalyticsSink();
    previous.current = consent;
  }, [consent]);

  const pageId = page?.pageId ?? null;
  useEffect(() => {
    if (pageId !== null && consent === 'granted') track('page_viewed', { page: pageId });
  }, [pageId, consent]);

  return null;
}
