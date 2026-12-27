# Platform and business

Billing, languages, analytics, remote flags and tours: the capabilities every product grows into. Overview: [Architecture](README.md).

## Platform and business

Five capabilities that every product grows into, each a switch with an off-state test, glue in `src/app` and its
visuals in the UI library. The shell mounts their hosts in `ShellServices` (`src/app/shell/essentials.tsx`).

- **Billing** (`billing.*`; [connect-billing](../recipes/connect-billing.md)). The plans dialog is a URL overlay
  (`?plans`, `?plans=<reason>`; `src/app/billing/plans-dialog.ts`) like settings; the "Plan and usage" and
  "Billing" sections are shell settings sections. `useEntitlement(key)` gates features on the plan (allowed while
  off, loading or failed: the server is the lock) and `useUsageLimitNotice(meters)` gives the soft warning
  (80 %) and the hard stop with Upgrade. Meters and gates are registries (`src/app/billing/meters.ts`) over the
  contract's `METER_IDS` and `ENTITLEMENT_KEYS`. Library parts: `packages/ui/src/Billing/` (PricingTable → PlanCard →
  CardHeader, PriceTag, FeatureList, ActionBar; UsageMeterList → UsageMeter → UsageBar; LimitNotice;
  InvoiceList; PaymentMethodCard; SubscriptionSummary).
- **Languages** (`i18n.languagePicker`; [add-a-language](../recipes/add-a-language.md)). `config/locales.ts` lists
  the catalogs; `src/copy/locale.ts` decides the language once per page load — the stored choice, else the
  system's languages, else English — before any module builds an `Intl` formatter, so `LOCALE` (and
  `DIRECTION`) are constants for the page's life. English is bundled; another catalog is a lazy chunk
  (`src/copy/catalogs.ts`) that `main.tsx` awaits before the first render, and a missing key falls back to
  English per key. Changing the language stores it and reloads. `pnpm check:locales` (in `check:static`) checks
  every catalog's keys and `{parameters}` against English and fails on a missing key of a `complete` language.
- **Analytics** (`analytics.events`; [wire-an-analytics-vendor](../recipes/wire-an-analytics-vendor.md)). `track()`
  over a typed, content-free catalog into one sink (default: `Platform.log`), only after consent
  (`setAnalyticsConsent`: the hook a consent banner flips). No vendor ships.
- **Remote flags** (`flags.remote`; [add-a-feature-flag](../recipes/add-a-feature-flag.md)). Capabilities decide what
  is built (build time, folded); flags decide what of it is shown (run time, per user or workspace,
  `GET /v1/flags`). `useFlag(name)` resolves a dev override → the server → the last answer remembered on the
  device → the default in `config/flags.ts`. The Lab's Platform view (dev surfaces) overrides flags, toggles
  analytics consent, lists recent events and resets tours.
- **Tours** (`tours.enabled`; [add-a-tour](../recipes/add-a-tour.md)). The library's `Tour` steps through
  `TourAnchor`s (box-less markers); `TourHost` runs the shell's first-run tour and each manifest's `tours` once per
  user, on their page, behind their flag, when no dialog is open — and in dev and e2e builds only with `?tours`.
