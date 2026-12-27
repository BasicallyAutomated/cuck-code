# Wire an analytics vendor

Product analytics is capability `analytics.events`: `track(event, props)` (`src/app/analytics/track.ts`) over a
typed event catalog (`src/app/analytics/catalog.ts`) into one **sink**. No vendor ships: the default sink writes
one content-free `Platform.log` line per event (`analytics name=page_viewed page=chat`), which the desktop app's
log keeps and the web build drops in production.

**Consent first.** `track()` records nothing until the user consents. (The consent banner and Settings › Privacy
went with the privacy group in L.11.) The answer lives on the device
(`app.v1.analytics-consent`: `unknown`, `granted`, `denied`) and is set with `setAnalyticsConsent(answer)`
(`src/app/analytics/consent.ts`) — the hook a consent banner flips; `useAnalyticsConsent()` tells the banner
whether to ask. Events before consent are dropped, not queued. Withdrawing consent calls the sink's `reset`.
Dev and e2e builds: the Lab's Platform view has the consent switch and lists the latest events.

## Add an event

1. Add it above `// @gen:analytics-events` in `src/app/analytics/catalog.ts`: a `snake_case` name and its
   properties. Content-free only: ids the app defines (a page id, a plan id, a meter), counts, flags. Never user
   text, names, emails or ids of a user's records.
2. Call `track('your_event', { … })` where it happens (an event handler, a mutation's `onSuccess`), once per
   occurrence — not in render.
3. Test it with a sink spy (`setAnalyticsSink`), like `tests/unit/analytics/track.test.ts`.

## Wire a vendor

1. **Choose a vendor** with a permissive SDK licence (or none: most accept a plain HTTP API) and a data-processing
   agreement. Prefer an EU-hosted or self-hosted one when your users are in the EU.
2. **Write a sink** in `src/app/analytics/` (for example `vendor-sink.ts`):

   ```ts
   export const vendorSink = (api: ApiClient): AnalyticsSink => ({
     send: (event, props) => {
       void api.sendAnalytics({ event, props }); // an endpoint you add (add-an-endpoint)
     },
     reset: () => {
       // forget the vendor's anonymous id
     },
   });
   ```

   Send events **through your backend** (an endpoint added like any other: `pnpm new:endpoint`), which forwards
   to the vendor with its key: the key never ships in the bundle, the CSP stays as it is, and ad blockers do not
   drop product events. A browser SDK instead needs its origin in `API_ORIGINS` (`config/app.config.ts`) and the
   network-owner rules (only `src/platform` and the api worker may make requests).

3. **Install it** in `AnalyticsHost` (`src/app/analytics/AnalyticsHost.tsx`) instead of `logSink(platform)`.
4. **Keep consent in front:** the template's consent banner and Settings › Privacy choices decide the `analytics`
   category (`privacy.consentBanner`); review their categories and wording with your lawyer. Without them, build your
   own banner that calls `setAnalyticsConsent`, and a setting that can change the answer later.
5. **Identify users only after consent,** in the sink, with a pseudonymous id from your backend.

## Remove analytics

Set `analytics.events` to `false` (`track()` becomes a no-op the build drops). To delete it:
`src/app/analytics/`, the `AnalyticsHost` line in `src/app/shell/essentials.tsx`, every `track(` call (the
compiler lists them), the analytics part of the Lab's Platform view (when the Lab ships),
`tests/unit/analytics/`, the `analyticsConsent` storage key, then the `analytics` group.

## Tests to add

- A new event: a unit test that the action calls `track` with its properties (a spy sink, consent granted).
- The off state stays covered by `tests/unit/analytics/analytics-off.test.ts`.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
