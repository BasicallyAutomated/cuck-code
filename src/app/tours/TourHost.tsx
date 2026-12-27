/**
 * Runs the tours (capability `tours.enabled`; mounted once by ShellServices): the shell's first-run tour, then
 * the enabled features' manifest tours, each once per user. A tour starts when:
 *  - it has not been finished or skipped by this user (./seen.ts; the user is the signed-in profile's id),
 *  - its page shows (a feature tour's `route`; the shell's runs anywhere) and its flag, if any, is on,
 *  - no dialog is open over the page (settings, plans, What's new), the app's intro is over (useIntroActive), and its
 *    anchors have rendered: all of them, or some once the page's h1 is there and they have held still for a moment
 *    (looked for on each frame for a few seconds after the page changes).
 * One at a time: the shell's first, then a feature's on a later page or once the shell's is done. Skipping one
 * skips them all (the person said they do not want the tours); finishing one leaves the rest.
 *
 * While one shows, or is due here and waiting, it says so (./tour-due.ts): What's new opens by itself only after it
 * (a second person on a phone got the tour's card on top of the full-screen What's new, gate on 0.2.0).
 *
 * Dev and e2e builds start tours only with `?tours` in the URL, so the dev server, the gallery and the test
 * suites are never interrupted (production builds run them for real).
 */
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import { FLAGS, type FlagName } from '../../../config/flags.ts';
import { t } from '../../copy/index.ts';
import { findTourAnchor, Tour, useIntroActive, type TourStep } from '@cuckcode/ui';
import { track } from '../analytics/track.ts';
import { PLANS_PARAM } from '../billing/plans-dialog.ts';
import { useFlagStates } from '../flags/use-flag.ts';
import { WHATS_NEW_PARAM } from '../help/overlays.ts';
import { SETTINGS_PARAM } from '../route-paths.ts';
import { useLocalPerson } from '../shell/account/local-person.ts';
import { useCurrentPage } from '../shell/route-handle.ts';
import { markTourSeen, seenTours } from './seen.ts';
import { appTours, TOURS_PARAM } from './registry.ts';
import { setTourDue } from './tour-due.ts';
import type { TourDefinition } from './types.ts';

/** How long a page may take to render a tour's first anchor before the tour waits for the next page. */
const ANCHOR_WAIT_MS = 4_000;
/** How long the anchors on a rendered page must hold still before a tour that has only some of them opens. */
const ANCHOR_SETTLE_MS = 300;

const toSteps = (tour: TourDefinition): readonly TourStep[] =>
  tour.steps.map((step) => ({
    id: step.id,
    anchor: step.anchor,
    title: t(step.titleKey),
    body: t(step.bodyKey),
    ...(step.side === undefined ? {} : { side: step.side }),
  }));

export interface TourHostProps {
  /** Test seam: the tours (default: appTours()). */
  readonly tours?: readonly TourDefinition[];
}

export function TourHost({ tours: given }: TourHostProps) {
  const tours = useMemo(() => given ?? appTours(), [given]);
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  // A tour waits for the app's intro (capability `mascot.intro`) to get out of the way.
  const introActive = useIntroActive();
  const allowed = (!__DEV_SURFACES__ || params.has(TOURS_PARAM)) && !introActive;
  const overlay = params.has(SETTINGS_PARAM) || params.has(PLANS_PARAM) || params.has(WHATS_NEW_PARAM);
  const pageId = useCurrentPage()?.pageId ?? null;
  const person = useLocalPerson();
  const user = person.status === 'pending' ? null : (person.data?.id ?? 'local');
  const flags = useFlagStates();
  /** Tours finished in this session (the store has them too; this re-runs the choice). */
  const [finished, setFinished] = useState<readonly string[]>([]);
  const [active, setActive] = useState<TourDefinition | null>(null);
  /** The candidate whose anchors never rendered on its page: no longer due there (What's new may open). */
  const [missed, setMissed] = useState<TourDefinition | null>(null);

  const candidate = useMemo(() => {
    if (!allowed || user === null || pageId === null) return null;
    const seen = seenTours(user);
    const flagOn = (name: FlagName | undefined): boolean =>
      name === undefined || (flags.find((flag) => flag.name === name)?.value ?? FLAGS[name].default);
    return (
      tours.find(
        (tour) =>
          !seen.has(tour.id) &&
          !finished.includes(tour.id) &&
          (tour.route === undefined || tour.route === pageId) &&
          flagOn(tour.flag),
      ) ?? null
    );
  }, [allowed, user, pageId, tours, flags, finished]);

  // Wait for the candidate's first anchor to render, then open it.
  useEffect(() => {
    if (candidate === null || active !== null || overlay) return undefined;
    const started = performance.now();
    let frame = 0;
    let present = 0;
    let changedAt = started;
    const look = (): void => {
      const now = performance.now();
      const count = candidate.steps.filter((step) => findTourAnchor(step.anchor) !== null).length;
      if (count !== present) {
        present = count;
        changedAt = now;
      }
      // Opens once the page has rendered (its h1) and its anchors have held still, or when every anchor is there:
      // on a phone the header's controls (search, the bell, the account) come with the page, after the tab bar,
      // and a tour opened on the tab bar alone would leave their steps out for good (the steps are fixed at open).
      const settled =
        count === candidate.steps.length ||
        (document.querySelector('h1') !== null && now - changedAt >= ANCHOR_SETTLE_MS) ||
        now - started >= ANCHOR_WAIT_MS;
      if (count > 0 && settled) {
        setActive(candidate);
        return;
      }
      if (now - started < ANCHOR_WAIT_MS) frame = requestAnimationFrame(look);
      else setMissed(candidate);
    };
    frame = requestAnimationFrame(look);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [candidate, active, overlay]);

  // A tour shows, or one is due here (or whose are due is still being read): what opens by itself waits for it.
  const due = active !== null || (allowed && (user === null || (candidate !== null && candidate !== missed)));
  useLayoutEffect(() => {
    setTourDue(due);
  }, [due]);
  useLayoutEffect(
    () => () => {
      setTourDue(false);
    },
    [],
  );

  const steps = useMemo(() => (active === null ? [] : toSteps(active)), [active]);
  if (active === null || user === null) return null;
  return (
    <Tour
      label={t(active.labelKey ?? 'platform.tours.label')}
      steps={steps}
      open
      onClose={(outcome) => {
        // Skipping a tour skips the first-run tours: the next one used to open at once (overnight 2026-11-19).
        // Finishing one leaves the others to their own pages.
        const done = outcome === 'skipped' ? tours.map((tour) => tour.id) : [active.id];
        for (const id of done) markTourSeen(user, id);
        track('tour_finished', { tour: active.id, outcome, steps: active.steps.length });
        setActive(null);
        setFinished((ids) => [...ids, ...done]);
      }}
    />
  );
}
